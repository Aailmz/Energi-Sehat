const config = require('./config');
const {
  tanggalHariIniISO,
  tanggalMundurISO,
  normalisasiJam,
  normalisasiHariPola,
  normalisasiZona,
  tebakZonaDariDomisili,
  zonaUser,
  tebakTanggalMulaiDariTeks,
  pengingatBerikutnya,
  tanggalValid,
  hariTanggalTampil,
} = require('./waktu');
const { sedangJeda, jedaTerjadwal, JEDA_TANPA_BATAS } = require('./db');
const { buatKartuRencana } = require('./kartu');
const { CONTOH_TEAM_HORE, ARAHAN_TEAM_HORE } = require('./prompts');
const { buatTeksInfoKomunitas } = require('./komunitas');
const { adalahAdmin } = require('./admin');
const { MAKS_KARAKTER_PROMO, bacaDetailPromo, simpanPromo, rapikanTeksPromo, buatTeksPromoPenutup } = require('./promo');

function catatanPengingatPertama(jadwals, zona, sekarang = new Date()) {
  const kapan = pengingatBerikutnya(jadwals, zona, sekarang);
  return kapan ? `Pengingat pertama datang ${kapan}. Kalau menyebut kapan mulainya, pakai persis tanggal itu, jangan menghitung sendiri. ` : '';
}

/**
 * Catatan untuk AI kalau ada jadwal yang jamnya hari ini sudah lewat saat dibuat (baru mulai di hari terjadwal berikutnya),
 * supaya AI tidak bilang "nanti siang aku ingetin" padahal pengingatnya tidak akan datang hari ini.
 */
function catatanJadwalLewat(jadwals, zona) {
  const hariIni = tanggalHariIniISO(zona);
  const lewat = (jadwals || []).filter((j) => j.terakhir_terkirim === hariIni);
  if (lewat.length === 0) return '';
  return (
    `Jam ${lewat.map((j) => j.jam_wib).join(', ')} hari ini sudah lewat, jadi pengingat itu baru datang di hari terjadwal berikutnya, bukan hari ini. ` +
    'Jangan bilang "nanti siang/sore aku ingetin" untuk jam itu; sebut saja mulai kapan pengingat pertamanya datang. '
  );
}

const fn = (name, description, properties = {}, required = []) => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: {
      type: 'object',
      properties,
      required,
    },
  },
});

const TOOL_UNDANGAN = fn(
  'buat_undangan_team_hore',
  'Kirim pesan undangan Team Hore siap terusin. Panggil HANYA setelah user bilang mau (misal menjawab "1. Mau"), lalu langsung panggil tanpa menanyakan nama atau hubungan calon Team Hore. Satu undangan bisa diteruskan ke banyak orang.',
);

const TOOL_INFO_KOMUNITAS = fn(
  'kirim_info_energi_sehat',
  'Kirim teks resmi tentang komunitas Energi Sehat & Elowrie beserta link channel WhatsApp-nya. Panggil saat user ingin tahu soal komunitas, Elowrie, partner, atau channel. Pertanyaan soal promo cukup dijawab langsung tanpa tool ini.',
);

// Obrolan dengan Team Hore yang belum ikut program
const TOOLS_TEAM_HORE = [
  fn(
    'simpan_data_team_hore',
    'Simpan nama dan hubungan Team Hore dengan member yang dia dukung, begitu dia menyebutnya (boleh salah satu dulu).',
    {
      nama: { type: 'string', description: 'Nama atau panggilan yang dia sebut sendiri, misal "Siti" atau "Mbak Siti". Kosongkan kalau belum disebut.' },
      hubungan: { type: 'string', description: 'Hubungannya dengan member sesuai kata dia sendiri, misal "kakak", "sahabat", "teman kantor". Kosongkan kalau belum disebut.' },
    },
  ),
  TOOL_INFO_KOMUNITAS,
  fn('mulai_program_sendiri', 'Daftarkan Team Hore ini untuk didampingi dengan programnya sendiri. Panggil begitu dia bilang mau ikut atau mulai.'),
  fn('berhenti_team_hore', 'Hentikan semua kabar Team Hore untuk orang ini. Panggil begitu dia minta berhenti dikabari dengan kalimat apa pun.'),
];

// Ditambahkan ke tools biasa kalau yang chat adalah admin
const TOOLS_ADMIN = [
  fn(
    'atur_promo',
    'Pasang promo baru, ganti isinya, atau ubah tanggalnya. Berlaku untuk SEMUA user dan langsung aktif. Panggil begitu admin jelas menyuruh, isi hanya bagian yang berubah.',
    {
      isi: {
        type: 'string',
        description: `Inti promo, maksimal ${MAKS_KARAKTER_PROMO} karakter, ditulis sebagai potongan kalimat yang pas disambung setelah "lagi ada ...", misal "diskon 20% di gym partner". Pakai angka dan syarat persis dari admin, tanpa link dan tanpa tanggal. Kosongkan kalau hanya tanggalnya yang berubah.`,
      },
      mulai: { type: 'string', description: 'Tanggal mulai YYYY-MM-DD dari KALENDER. Isi hanya kalau admin menyebut mulainya nanti, bukan hari ini.' },
      sampai: { type: 'string', description: 'Tanggal terakhir berlaku YYYY-MM-DD dari KALENDER, kalau disebut admin.' },
      tanpa_batas: { type: 'boolean', description: 'true kalau admin minta tanggal selesainya dihilangkan.' },
      promo_lain: { type: 'boolean', description: 'true kalau ini promo berbeda yang menggantikan promo lama, bukan ralat, sehingga tanggal promo lama tidak dipakai.' },
    },
  ),
  fn('matikan_promo', 'Hentikan promo yang sedang aktif atau terjadwal untuk SEMUA user. Panggil begitu admin bilang promonya selesai, dimatikan, atau dibatalkan.'),
];
// Untuk admin yang bukan peserta
const TOOLS_KHUSUS_ADMIN = [
  fn('mulai_program_sendiri', 'Daftarkan admin ini sebagai peserta program. Panggil HANYA kalau dia sendiri bilang mau ikut atau mau mencoba programnya sebagai user.'),
];

const SCHEMA_JADWAL_ITEM = {
  type: 'object',
  properties: {
    nama_rutinitas: { type: 'string', description: 'Nama singkat rutinitas, misal "Jalan pagi 20 menit" atau "Cek tensi pagi".' },
    hari_pola: {
      type: 'string',
      description: 'Pola hari: "setiap_hari", "hari_kerja", "akhir_pekan", atau daftar hari dipisah koma misal "senin,rabu,jumat". Tulis "jumat" tanpa apostrof.',
    },
    jam_wib: {
      type: 'string',
      description: 'Jam pengingat dalam waktu lokal user (ZONA WAKTU USER di STATE), format 24 jam HH:MM saja tanpa teks lain, misal "06:30" atau "20:00" (jam 7 malam = "19:00").',
    },
    tipe: {
      type: 'string',
      enum: ['PENGINGAT', 'CHECKIN'],
      description: 'PENGINGAT untuk mulai aktivitas (default). CHECKIN hanya kalau user sendiri minta ditanyai kabar atau diminta lapor di jam tertentu.',
    },
    konteks: { type: 'string', description: 'Catatan singkat untuk pesan pengingat, misal "siapkan sepatu dan minum air putih dulu".' },
  },
  required: ['nama_rutinitas', 'hari_pola', 'jam_wib'],
};

/**
 * Kunci baku faktor kesehatan + alias yang sering dipakai AI, supaya tidak muncul
 * kunci kembar seperti "stres", "tingkat_stres", "stress_kerja" yang tidak bisa di-merge.
 */
