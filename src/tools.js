const config = require('./config');
const { tanggalHariIniISO, normalisasiJam, normalisasiHariPola } = require('./waktu');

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

const SCHEMA_JADWAL_ITEM = {
  type: 'object',
  properties: {
    nama_rutinitas: { type: 'string', description: 'Nama singkat rutinitas, misal "Jalan pagi 20 menit" atau "Cek tensi pagi".' },
    hari_pola: {
      type: 'string',
      description: 'Pola hari: "setiap_hari", "hari_kerja", "akhir_pekan", atau daftar hari dipisah koma misal "senin,rabu,jumat". Tulis "jumat" tanpa apostrof.',
    },
    jam_wib: { type: 'string', description: 'Jam pengingat format 24 jam HH:MM saja tanpa teks lain, misal "06:30" atau "20:00" (jam 7 malam = "19:00").' },
    tipe: { type: 'string', enum: ['PENGINGAT', 'CHECKIN'], description: 'PENGINGAT untuk mulai aktivitas, CHECKIN untuk evaluasi/lapor.' },
    konteks: { type: 'string', description: 'Catatan singkat untuk pesan pengingat, misal "siapkan sepatu dan minum air putih dulu".' },
  },
  required: ['nama_rutinitas', 'hari_pola', 'jam_wib'],
};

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
  domisili: { type: 'string', description: 'Kota/daerah tempat tinggal user (digali bertahap secara natural).' },
  pekerjaan_dan_lokasi_kerja: { type: 'string', description: 'Bidang pekerjaan atau lokasi kerja user (digali bertahap secara natural).' },
  status_keluarga: { type: 'string', description: 'Status keluarga, misal "lajang", "menikah", "menikah, 2 anak" (digali bertahap secara natural).' },
  kuliner_daerah: {
    type: 'string',
    description: 'Kebiasaan makan atau kuliner daerah yang sering dikonsumsi, misal "sering masakan Padang", "suka sambal & lalapan", "sarapan nasi uduk" (jangan ditanya frontal).',
  },
  kebiasaan_lain: { type: 'string', description: 'Hobi, kebiasaan harian lain, atau preferensi makanan/aktivitas.' },
  catatan_tambahan: { type: 'string', description: 'Info penting lain.' },
};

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
      detail_program: {
        type: 'object',
        description: 'Detail operasional program yang konkret sesuai target user (olahraga, berhenti rokok, pola makan/BB, kontrol tensi/gula, atau tidur).',
        properties: {
          fokus_utama: { type: 'string', description: 'Fokus utama, misal "Latihan duduk low-impact", "Berhenti merokok bertahap", "Kontrol tensi & pola makan", atau "Perbaiki jam tidur".' },
          takaran_dan_langkah: { type: 'string', description: 'Takaran spesifik: durasi/jarak/repetisi (olahraga), target pengurangan batang/hari (rokok), porsi/aturan makan (BB/gula/tensi), atau jam tidur target.' },
          teknik_dan_panduan: { type: 'string', description: 'Panduan praktis: pemanasan/postur/intensitas (olahraga), trik atasi craving 5 menit (rokok), cara ukur tensi/gula yang benar, substitusi makan, atau rutinitas sebelum tidur.' },
          plan_b: { type: 'string', description: 'Alternatif konkret saat hujan, capek, stres berat, lapar tengah malam, atau diajak nongkrong merokok.' },
        },
      },
      kebiasaan_pendukung: {
        type: 'array',
        items: { type: 'string' },
        description: 'Kebiasaan pendukung konkret (misal minum air, pola tidur, porsi makan/minum manis).',
      },
      catatan_keamanan: {
        type: 'string',
        description: 'Hal yang harus dihindari atau tanda harus berhenti berdasarkan kondisi fisik/cedera user.',
      },
      target_utama: { type: 'array', items: { type: 'string' }, description: 'Daftar target terukur user.' },
      metrik_pantauan: { type: 'array', items: { type: 'string' }, description: 'Metrik yang akan dicatat harian/mingguan, misal ["olahraga", "kalori", "tensi", "berat_badan", "rokok", "air"].' },
      daftar_jadwal: {
        type: 'array',
        items: SCHEMA_JADWAL_ITEM,
        description: 'Daftar jadwal pengingat dan check-in harian/mingguan yang sudah disetujui user.',
      },
    },
    ['ringkasan_plan', 'daftar_jadwal'],
  ),
  fn(
    'buat_undangan_team_hore',
    'Buat kode undangan dan template pesan WhatsApp siap forward untuk mengundang kawan/saudara menjadi Team Hore.',
    {
      nama_supporter: { type: 'string', description: 'Nama calon Team Hore jika disebutkan user.' },
      hubungan: { type: 'string', description: 'Hubungan dengan user, misal "istri", "sahabat", "adik".' },
    },
  ),
];

