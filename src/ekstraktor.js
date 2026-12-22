/**
 * Ekstraktor profil di belakang layar.
 *
 * Setelah balasan terkirim, model murah membaca giliran obrolan terakhir dan mengembalikan JSON
 * berisi info baru tentang user (profil, faktor kesehatan, peristiwa penting). Dengan begitu
 * model percakapan cukup fokus mengobrol (lebih cepat, tanpa bolak-balik tool), dan pengisian
 * profil tidak bergantung pada model yang "ingat" memanggil tool.
 */
const { terapkanUpdateProfil, FAKTOR_KESEHATAN_BAKU } = require('./tools');
const { profilTanpaFlag } = require('./prompts');
const { normalisasiZona } = require('./waktu');

const FIELD_TEKS = [
  'nama',
  'panggilan',
  'gaya_bahasa',
  'usia_dan_postur',
  'kesibukan',
  'pola_makan_minum_tidur',
  'kondisi_fisik_dan_cedera',
  'preferensi_aktivitas',
  'hambatan',
  'domisili',
  'pekerjaan_dan_lokasi_kerja',
  'status_keluarga',
  'kuliner_daerah',
  'kebiasaan_lain',
];
const FIELD_DAFTAR = ['goals', 'sarana', 'peristiwa'];

const PROMPT_EKSTRAKSI = [
  'Kamu adalah pencatat profil untuk pendamping hidup sehat di WhatsApp.',
  'Tugasmu HANYA membaca potongan obrolan terakhir, lalu mengeluarkan JSON berisi info BARU tentang user yang disebut atau dikonfirmasi user secara jelas. Jangan mengarang dan jangan menyimpulkan berlebihan.',
  '',
  'Field yang boleh dipakai (hilangkan field yang tidak ada info barunya):',
  '- "nama": nama user sendiri tanpa sapaan (bukan nama orang lain yang diceritakan).',
  '- "panggilan": sapaan + nama sesuai keinginan user, misal "Mas Mirza", "Bu Rina", "Kak Dina".',
  '- "jenis_kelamin": "L" atau "P", hanya kalau jelas (sapaan Mas/Pak/Mbak/Bu yang dipilih user, atau user menyebutnya).',
  '- "umur": angka bulat tahun.',
  '- "zona_waktu": "WIB", "WITA", atau "WIT", HANYA kalau user menyebutnya langsung (misal "di sini jam 7 WITA"). Dari domisili akan ditebak otomatis, jadi jangan menebak sendiri.',
  '- "gaya_bahasa": HANYA kalau user meminta gaya bicara atau bahasa tertentu.',
  '- Teks: "kesibukan", "pola_makan_minum_tidur", "kondisi_fisik_dan_cedera" (termasuk hamil/menyusui), "preferensi_aktivitas", "hambatan", "usia_dan_postur", "domisili", "pekerjaan_dan_lokasi_kerja", "status_keluarga", "kuliner_daerah", "kebiasaan_lain".',
  '- Daftar teks: "goals" (hal yang ingin dibenahi), "sarana" (alat/tempat olahraga yang dimiliki).',
  `- "faktor_kesehatan": objek {kunci: ringkasan singkat}. Pakai kunci baku ini bila cocok: ${Object.keys(FAKTOR_KESEHATAN_BAKU).join(', ')}. Isi spesifik, misal "kopi 3 gelas/hari" atau "ayah punya hipertensi".`,
  '- "peristiwa": maksimal 2 kejadian penting yang perlu diingat untuk pendampingan ke depan, misal "lutut kiri sakit habis futsal" atau "mulai kerja shift malam". JANGAN masukkan laporan rutin makan/olahraga.',
  '',
  'Aturan:',
  '- Untuk field teks yang SUDAH ADA di PROFIL SAAT INI: kalau ada info baru, tulis ringkasan gabungan (info lama + baru) dalam 1 kalimat padat. Kalau tidak ada info baru, jangan tulis field itu.',
  '- Pakai PESAN SEBELUMNYA DARI PENDAMPING untuk memahami jawaban singkat user (misal user menjawab "Mas aja" atas pertanyaan panggilan).',
  '- Kalau tidak ada info baru sama sekali, keluarkan {}.',
  '- Jawab HANYA dengan satu objek JSON, tanpa teks lain dan tanpa ```.',
].join('\n');