const FAKTOR_KESEHATAN_BAKU = {
  stres: { label: 'tingkat stres', alias: ['stress', 'tingkat_stres', 'stres_kerja', 'stress_kerja', 'tekanan_kerja', 'beban_kerja', 'tingkat_stress'] },
  pola_lembur: { label: 'pola lembur/jam kerja panjang', alias: ['lembur', 'jam_lembur', 'kerja_lembur', 'jam_kerja_panjang', 'shift_kerja', 'kerja_shift'] },
  kualitas_tidur: { label: 'kualitas tidur', alias: ['tidur', 'jam_tidur', 'pola_tidur', 'insomnia', 'kurang_tidur'] },
  riwayat_penyakit_keluarga: { label: 'riwayat penyakit keluarga', alias: ['riwayat_keluarga', 'penyakit_keluarga', 'keturunan', 'penyakit_keturunan'] },
  asupan_gula: { label: 'asupan gula/minuman manis', alias: ['gula', 'minuman_manis', 'makanan_manis', 'konsumsi_gula'] },
  asupan_garam: { label: 'asupan garam/makanan asin', alias: ['garam', 'makanan_asin', 'natrium', 'konsumsi_garam', 'micin'] },
  kafein: { label: 'kafein/kopi', alias: ['kopi', 'asupan_kafein', 'minum_kopi', 'konsumsi_kopi', 'energy_drink'] },
  rokok: { label: 'rokok/vape', alias: ['merokok', 'kebiasaan_merokok', 'vape', 'vaping', 'konsumsi_rokok'] },
  alkohol: { label: 'alkohol', alias: ['minum_alkohol', 'konsumsi_alkohol'] },
  aktivitas_fisik: { label: 'aktivitas fisik', alias: ['olahraga', 'kebiasaan_olahraga', 'gerak', 'aktivitas_harian'] },
  screen_time: { label: 'screen time', alias: ['gadget', 'layar', 'main_hp', 'waktu_layar'] },
  perjalanan_harian: { label: 'perjalanan harian/commute', alias: ['commute', 'perjalanan', 'macet', 'transportasi', 'perjalanan_kerja'] },
  lingkungan: { label: 'kualitas lingkungan', alias: ['kualitas_lingkungan', 'polusi', 'lingkungan_rumah', 'lingkungan_kerja'] },
  dukungan_sosial: { label: 'dukungan sosial', alias: ['dukungan_keluarga', 'support_system', 'teman_olahraga', 'dukungan'] },
  kesehatan_mental: { label: 'kesehatan mental/mood', alias: ['mental', 'mood', 'kecemasan', 'cemas', 'depresi', 'burnout'] },
  obat_rutin: { label: 'obat rutin', alias: ['obat', 'konsumsi_obat', 'obat_harian'] },
  alergi: { label: 'alergi/pantangan', alias: ['pantangan_makanan', 'pantangan', 'alergi_makanan'] },
  kehamilan_menyusui: { label: 'kehamilan/menyusui', alias: ['hamil', 'kehamilan', 'menyusui', 'status_kehamilan'] },
  siklus_haid: { label: 'siklus haid', alias: ['haid', 'menstruasi', 'siklus_menstruasi'] },
};

const PETA_ALIAS_FAKTOR = new Map();
for (const [baku, { alias }] of Object.entries(FAKTOR_KESEHATAN_BAKU)) {
  PETA_ALIAS_FAKTOR.set(baku, baku);
  for (const a of alias) PETA_ALIAS_FAKTOR.set(a, baku);
}

function keSnakeCase(teks) {
  return String(teks || '')
    .slice(0, 80)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+/, '')
    .replace(/_+$/, '')
    .slice(0, 40);
}

function normalisasiKunciFaktor(kunci) {
  return PETA_ALIAS_FAKTOR.get(keSnakeCase(kunci)) || null;
}

function nilaiFaktorKeTeks(nilai) {
  if (typeof nilai === 'string') return nilai.trim().slice(0, 200);
  if (typeof nilai === 'number' || typeof nilai === 'boolean') return String(nilai);
  return '';
}

/**
 * Gabungkan faktor kesehatan baru ke yang lama: faktor baru menambah/memperbarui, faktor lama TIDAK pernah terhapus.
 * Kunci di luar daftar baku disimpan di `lainnya` agar tidak mengotori kunci utama.
 */
function gabungFaktorKesehatan(lama, baru) {
  const hasil = { ...lama };
  const lainnya = { ...hasil.lainnya };
  const simpanLainnya = (kunci, nilai) => {
    const k = keSnakeCase(kunci);
    const teks = nilaiFaktorKeTeks(nilai);
    if (k && teks) lainnya[k] = teks;
  };

  for (const [kunci, nilai] of Object.entries(baru || {})) {
    if (keSnakeCase(kunci) === 'lainnya' && nilai && typeof nilai === 'object') {
      Object.entries(nilai).forEach(([k2, v2]) => simpanLainnya(k2, v2));
      continue;
    }
    const baku = normalisasiKunciFaktor(kunci);
    const teks = nilaiFaktorKeTeks(nilai);
    if (baku && teks) hasil[baku] = teks;
    else if (!baku) simpanLainnya(kunci, nilai);
  }

  if (Object.keys(lainnya).length > 0) hasil.lainnya = lainnya;
  return hasil;
}

/**
 * Gabungan daftar tanpa duplikat (abaikan huruf besar/kecil), simpan maksimal `maks` item terbaru.
 */
// "Kecilin perut buncit (prioritas utama)" dianggap sama dengan "kecilin perut buncit"
function kunciItemDaftar(teks) {
  return teks.toLowerCase().replaceAll(/\([^)]*\)/g, ' ').replaceAll(/[^a-z0-9]+/g, ' ').trim();
}

function gabungDaftar(lama, baru, maks = 8) {
  const hasil = [];
  const sudah = new Set();
  for (const item of [...(Array.isArray(lama) ? lama : []), ...(Array.isArray(baru) ? baru : [baru])]) {
    const teks = String(item ?? '').trim();
    const kunci = kunciItemDaftar(teks);
    if (!kunci || sudah.has(kunci)) continue;
    sudah.add(kunci);
    hasil.push(teks);
  }
  return hasil.slice(-maks);
}

/**
 * Catatan peristiwa penting (memori jangka panjang ringan), format "YYYY-MM-DD: isi", maksimal `maks` terbaru.
 */
function tambahPeristiwa(lama, baru, tanggal, maks = 20) {
  const daftar = Array.isArray(lama) ? [...lama] : [];
  const isiLama = new Set(daftar.map((d) => String(d).replace(/^\d{4}-\d{2}-\d{2}: /, '').toLowerCase()));
  for (const item of Array.isArray(baru) ? baru : [baru]) {
    const teks = String(item ?? '').trim().slice(0, 160);
    if (!teks || isiLama.has(teks.toLowerCase())) continue;
    isiLama.add(teks.toLowerCase());
    daftar.push(`${tanggal}: ${teks}`);
  }
  return daftar.slice(-maks);
}

const PROPS_PROFIL_USER = {
  nama: { type: 'string', description: 'Nama user yang sudah dikonfirmasi (tanpa sapaan), misal "Mirza".' },
  panggilan: {
    type: 'string',
    description: 'Cara user ingin dipanggil, lengkap dengan sapaannya, misal "Mas Mirza", "Bu Rina", "Kak Dina", atau "Mirza" saja.',
  },
  umur: { type: 'integer', description: 'Usia user dalam tahun (angka bulat, misal 32).' },
  jenis_kelamin: { type: 'string', enum: ['L', 'P'], description: 'Jenis kelamin user: "L" (laki-laki) atau "P" (perempuan).' },
  gaya_bahasa: { type: 'string', description: 'Preferensi bahasa & gaya bicara user jika disebutkan.' },
  usia_dan_postur: { type: 'string', description: 'Gambaran postur/TB/BB jika disebutkan user.' },
  kondisi_fisik_dan_cedera: {
    type: 'string',
    description: 'WAJIB digali sebelum usul olahraga: riwayat cedera/nyeri (kaki, lutut, pinggang, bahu), penyakit/pantangan (tensi, gula, asma/sesak, GERD, obat rutin), atau "tidak ada cedera/keluhan khusus".',
  },
  goals: { type: 'array', items: { type: 'string' }, description: 'Target kesehatan utama user.' },
  pola_makan_minum_tidur: { type: 'string', description: 'Ringkasan jam tidur/bangun, pola makan/ngemil, minum air/manis/kopi, atau rokok.' },
  kesibukan: { type: 'string', description: 'Ringkasan jam kerja, ritme harian, dan waktu luang realistis.' },
  sarana: { type: 'array', items: { type: 'string' }, description: 'Alat/sarana dan lingkungan sekitar yang dimiliki user.' },
  preferensi_aktivitas: { type: 'string', description: 'Jenis aktivitas/olahraga yang disukai atau dihindari user.' },
  hambatan: { type: 'string', description: 'Hambatan atau pemicu kendor dari pengalaman sebelumnya.' },
  domisili: { type: 'string', description: 'Kota/daerah tempat tinggal user (digali bertahap secara natural). Zona waktu ditebak otomatis dari sini.' },
  zona_waktu: {
    type: 'string',
    enum: ['WIB', 'WITA', 'WIT'],
    description: 'Zona waktu user, HANYA kalau user menyebutnya langsung atau mengoreksi jam pengingat yang meleset.',
  },
  pekerjaan_dan_lokasi_kerja: { type: 'string', description: 'Bidang pekerjaan atau lokasi kerja user (digali bertahap secara natural).' },
  status_keluarga: { type: 'string', description: 'Status keluarga, misal "lajang", "menikah", "menikah, 2 anak" (digali bertahap secara natural).' },
  kuliner_daerah: {
    type: 'string',
    description: 'Kebiasaan makan atau kuliner daerah yang sering dikonsumsi, misal "sering masakan Padang", "suka sambal & lalapan", "sarapan nasi uduk" (jangan ditanya frontal).',
  },
  kebiasaan_lain: { type: 'string', description: 'Hobi, kebiasaan harian lain, atau preferensi makanan/aktivitas.' },
  catatan_tambahan: { type: 'string', description: 'Info penting lain.' },
  faktor_kesehatan: {
    type: 'object',
    additionalProperties: { type: 'string' },
    description:
      'Faktor yang memengaruhi kesehatan user, berupa pasangan kunci: ringkasan singkat. Otomatis digabung (faktor lama tidak terhapus). ' +
      `Pakai kunci baku bila cocok: ${Object.keys(FAKTOR_KESEHATAN_BAKU).join(', ')}. ` +
      'Contoh: {"stres": "tinggi menjelang deadline", "riwayat_penyakit_keluarga": "ayah hipertensi", "kafein": "kopi 3 gelas/hari"}.',
  },
};