const TOOLS_HARIAN = [
  fn(
    'catat_log_harian',
    'Catat laporan aktivitas, makanan/kalori, tensi, gula darah, berat badan, rokok, tidur, air, atau izin hari ini ke database.',
    {
      kategori: {
        type: 'string',
        enum: ['olahraga', 'makanan', 'tensi', 'gula_darah', 'berat_badan', 'rokok', 'tidur', 'air', 'checkin', 'izin', 'lainnya'],
        description: 'Kategori catatan harian.',
      },
      ringkasan: { type: 'string', description: 'Ringkasan singkat jelas, misal "Jalan pagi 25 menit" atau "Makan siang nasi + ayam bakar (~550 kkal)".' },
      data: {
        type: 'object',
        additionalProperties: true,
        description: 'Data angka/detail terstruktur jika ada, misal {"kalori": 550, "protein_g": 32} atau {"sistolik": 125, "diastolik": 80} atau {"durasi_menit": 25}.',
      },
      tanggal: { type: 'string', description: 'Opsional YYYY-MM-DD (WIB) jika user melaporkan untuk hari kemarin. Kosongkan untuk hari ini.' },
    },
    ['kategori', 'ringkasan'],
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
    'Perbarui ringkasan daily plan atau target utama user jika ada perubahan rencana.',
    {
      ringkasan_plan: { type: 'string', description: 'Ringkasan plan terbaru.' },
      target_utama: { type: 'array', items: { type: 'string' } },
      metrik_pantauan: { type: 'array', items: { type: 'string' } },
    },
    ['ringkasan_plan'],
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
  fn(
    'buat_undangan_team_hore',
    'Buat kode undangan dan template pesan WhatsApp siap forward untuk mengundang Team Hore baru.',
    {
      nama_supporter: { type: 'string', description: 'Nama calon Team Hore jika disebutkan.' },
      hubungan: { type: 'string', description: 'Hubungan dengan user, misal "pasangan", "teman".' },
    },
  ),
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
  const teksPraIsi = encodeURIComponent(`Halo, saya mau jadi Team Hore untuk ${namaMember || 'teman saya'} (${kodeUndangan})`);
  const linkWa = botPhone
    ? `https://wa.me/${botPhone}?text=${teksPraIsi}`
    : `(Simpan nomor bot ini lalu kirim pesan: Halo, saya Team Hore ${kodeUndangan})`;

  return [
    `Halo! Aku lagi mulai jaga pola hidup sehat bareng *${config.botName}*.`,
    `Boleh minta tolong jadi *Team Hore*-ku nggak? Gampang kok, nanti dari nomor ini bakal dikabarin singkat kalau aku lagi rajin atau mulai kendor biar kamu bisa japri nyemangatin aku.`,
    `Kalau berkenan, tinggal klik link ini terus langsung kirim ya:\n${linkWa}`,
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
  const fields = {};
  if (Object.keys(profilUpdate).length > 0) fields.profil = profilUpdate;
  const nama = String(args.nama || '').trim() || namaDariPanggilan(profilUpdate.panggilan);
  if (nama) fields.nama = nama;
  if (args.gaya_bahasa) fields.gaya_bahasa = args.gaya_bahasa;
  return fields;
}

function buatEksekutorTools(store) {
  async function simpanProfilHelper(args, ctx) {
    const fields = kumpulkanUpdateProfil(args);
    const updated = store.updateUser(ctx.jid, fields);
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
            'BELUM_SCREENING_FISIK: Kamu belum menggali kondisi fisik, riwayat cedera (kaki, lutut, pinggang, bahu), atau riwayat keluhan/penyakit user. Tanyakan dulu dengan santai supaya saran olahraganya benar-benar aman sebelum menyimpan rencana.',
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
      if (args.nama) fields.nama = args.nama;
      if (args.gaya_bahasa) fields.gaya_bahasa = args.gaya_bahasa;

      store.updateUser(ctx.jid, fields);
      const jadwals = store.gantiSemuaJadwalUser(ctx.jid, args.daftar_jadwal || []);
      return {
        ok: true,
        status: 'AKTIF',
        jumlah_jadwal: jadwals.length,
        jadwal: jadwals.map((j) => ({ id: j.id, jam_wib: j.jam_wib, hari_pola: j.hari_pola, nama_rutinitas: j.nama_rutinitas })),
      };
    },

    async catat_log_harian(args, ctx) {
      if (!String(args.ringkasan || '').trim()) {
        return { ok: false, error: 'RINGKASAN_KOSONG: isi `ringkasan` dengan laporan user yang jelas sebelum mencatat.' };
      }
      const log = store.catatLogHarian(ctx.jid, {
        tanggal: args.tanggal || tanggalHariIniISO(),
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
      const ringkasan = store.hitungRingkasanKonsistensi(ctx.jid, hari);
      const logs = store.getLogRentang(ctx.jid, hari).slice(0, 20);
      return {
        ok: true,
        ringkasan,
        logs: logs.map((l) => ({ tanggal: l.tanggal, kategori: l.kategori, ringkasan: l.ringkasan, data: l.data })),
      };
    },

    async tambah_jadwal(args, ctx) {
      try {
        const j = store.tambahJadwalUser(ctx.jid, args);
        return { ok: true, jadwal: j };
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
      const planBaru = {
        ...(user.plan || {}),
        ringkasan_plan: args.ringkasan_plan,
        ...(args.target_utama ? { target_utama: args.target_utama } : {}),
        ...(args.metrik_pantauan ? { metrik_pantauan: args.metrik_pantauan } : {}),
        diperbarui_pada: tanggalHariIniISO(),
      };
      store.updateUser(ctx.jid, { plan: planBaru });
      return { ok: true, plan: planBaru };
    },

    async ubah_gaya_bahasa(args, ctx) {
      store.updateUser(ctx.jid, { gaya_bahasa: args.gaya_bahasa });
      return { ok: true, gaya_bahasa: args.gaya_bahasa };
    },

    async buat_undangan_team_hore(args, ctx) {
      const user = store.pastikanUser(ctx.jid);
      const undangan = store.buatUndanganTeamHore(ctx.jid, {
        namaSupporter: args.nama_supporter || null,
        hubungan: args.hubungan || null,
        batasHariKendor: config.teamHore.batasHariKendor,
      });
      const templatePesan = buatTemplateUndanganTeamHore(user.nama, undangan.kode_undangan);
      // Simpan di konteks agar lapisan WA bisa mengirimnya sebagai pesan terpisah (mudah di-forward)
      if (!ctx.pesanTambahan) ctx.pesanTambahan = [];
      ctx.pesanTambahan.push(templatePesan);
      return {
        ok: true,
        kode_undangan: undangan.kode_undangan,
        catatan: 'Template pesan siap forward akan dikirim terpisah tepat setelah balasanmu. Beri tahu user untuk meneruskan pesan di bawah ini ke calon Team Hore-nya.',
      };
    },

    async nonaktifkan_team_hore(args, ctx) {
      const ok = store.nonaktifkanTeamHore(Number(args.team_hore_id), ctx.jid);
      return { ok, pesan: ok ? 'Team Hore dinonaktifkan.' : 'ID Team Hore tidak ditemukan.' };
    },
  };
}

const TOOLS_GRILL_ME = [TOOLS_ONBOARDING[0]];

module.exports = {
  TOOLS_GRILL_ME,
  TOOLS_ONBOARDING,
  TOOLS_HARIAN,
  buatEksekutorTools,
  buatTemplateUndanganTeamHore,
  kumpulkanUpdateProfil,
  tebakJenisKelaminDariPanggilan,
  namaDariPanggilan,
};