function parseJsonDariTeks(teks) {
  const s = String(teks || '');
  const awal = s.indexOf('{');
  const akhir = s.lastIndexOf('}');
  if (awal === -1 || akhir <= awal) return null;
  try {
    const obj = JSON.parse(s.slice(awal, akhir + 1));
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch {
    return null;
  }
}

/**
 * Saring hasil ekstraksi: hanya field yang dikenal, dengan tipe & panjang yang wajar.
 */
function sanitasiDaftarTeks(nilai) {
  const daftar = typeof nilai === 'string' ? [nilai] : nilai;
  if (!Array.isArray(daftar)) return [];
  return daftar
    .filter((x) => typeof x === 'string' && x.trim())
    .map((x) => x.trim().slice(0, 160))
    .slice(0, 6);
}

function sanitasiHasilEkstraksi(obj) {
  if (!obj) return {};
  const hasil = {};
  for (const k of FIELD_TEKS) {
    if (typeof obj[k] === 'string' && obj[k].trim()) hasil[k] = obj[k].trim().slice(0, 300);
  }
  for (const k of FIELD_DAFTAR) {
    const bersih = sanitasiDaftarTeks(obj[k]);
    if (bersih.length) hasil[k] = bersih;
  }
  const umur = Number(obj.umur);
  if (Number.isInteger(umur) && umur >= 5 && umur <= 110) hasil.umur = umur;
  const jk = String(obj.jenis_kelamin || '').trim().toUpperCase();
  if (jk === 'L' || jk === 'P') hasil.jenis_kelamin = jk;
  const zona = normalisasiZona(obj.zona_waktu);
  if (zona) hasil.zona_waktu = zona;
  if (obj.faktor_kesehatan && typeof obj.faktor_kesehatan === 'object' && !Array.isArray(obj.faktor_kesehatan)) {
    hasil.faktor_kesehatan = obj.faktor_kesehatan;
  }
  return hasil;
}

function buatEkstraktorProfil({ llm, store }) {
  /**
   * Ekstrak info baru dari 1 giliran obrolan lalu simpan ke profil. Mengembalikan data yang disimpan.
   */
  async function jalankan({ jid, teksUser, balasan, pesanSebelumnya = '' }) {
    const user = store.getUser(jid);
    if (!user || !String(teksUser || '').trim()) return {};

    const profil = profilTanpaFlag(user.profil);
    const isiUser = [
      `NAMA USER: ${user.nama || '(belum tahu)'}`,
      `PROFIL SAAT INI: ${JSON.stringify(profil)}`,
      pesanSebelumnya ? `PESAN SEBELUMNYA DARI PENDAMPING: ${JSON.stringify(String(pesanSebelumnya).slice(0, 600))}` : '',
      `PESAN USER: ${JSON.stringify(String(teksUser).slice(0, 2000))}`,
      `BALASAN PENDAMPING: ${JSON.stringify(String(balasan || '').slice(0, 800))}`,
    ]
      .filter(Boolean)
      .join('\n');

    const res = await llm.panggilChat({
      tier: 'cheap',
      temperature: 0.1,
      maxTokens: 700,
      messages: [
        { role: 'system', content: PROMPT_EKSTRAKSI },
        { role: 'user', content: isiUser },
      ],
    });
    const data = sanitasiHasilEkstraksi(parseJsonDariTeks(res.choices?.[0]?.message?.content));
    if (Object.keys(data).length === 0) return {};
    // User bisa saja menghapus datanya selama ekstraksi berjalan: jangan buat ulang datanya
    if (!store.getUser(jid)) return {};
    terapkanUpdateProfil(store, jid, data);
    return data;
  }

  return { jalankan };
}

module.exports = { buatEkstraktorProfil, parseJsonDariTeks, sanitasiHasilEkstraksi };