const SCHEMA_DETAIL_PROGRAM = {
  type: 'object',
  description: 'Detail operasional program yang konkret sesuai target user (olahraga, berhenti rokok, pola makan/BB, kontrol tensi/gula, atau tidur).',
  properties: {
    fokus_utama: { type: 'string', description: 'Inti rencana maksimal 8 kata, lengkap dengan takaran dan frekuensi yang akhirnya disepakati (cocok dengan daftar_jadwal), misal "Jalan cepat 15 menit, 3x seminggu" atau "Kurangi rokok jadi 5 batang sehari". Tampil di kartu.' },
    takaran_dan_langkah: { type: 'string', description: 'Takaran spesifik: durasi/jarak/repetisi (olahraga), target pengurangan batang/hari (rokok), porsi/aturan makan (BB/gula/tensi), atau jam tidur target.' },
    teknik_dan_panduan: { type: 'string', description: 'Panduan praktis: pemanasan/postur/intensitas (olahraga), trik atasi craving 5 menit (rokok), cara ukur tensi/gula yang benar, substitusi makan, atau rutinitas sebelum tidur.' },
    plan_b: { type: 'string', description: 'SATU kalimat maksimal 10 kata (tampil di kartu), misal "Jalan santai 5 menit di rumah": alternatif konkret saat hujan, capek, stres berat, lapar tengah malam, atau diajak nongkrong merokok.' },
  },
};

const SCHEMA_KEBIASAAN_PENDUKUNG = {
  type: 'array',
  items: { type: 'string' },
  description: 'Kebiasaan pendukung konkret (misal minum air, pola tidur, porsi makan/minum manis).',
};

const SCHEMA_CATATAN_KEAMANAN = {
  type: 'string',
  description: 'Hal yang harus dihindari atau tanda harus berhenti berdasarkan kondisi fisik/cedera user. Kalimat PERTAMA maksimal 12 kata dan paling penting karena tampil di kartu, misal "Berhenti kalau lutut nyeri atau dada sesak."; detail lain di kalimat berikutnya.',
};

const BUKAN_ADMIN = { ok: false, error: 'BUKAN_ADMIN: orang ini tidak boleh mengatur promo.' };

const KATEGORI_LOG = ['olahraga', 'makanan', 'tensi', 'gula_darah', 'berat_badan', 'rokok', 'tidur', 'air', 'checkin', 'izin', 'lainnya'];
const POLA_TANGGAL_ISO = /^\d{4}-\d{2}-\d{2}$/;
const MAKS_HARI_JEDA = 90;

const TOOLS_ONBOARDING = [
  fn(
    'simpan_profil_sementara',
    'Simpan informasi yang sudah diceritakan user selama obrolan onboarding agar tidak lupa di giliran berikutnya.',
    PROPS_PROFIL_USER,
  ),
  fn(
    'simpan_plan_user',
    'Simpan rencana konkret, panduan latihan/teknik, dan jadwal pengingat setelah user menyetujui rencana yang didiskusikan. WAJIB sudah menggali kondisi_fisik_dan_cedera terlebih dahulu. Mengubah status user menjadi AKTIF.',
    {
      nama: { type: 'string', description: 'Nama panggilan user.' },
      umur: { type: 'integer', description: 'Usia user dalam tahun jika belum tersimpan.' },
      jenis_kelamin: { type: 'string', enum: ['L', 'P'], description: 'Jenis kelamin user ("L" atau "P") jika belum tersimpan.' },
      gaya_bahasa: { type: 'string', description: 'Gaya bicara & bahasa yang disepakati. Isi hanya jika user meminta gaya tertentu (default: santai, hangat, sabar, dan suportif).' },
      kondisi_fisik_dan_cedera: {
        type: 'string',
        description: 'Ringkasan kondisi fisik, cedera, atau pantangan gerak user (wajib diisi jika belum disimpan lewat simpan_profil_sementara).',
      },
      ringkasan_plan: { type: 'string', description: 'Ringkasan padat rencana kebiasaan harian user.' },
      detail_program: SCHEMA_DETAIL_PROGRAM,
      kebiasaan_pendukung: SCHEMA_KEBIASAAN_PENDUKUNG,
      catatan_keamanan: SCHEMA_CATATAN_KEAMANAN,
      target_utama: { type: 'array', items: { type: 'string' }, description: 'Daftar target terukur user.' },
      metrik_pantauan: { type: 'array', items: { type: 'string' }, description: 'Metrik yang akan dicatat harian/mingguan, misal ["olahraga", "kalori", "tensi", "berat_badan", "rokok", "air"].' },
      daftar_jadwal: {
        type: 'array',
        items: SCHEMA_JADWAL_ITEM,
        description:
          'HANYA pengingat yang diminta atau disetujui user di obrolan (biasanya cukup 1 rutinitas utama). ' +
          'Jangan menambah check-in, evaluasi, atau jadwal lain yang tidak pernah dibahas. ' +
          'Kalau user minta langsung dibuatkan tanpa menyebut jam, pakai satu jam yang paling masuk akal dari obrolan dan sebutkan di balasan bahwa jamnya bisa diganti.',
      },
      tanpa_pengingat: { type: 'boolean', description: 'true HANYA kalau user jelas menolak diingatkan, sehingga daftar_jadwal memang kosong.' },
    },
    ['ringkasan_plan', 'detail_program', 'daftar_jadwal'],
  ),
  TOOL_UNDANGAN,
  TOOL_INFO_KOMUNITAS,
];

const TOOLS_HARIAN = [
  fn(
    'catat_log_harian',
    'Catat laporan aktivitas, makanan/kalori, tensi, gula darah, berat badan, rokok, tidur, air, atau izin hari ini ke database.',
    {
      kategori: {
        type: 'string',
        enum: KATEGORI_LOG,
        description: 'Kategori catatan harian.',
      },
      ringkasan: { type: 'string', description: 'Ringkasan singkat jelas, misal "Jalan pagi 25 menit" atau "Makan siang nasi + ayam bakar (~550 kkal)".' },
      data: {
        type: 'object',
        additionalProperties: true,
        description: 'Data angka/detail terstruktur jika ada, misal {"kalori": 550, "protein_g": 32} atau {"sistolik": 125, "diastolik": 80} atau {"durasi_menit": 25}.',
      },
      tanggal: { type: 'string', description: 'Opsional YYYY-MM-DD (waktu lokal user) jika user melaporkan untuk hari kemarin. Kosongkan untuk hari ini.' },
    },
    ['kategori', 'ringkasan'],
  ),
  fn(
    'ubah_log',
    'Koreksi satu catatan harian yang salah (misal angka tensi keliru, salah kategori, atau salah tanggal) berdasarkan [ID x] di LOG 7 HARI TERAKHIR atau hasil lihat_progres. Isi hanya bagian yang dikoreksi.',
    {
      log_id: { type: 'integer', description: 'ID log yang dikoreksi.' },
      ringkasan: { type: 'string', description: 'Ringkasan baru jika berubah.' },
      kategori: { type: 'string', enum: KATEGORI_LOG, description: 'Kategori baru jika salah kategori.' },
      data: { type: 'object', additionalProperties: true, description: 'Data angka yang dikoreksi, misal {"sistolik": 130}. Di-merge dengan data lama.' },
      tanggal: { type: 'string', description: 'Tanggal baru YYYY-MM-DD jika salah tanggal.' },
    },
    ['log_id'],
  ),
  fn(
    'hapus_log',
    'Hapus satu catatan harian yang dobel atau tidak jadi dilakukan, berdasarkan [ID x] di LOG 7 HARI TERAKHIR atau hasil lihat_progres.',
    {
      log_id: { type: 'integer', description: 'ID log yang dihapus.' },
    },
    ['log_id'],
  ),
  fn(
    'lihat_progres',
    'Ambil ringkasan progres dan daftar log user untuk beberapa hari terakhir.',
    {
      jumlah_hari: { type: 'integer', description: 'Jumlah hari ke belakang (default 7, maks 30).' },
    },
  ),
  fn(
    'tambah_jadwal',
    'Tambahkan satu jadwal pengingat atau check-in baru untuk user.',
    SCHEMA_JADWAL_ITEM.properties,
    ['nama_rutinitas', 'hari_pola', 'jam_wib'],
  ),
  fn(
    'hapus_jadwal',
    'Hapus satu jadwal pengingat berdasarkan ID jadwal yang terlihat di STATE.',
    {
      jadwal_id: { type: 'integer', description: 'ID jadwal yang akan dihapus.' },
    },
    ['jadwal_id'],
  ),
  fn(
    'perbarui_plan',
    'Perbarui rencana user setelah user setuju dengan perubahannya (misal latihan dinaikkan/diringankan, ganti fokus, tambah kebiasaan, atau ada pantangan baru). Isi hanya bagian yang berubah; bagian lain tetap.',
    {
      ringkasan_plan: { type: 'string', description: 'Ringkasan plan terbaru.' },
      detail_program: SCHEMA_DETAIL_PROGRAM,
      kebiasaan_pendukung: SCHEMA_KEBIASAAN_PENDUKUNG,
      catatan_keamanan: SCHEMA_CATATAN_KEAMANAN,
      target_utama: { type: 'array', items: { type: 'string' } },
      metrik_pantauan: { type: 'array', items: { type: 'string' } },
    },
  ),
  fn(
    'jeda_pendampingan',
    'Jeda sementara semua pengingat, check-in, rekap mingguan, dan kabar kendor ke Team Hore saat user minta rehat (misal sakit, mudik, liburan, sibuk berat). ' +
      'Kalau jedanya baru mulai nanti (misal "minggu depan", "mulai Jumat"), WAJIB isi mulai_tanggal; hitung tanggalnya dari WAKTU SEKARANG di STATE. ' +
      'Isi jumlah_hari ATAU sampai_tanggal; kosongkan keduanya kalau user minta berhenti sampai dia sendiri bilang lanjut.',
    {
      mulai_tanggal: { type: 'string', description: 'Tanggal pertama jeda (YYYY-MM-DD). Kosongkan kalau jeda mulai hari ini.' },
      jumlah_hari: { type: 'integer', description: `Lama jeda dalam hari, dihitung dari tanggal mulai (maks ${MAKS_HARI_JEDA}).` },
      sampai_tanggal: { type: 'string', description: 'Tanggal terakhir jeda (YYYY-MM-DD, inklusif). Pengingat jalan lagi sehari sesudahnya.' },
    },
  ),
  fn(
    'atur_pesan_otomatis',
    'Nyalakan atau matikan pesan yang kamu kirim duluan. Panggil saat user keberatan sering dichat duluan atau tidak mau info promo, atau minta dinyalakan lagi. Pengingat rutinitas tidak terpengaruh (untuk itu pakai jeda_pendampingan atau hapus_jadwal).',
    {
      ngobrol_duluan: { type: 'boolean', description: 'false = berhenti mengajak ngobrol duluan. Isi hanya kalau ini yang diminta.' },
      info_promo: { type: 'boolean', description: 'false = berhenti mengirim info promo. Isi hanya kalau ini yang diminta.' },
    },
  ),
  fn(
    'lanjutkan_pendampingan',
    'Aktifkan lagi pengingat & check-in setelah jeda (atau batalkan jeda yang sudah dijadwalkan), saat user bilang mau lanjut.',
  ),
  fn(
    'perbarui_profil_user',
    'Perbarui atau lengkapi profil user secara diam-diam di belakang layar setiap kali ada informasi baru yang muncul di obrolan harian (misal domisili, tempat kerja, status keluarga, etnis/budaya, umur, jenis kelamin, kondisi fisik, atau kebiasaan lain).',
    PROPS_PROFIL_USER,
  ),
  fn(
    'ubah_gaya_bahasa',
    'Ubah bahasa atau gaya bicara bot sesuai permintaan user (misal bahasa Jawa, Sunda, gaul, santai, atau kembali ke formal & tegas).',
    {
      gaya_bahasa: { type: 'string', description: 'Deskripsi jelas bahasa & gaya bicara baru.' },
    },
    ['gaya_bahasa'],
  ),
  TOOL_UNDANGAN,
  TOOL_INFO_KOMUNITAS,
  fn(
    'nonaktifkan_team_hore',
    'Hapus/nonaktifkan relasi Team Hore berdasarkan ID yang terlihat di STATE.',
    {
      team_hore_id: { type: 'integer', description: 'ID Team Hore yang akan dinonaktifkan.' },
    },
    ['team_hore_id'],
  ),
];

function buatTemplateUndanganTeamHore(namaMember, kodeUndangan, botPhone = config.botPhoneNumber) {
  const teksPraIsi = encodeURIComponent(`Halo ${config.personaName}, aku siap jadi Team Hore-nya ${namaMember || 'temanku'}! (${kodeUndangan})`);
  const linkWa = botPhone
    ? `https://wa.me/${botPhone}?text=${teksPraIsi}`
    : `(kirim pesan ini ke nomor ${config.personaName}: Aku siap jadi Team Hore ${kodeUndangan})`;

  return [
    'Halo! Aku lagi mulai hidup lebih sehat, dan aku butuh kamu 🙏',
    'Jadi *Team Hore*-ku ya! 📣 Nggak perlu ikut olahraga, cukup kirim semangat kalau aku mulai kendor.',
    `Nanti *${config.personaName}*, asisten AI dari *${config.botName}*, yang ngabarin kamu 😊`,
    `Klik link ini, terus kirim pesannya 👇\n${linkWa}`,
  ].join('\n\n');
}

/**
 * Kembalikan daftar alasan untuk setiap jadwal yang jam atau pola harinya tidak bisa dipahami.
 */
function cariJadwalTidakValid(daftarJadwal) {
  const masalah = [];
  (Array.isArray(daftarJadwal) ? daftarJadwal : []).forEach((item, idx) => {
    const nama = item?.nama_rutinitas || `jadwal ke-${idx + 1}`;
    if (!normalisasiJam(item?.jam_wib || item?.jam)) {
      masalah.push(`"${nama}" jam "${item?.jam_wib ?? ''}" tidak dikenali`);
    }
    if (!normalisasiHariPola(item?.hari_pola ?? item?.hari)) {
      masalah.push(`"${nama}" hari_pola "${item?.hari_pola ?? ''}" tidak dikenali`);
    }
  });
  return masalah;
}

const SAPAAN_LAKI = /^(?:mas|pak|bapak|bang|abang|om|aa|kang|akang|uda|bli|koh|ko|cak|mase)\b/i;
const SAPAAN_PEREMPUAN = /^(?:mbak|mba|bu|ibu|teh|teteh|ceu|uni|tante|neng|mbok|cik|ci|jeng|eneng)\b/i;

/**
 * Tebak jenis kelamin dari sapaan panggilan (Mas/Pak = L, Mbak/Bu = P). "Kak"/nama saja -> null (netral).
 */
function tebakJenisKelaminDariPanggilan(panggilan) {
  const s = String(panggilan || '').trim();
  if (SAPAAN_LAKI.test(s)) return 'L';
  if (SAPAAN_PEREMPUAN.test(s)) return 'P';
  return null;
}

/**
 * "Mas Mirza" -> "Mirza"; "Kak" -> "" (tidak ada nama).
 */
function namaDariPanggilan(panggilan) {
  return String(panggilan || '')
    .trim()
    .replace(SAPAAN_LAKI, '')
    .replace(SAPAAN_PEREMPUAN, '')
    .replace(/^(?:kak|kakak|dek|adik)\b/i, '')
    .trim();
}

function kumpulkanUpdateProfil(args) {
  const profilUpdate = {};
  const kunciLangsung = [
    'panggilan',
    'umur',
    'jenis_kelamin',
    'usia_dan_postur',
    'kondisi_fisik_dan_cedera',
    'goals',
    'pola_makan_minum_tidur',
    'kesibukan',
    'sarana',
    'preferensi_aktivitas',
    'hambatan',
    'domisili',
    'pekerjaan_dan_lokasi_kerja',
    'status_keluarga',
    'kuliner_daerah',
    'kebiasaan_lain',
    'catatan_tambahan',
  ];
  for (const k of kunciLangsung) {
    if (args[k] !== undefined && args[k] !== null && args[k] !== '') {
      profilUpdate[k] = args[k];
    }
  }
  if (profilUpdate.jenis_kelamin) {
    profilUpdate.jenis_kelamin = String(profilUpdate.jenis_kelamin).trim().toUpperCase();
    if (!['L', 'P'].includes(profilUpdate.jenis_kelamin)) delete profilUpdate.jenis_kelamin;
  }
  if (!profilUpdate.jenis_kelamin && profilUpdate.panggilan) {
    const tebakan = tebakJenisKelaminDariPanggilan(profilUpdate.panggilan);
    if (tebakan) profilUpdate.jenis_kelamin = tebakan;
  }
  // Zona waktu: yang disebut user menang; kalau tidak, tebak dari domisili (hanya kalau jelas)
  const zona = normalisasiZona(args.zona_waktu) || (profilUpdate.domisili ? tebakZonaDariDomisili(profilUpdate.domisili) : null);
  if (zona) profilUpdate.zona_waktu = zona;
  const fields = {};
  if (Object.keys(profilUpdate).length > 0) fields.profil = profilUpdate;
  // Nama disimpan tanpa sapaan ("Mas Dimas" -> "Dimas")
  const nama = namaDariPanggilan(args.nama) || namaDariPanggilan(profilUpdate.panggilan);
  if (nama) fields.nama = nama;
  if (args.gaya_bahasa) fields.gaya_bahasa = args.gaya_bahasa;
  return fields;
}

/**
 * Terapkan update profil ke DB dengan aturan merge yang aman:
 * field teks diganti, goals/sarana digabung, faktor_kesehatan di-merge, peristiwa ditambahkan.
 */
function terapkanUpdateProfil(store, jid, args = {}) {
  const userLama = store.pastikanUser(jid);
  const profilLama = userLama.profil || {};
  const fields = kumpulkanUpdateProfil(args);
  const profil = { ...(fields.profil || {}) };

  for (const k of ['goals', 'sarana']) {
    if (profil[k] !== undefined) profil[k] = gabungDaftar(profilLama[k], profil[k]);
  }
  if (args.faktor_kesehatan && typeof args.faktor_kesehatan === 'object' && !Array.isArray(args.faktor_kesehatan)) {
    const gabung = gabungFaktorKesehatan(profilLama.faktor_kesehatan, args.faktor_kesehatan);
    if (JSON.stringify(gabung) !== JSON.stringify(profilLama.faktor_kesehatan || {})) profil.faktor_kesehatan = gabung;
  }
  if (args.peristiwa && (!Array.isArray(args.peristiwa) || args.peristiwa.length > 0)) {
    profil.catatan_peristiwa = tambahPeristiwa(profilLama.catatan_peristiwa, args.peristiwa, tanggalHariIniISO());
  }

  if (Object.keys(profil).length > 0) fields.profil = profil;
  else delete fields.profil;
  if (Object.keys(fields).length === 0) return userLama;
  return store.updateUser(jid, fields);
}

const ERROR_LOG_TIDAK_ADA =
  'LOG_TIDAK_DITEMUKAN: ID log tidak ada atau bukan milik user. Cek [ID x] di LOG 7 HARI TERAKHIR atau panggil lihat_progres dulu.';

function teksTerisi(nilai) {
  return typeof nilai === 'string' && nilai.trim() !== '';
}

/**
 * Ambil hanya bagian rencana yang benar-benar dikirim; detail_program di-merge dengan yang lama.
 */
function rakitPerubahanPlan(planLama, args) {
  const perubahan = {};
  for (const kunci of ['ringkasan_plan', 'catatan_keamanan']) {
    if (teksTerisi(args[kunci])) perubahan[kunci] = args[kunci].trim();
  }
  for (const kunci of ['kebiasaan_pendukung', 'target_utama', 'metrik_pantauan']) {
    if (Array.isArray(args[kunci]) && args[kunci].length > 0) perubahan[kunci] = args[kunci];
  }
  if (args.detail_program && typeof args.detail_program === 'object') {
    const detailBaru = Object.fromEntries(Object.entries(args.detail_program).filter(([, v]) => teksTerisi(v)));
    if (Object.keys(detailBaru).length > 0) perubahan.detail_program = { ...(planLama.detail_program || {}), ...detailBaru };
  }
  return perubahan;
}

/**
 * Rentang jeda { mulai, sampai } (keduanya inklusif). Null kalau tanggalnya tidak valid.
 */
function tentukanRentangJeda(args = {}) {
  const hariIni = tanggalHariIniISO();
  let mulai = hariIni;
  if (teksTerisi(args.mulai_tanggal)) {
    mulai = args.mulai_tanggal.trim();
    if (!POLA_TANGGAL_ISO.test(mulai) || mulai < hariIni) return null;
  }
  if (teksTerisi(args.sampai_tanggal)) {
    const sampai = args.sampai_tanggal.trim();
    return POLA_TANGGAL_ISO.test(sampai) && sampai >= mulai ? { mulai, sampai } : null;
  }
  const jumlah = Math.round(Number(args.jumlah_hari));
  if (jumlah > 0) {
    const dari = new Date(`${mulai}T12:00:00+07:00`);
    return { mulai, sampai: tanggalMundurISO(-(Math.min(MAKS_HARI_JEDA, jumlah) - 1), dari) };
  }
  return { mulai, sampai: JEDA_TANPA_BATAS };
}

/**
 * Taruh undangan siap terusin di antrean pesan tambahan (sekali per giliran), dikirim tepat setelah balasan AI.
 */
function lampirkanUndangan(store, ctx) {
  const undangan = store.buatUndanganTeamHore(ctx.jid, { batasHariKendor: config.teamHore.batasHariKendor });
  if (!ctx.pesanTambahan) ctx.pesanTambahan = [];
  if (!ctx.undanganTerlampir) {
    ctx.pesanTambahan.push(buatTemplateUndanganTeamHore(store.getUser(ctx.jid)?.nama, undangan.kode_undangan));
    ctx.undanganTerlampir = true;
  }
  return undangan;
}

/**
 * Pindahkan Team Hore menjadi member baru. Riwayat obrolannya dimulai dari nol supaya giliran sebagai Team Hore
 * tidak dihitung sebagai sesi kenalan; nama yang sudah diketahui tetap terbawa.
 */
function mulaiProgramSendiri(store, jid) {
  store.resetHistory(jid);
  return store.updateUser(jid, { status: 'ONBOARDING', terakhir_interaksi: tanggalHariIniISO(), profil: { _ikut_program: true } });
}

function hentikanTeamHore(store, jid) {
  const didukung = store.getMemberYangDidukung(jid);
  for (const rel of didukung) store.nonaktifkanTeamHore(rel.id, jid);
  return didukung.map((d) => d.member_nama || 'temanmu');
}

function buatEksekutorTools(store) {
  async function simpanProfilHelper(args, ctx) {
    const updated = terapkanUpdateProfil(store, ctx.jid, args);
    return { ok: true, nama: updated.nama, profil: updated.profil, gaya_bahasa: updated.gaya_bahasa };
  }

  return {
    simpan_profil_sementara: simpanProfilHelper,
    perbarui_profil_user: simpanProfilHelper,

    async simpan_plan_user(args, ctx) {
      const userLama = store.pastikanUser(ctx.jid);
      const kondisiFisik = String(
        args.kondisi_fisik_dan_cedera || userLama.profil?.kondisi_fisik_dan_cedera || '',
      ).trim();
      const jenisKelamin = String(
        args.jenis_kelamin ||
          userLama.profil?.jenis_kelamin ||
          tebakJenisKelaminDariPanggilan(userLama.profil?.panggilan) ||
          '',
      ).trim().toUpperCase();

      // Safety Gate 1: jenis kelamin wajib diketahui (L/P)
      if (jenisKelamin !== 'L' && jenisKelamin !== 'P') {
        return {
          ok: false,
          error:
            'BELUM_JENIS_KELAMIN: Jenis kelamin user ("L" atau "P") wajib diketahui sebelum menyimpan rencana. Jika sudah jelas dari obrolan/panggilan (Pak/Bu/Mas/Mbak), isi argumen jenis_kelamin sekarang; jika belum jelas, tanyakan santai dulu (misal enaknya dipanggil Mas atau Mbak).',
        };
      }

      // Safety Gate 2: pastikan kondisi fisik / riwayat cedera / keluhan sudah digali sebelum menyepakati program olahraga
      if (!kondisiFisik) {
        return {
          ok: false,
          error:
            'BELUM_SCREENING_FISIK: kondisi fisik user belum tersimpan. Kalau user SUDAH menceritakannya di obrolan (cedera, nyeri, tensi/gula, penyakit, atau bilang tidak ada keluhan), ' +
            'isi argumen `kondisi_fisik_dan_cedera` dengan ringkasan itu lalu panggil ulang `simpan_plan_user` sekarang tanpa bertanya lagi. ' +
            'Kalau memang belum pernah dibahas, tanyakan dulu dengan santai soal riwayat cedera (kaki, lutut, pinggang, bahu) atau keluhan/penyakit supaya sarannya aman.',
        };
      }

      // Gate 3: semua jadwal yang disepakati harus valid, jangan ada yang terbuang diam-diam
      const jadwalTidakValid = cariJadwalTidakValid(args.daftar_jadwal || []);
      if (jadwalTidakValid.length > 0) {
        return {
          ok: false,
          error:
            `JADWAL_TIDAK_VALID: ${jadwalTidakValid.join('; ')}. ` +
            'Perbaiki lalu panggil ulang simpan_plan_user: jam_wib wajib format 24 jam HH:MM (misal "06:30", "20:00"), ' +
            'hari_pola salah satu dari "setiap_hari", "hari_kerja", "akhir_pekan", atau daftar hari seperti "senin,rabu,jumat". Tidak ada yang disimpan dulu.',
        };
      }

      // Gate 4: tanpa jadwal, pengingat yang dijanjikan ke user tidak akan pernah datang
      const jumlahJadwal = Array.isArray(args.daftar_jadwal) ? args.daftar_jadwal.length : 0;
      if (jumlahJadwal === 0 && args.tanpa_pengingat !== true) {
        return {
          ok: false,
          error:
            'JADWAL_KOSONG: `daftar_jadwal` belum diisi, jadi pengingatnya tidak akan jalan. Kalau user sudah menyebut jam dan harinya, isi `daftar_jadwal` lalu panggil ulang simpan_plan_user sekarang. ' +
            'Kalau belum pernah dibahas, tanyakan dulu enaknya diingetin jam berapa dan hari apa. Isi `tanpa_pengingat: true` HANYA kalau user jelas bilang tidak mau diingatkan.',
        };
      }

      const planBaru = {
        ringkasan_plan: args.ringkasan_plan,
        detail_program: args.detail_program || args.detail_latihan || null,
        kebiasaan_pendukung: args.kebiasaan_pendukung || [],
        catatan_keamanan: args.catatan_keamanan || '',
        target_utama: args.target_utama || userLama.profil?.goals || [],
        metrik_pantauan: args.metrik_pantauan || [],
        disetujui_pada: tanggalHariIniISO(),
      };

      const profilTambahan = {
        kondisi_fisik_dan_cedera: kondisiFisik,
        jenis_kelamin: jenisKelamin,
      };
      if (args.umur) profilTambahan.umur = args.umur;

      const fields = {
        status: 'AKTIF',
        profil: profilTambahan,
        plan: planBaru,
      };
      const namaBersih = namaDariPanggilan(args.nama);
      if (namaBersih) fields.nama = namaBersih;
      if (args.gaya_bahasa) fields.gaya_bahasa = args.gaya_bahasa;

      const userBaru = store.updateUser(ctx.jid, fields);
      const jadwals = store.gantiSemuaJadwalUser(ctx.jid, args.daftar_jadwal || []);
      // Kartu ringkasan rencana dikirim otomatis sebelum balasan AI (mudah disimpan/di-pin user)
      if (!ctx.pesanSebelum) ctx.pesanSebelum = [];
      ctx.pesanSebelum.push(buatKartuRencana(userBaru, jadwals));
      // Orang yang dia dukung adalah calon Team Hore paling pas: saling jaga
      const didukung = store.getMemberYangDidukung(ctx.jid).map((d) => d.member_nama).filter(Boolean);
      return {
        ok: true,
        status: 'AKTIF',
        jumlah_jadwal: jadwals.length,
        jadwal: jadwals.map((j) => ({ id: j.id, jam_wib: j.jam_wib, hari_pola: j.hari_pola, nama_rutinitas: j.nama_rutinitas })),
        catatan:
          catatanJadwalLewat(jadwals, zonaUser(userBaru)) +
          (jadwals.length ? catatanPengingatPertama(jadwals, zonaUser(userBaru)) : 'User memilih tanpa pengingat, jadi jangan menjanjikan akan mengingatkan. ') +
          'Kartu rencana singkat (fokus, jadwal pengingat, Plan B) otomatis terkirim tepat SEBELUM balasanmu, jadi jangan ulang isinya. ' +
          `Balasanmu 2 paragraf pendek: (1) konfirmasi hangat plus kapan pengingat pertamanya; (2) soal Team Hore. ${ARAHAN_TEAM_HORE} ` +
          (didukung.length ? `User ini sendiri Team Hore-nya ${didukung.join(' dan ')}, jadi sarankan ${didukung[0]} sebagai orang pertama yang dia ajak, biar saling jaga. ` : '') +
          CONTOH_TEAM_HORE,
      };
    },

    async catat_log_harian(args, ctx) {
      if (!String(args.ringkasan || '').trim()) {
        return { ok: false, error: 'RINGKASAN_KOSONG: isi `ringkasan` dengan laporan user yang jelas sebelum mencatat.' };
      }
      const log = store.catatLogHarian(ctx.jid, {
        tanggal: args.tanggal || tanggalHariIniISO(zonaUser(store.getUser(ctx.jid))),
        kategori: args.kategori,
        ringkasan: args.ringkasan,
        data: args.data || {},
        sumber: ctx.sumber || 'teks',
      });
      return {
        ok: true,
        id: log.id,
        tanggal: log.tanggal,
        kategori: log.kategori,
        ringkasan: log.ringkasan,
        ...(log.duplikat ? { duplikat: true, catatan: 'Laporan yang sama sudah tercatat hari itu, jadi tidak dicatat dua kali.' } : {}),
      };
    },

    async lihat_progres(args, ctx) {
      const hari = Math.min(30, Math.max(1, Number(args.jumlah_hari) || 7));
      const hariIni = tanggalHariIniISO(zonaUser(store.getUser(ctx.jid)));
      const ringkasan = store.hitungRingkasanKonsistensi(ctx.jid, hari, hariIni);
      const logs = store.getLogRentang(ctx.jid, hari, hariIni).slice(0, 20);
      return {
        ok: true,
        ringkasan,
        logs: logs.map((l) => ({ id: l.id, tanggal: l.tanggal, kategori: l.kategori, ringkasan: l.ringkasan, data: l.data })),
      };
    },

    async tambah_jadwal(args, ctx) {
      try {
        const j = store.tambahJadwalUser(ctx.jid, args);
        const zona = zonaUser(store.getUser(ctx.jid));
        const catatan = catatanJadwalLewat([j], zona) + catatanPengingatPertama([j], zona);
        return catatan ? { ok: true, jadwal: j, catatan } : { ok: true, jadwal: j };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },

    async hapus_jadwal(args, ctx) {
      const berhasil = store.hapusJadwalUser(ctx.jid, Number(args.jadwal_id));
      return { ok: berhasil, pesan: berhasil ? 'Jadwal dihapus.' : 'ID jadwal tidak ditemukan.' };
    },

    async perbarui_plan(args, ctx) {
      const user = store.pastikanUser(ctx.jid);
      const perubahan = rakitPerubahanPlan(user.plan || {}, args);
      if (Object.keys(perubahan).length === 0) {
        return { ok: false, error: 'TIDAK_ADA_PERUBAHAN: isi minimal satu bagian rencana yang berubah.' };
      }
      const planBaru = { ...(user.plan || {}), ...perubahan, diperbarui_pada: tanggalHariIniISO() };
      store.updateUser(ctx.jid, { plan: planBaru });
      return { ok: true, bagian_diubah: Object.keys(perubahan), plan: planBaru };
    },

    async ubah_log(args, ctx) {
      if (args.tanggal && !POLA_TANGGAL_ISO.test(String(args.tanggal))) {
        return { ok: false, error: 'TANGGAL_TIDAK_VALID: pakai format YYYY-MM-DD.' };
      }
      const log = store.ubahLog(ctx.jid, Number(args.log_id), {
        tanggal: args.tanggal,
        kategori: KATEGORI_LOG.includes(args.kategori) ? args.kategori : undefined,
        ringkasan: args.ringkasan,
        data: args.data,
      });
      if (!log) return { ok: false, error: ERROR_LOG_TIDAK_ADA };
      return { ok: true, log: { id: log.id, tanggal: log.tanggal, kategori: log.kategori, ringkasan: log.ringkasan, data: log.data } };
    },

    async hapus_log(args, ctx) {
      const log = store.hapusLog(ctx.jid, Number(args.log_id));
      if (!log) return { ok: false, error: ERROR_LOG_TIDAK_ADA };
      return { ok: true, terhapus: { id: log.id, tanggal: log.tanggal, kategori: log.kategori, ringkasan: log.ringkasan } };
    },

    async jeda_pendampingan(args, ctx) {
      // Model tanpa reasoning sering lupa mulai_tanggal saat user bilang "minggu depan cuti": tebak dari ucapan user
      const tebakanMulai = teksTerisi(args.mulai_tanggal) ? null : tebakTanggalMulaiDariTeks(ctx.teksUser);
      const rentang = tentukanRentangJeda(tebakanMulai ? { ...args, mulai_tanggal: tebakanMulai } : args);
      if (!rentang) {
        return {
          ok: false,
          error: 'TANGGAL_TIDAK_VALID: tanggal harus YYYY-MM-DD, mulai_tanggal tidak boleh sebelum hari ini, dan sampai_tanggal tidak boleh sebelum tanggal mulai.',
        };
      }
      const { mulai, sampai } = rentang;
      store.jedaPendampingan(ctx.jid, sampai, mulai);
      const tanpaBatas = sampai === JEDA_TANPA_BATAS;
      const nanti = mulai > tanggalHariIniISO();
      return {
        ok: true,
        jeda_mulai: mulai,
        jeda_sampai: tanpaBatas ? null : sampai,
        tanpa_batas: tanpaBatas,
        catatan:
          (tebakanMulai ? `Tanggal mulai diisi otomatis ${mulai} sesuai ucapan user. ` : '') +
          (nanti
            ? `Jeda baru mulai ${mulai}; sampai sebelum tanggal itu pengingat tetap jalan seperti biasa. `
            : 'Pengingat, check-in, rekap mingguan, dan kabar kendor ke Team Hore berhenti mulai hari ini. ') +
          (tanpaBatas ? 'Jeda berlaku sampai user bilang lanjut. ' : `Pengingat jalan lagi otomatis sehari setelah ${sampai}. `) +
          'Sebutkan tanggalnya dengan jelas ke user, dan bahwa dia cukup bilang "lanjut" kapan pun mau mulai lagi.',
      };
    },

    async lanjutkan_pendampingan(args, ctx) {
      const user = store.pastikanUser(ctx.jid);
      if (!sedangJeda(user) && !jedaTerjadwal(user)) {
        return { ok: true, catatan: 'User tidak sedang jeda dan tidak punya jeda terjadwal; pengingat memang sudah aktif.' };
      }
      store.lanjutkanPendampingan(ctx.jid);
      return { ok: true, jumlah_jadwal_aktif: store.getJadwalUser(ctx.jid).length };
    },

    async atur_pesan_otomatis(args, ctx) {
      const profil = {};
      if (typeof args.ngobrol_duluan === 'boolean') profil._tanpa_inisiatif = !args.ngobrol_duluan;
      if (typeof args.info_promo === 'boolean') profil._tanpa_promo = !args.info_promo;
      if (Object.keys(profil).length === 0) return { ok: false, error: 'KOSONG: isi `ngobrol_duluan` atau `info_promo` sesuai permintaan user.' };
      store.updateUser(ctx.jid, { profil });
      return { ok: true, catatan: 'Sudah diatur. Konfirmasi singkat, dan sebut pengingat rutinitasnya tetap jalan.' };
    },

    async atur_promo(args, ctx) {
      if (!adalahAdmin(ctx.jid)) return BUKAN_ADMIN;
      ctx.urusanAdmin = true;
      if (ctx.fotoTanpaPesan) {
        return { ok: false, error: 'TANYA_DULU: admin baru mengirim fotonya tanpa pesan apa pun, jadi belum tentu mau dipasang. Sebut singkat promo yang kebaca di foto, lalu tanya mau dipasang atau tidak.' };
      }
      const hariIni = tanggalHariIniISO(zonaUser(store.getUser(ctx.jid)));
      const lama = bacaDetailPromo(hariIni);
      const teks = rapikanTeksPromo(args.isi) || lama?.teks || '';
      if (!teks) return { ok: false, error: 'ISI_KOSONG: belum ada promo yang bisa diubah. Tanyakan dulu promonya apa.' };
      if (/https?:|www\.|wa\.me|\.(?:com|id|net)\b/i.test(teks)) return { ok: false, error: 'ADA_LINK: isi promo tidak boleh memuat link. Tulis intinya saja, linknya ditaruh admin di status WhatsApp.' };
      if (teks.length > MAKS_KARAKTER_PROMO) {
        return { ok: false, error: `KEPANJANGAN: ${teks.length} karakter, maksimal ${MAKS_KARAKTER_PROMO}. Ringkas sendiri ke intinya tanpa mengubah angka, lalu panggil ulang. Detail lainnya cukup di status WhatsApp.` };
      }

      const isiBaru = teks !== lama?.teks;
      const lamaBerlaku = ['AKTIF', 'TERJADWAL'].includes(lama?.keadaan);
      // Ralat isi tidak boleh diam-diam menghilangkan tanggal: promo yang dijadwalkan Jumat bisa jadi aktif hari ini
      const tanggalLama = [lama?.mulai > hariIni && !args.mulai ? `mulai: ${lama.mulai}` : '', lama?.sampai && !args.sampai && args.tanpa_batas !== true ? `sampai: ${lama.sampai}` : ''].filter(Boolean);
      if (isiBaru && lamaBerlaku && tanggalLama.length > 0 && args.promo_lain !== true) {
        return {
          ok: false,
          error: `TANGGAL_LAMA: promo sebelumnya punya ${tanggalLama.join(', ')}. Kalau ini ralat atau ganti kata-kata, panggil ulang dengan tanggal itu juga. Kalau ini promo yang berbeda, panggil ulang dengan \`promo_lain: true\`.`,
        };
      }
      const masihBerlaku = lamaBerlaku && !isiBaru;
      let mulai = args.mulai || (masihBerlaku ? lama.mulai : null);
      const sampai = args.tanpa_batas === true ? null : args.sampai || (masihBerlaku ? lama.sampai : null);
      if ([mulai, sampai].some((t) => t && !tanggalValid(t))) return { ok: false, error: 'TANGGAL_SALAH: pakai format YYYY-MM-DD dari KALENDER.' };
      if (mulai && mulai <= hariIni) mulai = null;
      if (sampai && sampai < (mulai || hariIni)) return { ok: false, error: `TANGGAL_LEWAT: ${hariTanggalTampil(sampai)} sudah lewat atau lebih awal dari tanggal mulainya. Tanyakan tanggal yang benar.` };

      simpanPromo({ teks, mulai, sampai });
      ctx.konfirmasiCadangan = `Sip, promonya udah kepasang${mulai ? ` mulai ${hariTanggalTampil(mulai)}` : ''}, ${sampai ? `sampai ${hariTanggalTampil(sampai)}` : 'jalan terus sampai kamu minta berhenti'} ya 👌`;
      if (isiBaru) ctx.pesanTambahan.push(buatTeksPromoPenutup(teks, { hariIni: mulai || hariIni }));
      return {
        ok: true,
        isi: teks,
        mulai: mulai ? hariTanggalTampil(mulai) : 'sekarang',
        sampai: sampai ? hariTanggalTampil(sampai) : 'belum ada tanggal selesai, jalan terus sampai dimatikan',
        catatan:
          'Balas seperti rekan kerja di chat: SATU paragraf, maksimal 25 kata, sebut berlaku sampai kapan sesuai data di atas. Jangan mengulang isi promonya dan jangan menjelaskan cara kerjanya. ' +
          (isiBaru
            ? 'Contoh pesan untuk user otomatis terkirim tepat di bawah balasanmu. Contoh balasan: "Sip, udah jalan sampai Minggu 27 Des ya 🙌 Detailnya jangan lupa ditaruh di status. User nanti dapetnya kayak gini 👇"'
            : 'Contoh balasan: "Oke, aku panjangin sampai Kamis 31 Des ya 👌"'),
      };
    },

    async matikan_promo(args, ctx) {
      if (!adalahAdmin(ctx.jid)) return BUKAN_ADMIN;
      ctx.urusanAdmin = true;
      const lama = bacaDetailPromo();
      if (!lama) return { ok: true, catatan: 'Memang sedang tidak ada promo. Sampaikan santai.' };
      simpanPromo();
      ctx.konfirmasiCadangan = 'Oke, promonya udah aku matiin buat semua user 👌';
      return { ok: true, promo_dimatikan: lama.teks, catatan: 'Sudah mati untuk semua user. Balas 1 kalimat santai, sekalian ingatkan hapus statusnya kalau masih terpasang.' };
    },

    async ubah_gaya_bahasa(args, ctx) {
      store.updateUser(ctx.jid, { gaya_bahasa: args.gaya_bahasa });
      return { ok: true, gaya_bahasa: args.gaya_bahasa };
    },

    async buat_undangan_team_hore(args, ctx) {
      lampirkanUndangan(store, ctx);
      return {
        ok: true,
        catatan:
          'Pesan undangan siap terusin otomatis terkirim tepat DI BAWAH balasanmu (sebut "di bawah ini", bukan "di atas"). Balas 1 sampai 2 kalimat: minta user meneruskannya ke minimal 2 orang terdekat sekarang juga; satu undangan ini bisa dipakai banyak orang. ' +
          'Jangan menanyakan nama atau hubungan orangnya.',
      };
    },

    async kirim_info_energi_sehat(args, ctx) {
      if (!ctx.pesanSebelum) ctx.pesanSebelum = [];
      if (!ctx.infoTerlampir) {
        ctx.pesanSebelum.push(buatTeksInfoKomunitas());
        ctx.infoTerlampir = true;
      }
      const user = store.updateUser(ctx.jid, { profil: { _info_terkirim: true, _channel_terkirim: true } });
      return {
        ok: true,
        catatan:
          'Teks info dan link channel otomatis terkirim tepat SEBELUM balasanmu, jadi jangan diulang. ' +
          (user.status === 'SUPPORTER'
            ? 'Balas 1 sampai 2 kalimat: ajak dia dengan yakin untuk mulai programnya sendiri hari ini, sebut langkah pertamanya cuma ngobrol santai sebentar, lalu tanya "Mulai sekarang?" dengan pilihan "1. Siap" dan "2. Nanti dulu".'
            : 'Balas 1 sampai 2 kalimat yang menyambung lagi ke obrolan kalian.'),
      };
    },

    async simpan_data_team_hore(args, ctx) {
      const nama = teksTerisi(args.nama) ? args.nama.trim() : null;
      const hubungan = teksTerisi(args.hubungan) ? args.hubungan.trim().slice(0, 60) : null;
      if (!nama && !hubungan) return { ok: false, error: 'DATA_KOSONG: isi `nama` atau `hubungan` yang benar-benar dia sebut.' };
      const user = nama ? terapkanUpdateProfil(store, ctx.jid, { nama, panggilan: nama }) : store.getUser(ctx.jid);
      const relasi = store.setDataSupporter(ctx.jid, { nama: nama ? user.nama : null, hubungan });
      const kurang = [user.nama ? '' : 'nama', relasi.some((r) => !r.hubungan) ? 'hubungan' : ''].filter(Boolean);
      const namaMember = relasi.map((r) => r.member_nama || 'temannya').join(' dan ');
      return {
        ok: true,
        nama: user.nama,
        hubungan,
        catatan: kurang.length
          ? `Tersimpan. Masih kurang: ${kurang.join(' dan ')}. Tanyakan itu dengan santai.`
          : `Tersimpan. Balas maksimal 2 paragraf pendek: (1) sapa dengan namanya dan bilang tugasnya ringan: kamu kabari singkat tiap minggu dan kalau ${namaMember} mulai kendor, dia tinggal kirim satu chat semangat, dan boleh bilang berhenti kapan saja; ` +
            '(2) tanya SATU hal: mau tahu lebih banyak soal komunitas ini nggak, buat dirinya sendiri juga, dengan pilihan "1. Mau" dan "2. Nggak dulu".',
      };
    },

    async mulai_program_sendiri(args, ctx) {
      const user = store.getUser(ctx.jid);
      if (!['SUPPORTER', 'ADMIN'].includes(user?.status)) return { ok: false, error: 'SUDAH_TERDAFTAR: orang ini sudah punya pendampingan sendiri.' };
      mulaiProgramSendiri(store, ctx.jid);
      return {
        ok: true,
        catatan:
          'Dia resmi mulai. Sambut keputusannya dengan semangat dalam 1 kalimat, bilang kenalannya santai dan boleh dicicil, lalu tanya SATU hal: apa yang paling pengen dia benahi soal badan atau kebiasaannya (kalau belum dia sebut). ' +
          (user.nama ? 'Namanya sudah kamu tahu, jangan ditanya lagi.' : 'Tanyakan juga enaknya dia dipanggil apa.'),
      };
    },

    async berhenti_team_hore(args, ctx) {
      const nama = hentikanTeamHore(store, ctx.jid);
      return {
        ok: true,
        catatan: `Kabar soal ${nama.join(' dan ') || 'member'} sudah dihentikan. Konfirmasi singkat, ucapkan terima kasih, dan jangan membujuk. Kalau suatu saat mau balik, dia cukup klik lagi link undangannya.`,
      };
    },

    async nonaktifkan_team_hore(args, ctx) {
      const ok = store.nonaktifkanTeamHore(Number(args.team_hore_id), ctx.jid);
      return { ok, pesan: ok ? 'Team Hore dinonaktifkan.' : 'ID Team Hore tidak ditemukan.' };
    },
  };
}

const TOOLS_GRILL_ME = [TOOLS_ONBOARDING[0], TOOL_INFO_KOMUNITAS];

module.exports = {
  TOOLS_GRILL_ME,
  TOOLS_ONBOARDING,
  TOOLS_HARIAN,
  TOOLS_TEAM_HORE,
  buatEksekutorTools,
  mulaiProgramSendiri,
  TOOLS_ADMIN,
  TOOLS_KHUSUS_ADMIN,
  hentikanTeamHore,
  buatTemplateUndanganTeamHore,
  kumpulkanUpdateProfil,
  terapkanUpdateProfil,
  tebakJenisKelaminDariPanggilan,
  namaDariPanggilan,
  FAKTOR_KESEHATAN_BAKU,
  normalisasiKunciFaktor,
  gabungFaktorKesehatan,
  gabungDaftar,
  tambahPeristiwa,
  rakitPerubahanPlan,
  tentukanRentangJeda,
  catatanPengingatPertama,
};
