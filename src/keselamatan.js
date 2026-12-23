/**
 * Deteksi tanda bahaya (red flag) kesehatan secara deterministik dari pesan user,
 * agar respons keselamatan tidak bergantung pada AI "ingat" aturan di prompt panjang.
 * Nomor darurat Indonesia: 119 (gawat darurat medis / PSC), 112 (panggilan darurat umum).
 */

const DAFTAR_TANDA_BAHAYA = [
  {
    kode: 'NYERI_DADA',
    label: 'nyeri atau rasa tertekan di dada',
    pola: /nyeri (?:di )?dada|sakit (?:di )?dada|dada(?:ku|nya)?(?: (?:sebelah |bagian )?(?:kiri|kanan|tengah)(?:ku|nya)?)?(?: (?:aku|saya|gue|gw))? (?:(?:terasa|kerasa|rasanya|agak|tiba-tiba|lagi) )*(?:sakit|nyeri|sesak|tertekan|berat|ditekan)/i,
  },
  {
    kode: 'STROKE',
    label: 'gejala mirip stroke (wajah mencong, bicara pelo, lemah separuh badan)',
    pola: /(?:wajah|muka|bibir|mulut)(?:nya|ku)?(?: \S+){0,2} (?:mencong|miring|perot|merot)|(?:bicara|ngomong)(?:nya)? (?:jadi )?pelo|lemah (?:sebelah|separuh)|separuh badan|(?:tangan|kaki) (?:sebelah|kiri|kanan) (?:tiba-tiba )?(?:lemas|lumpuh|mati rasa|kebas)/i,
  },
  {
    kode: 'SESAK_BERAT',
    label: 'sesak napas berat',
    pola: /sesak (?:napas|nafas) (?:berat|parah|banget|hebat)|(?:susah|sulit|nggak bisa|gak bisa|tidak bisa) (?:ber)?(?:napas|nafas)/i,
  },
  {
    kode: 'PINGSAN_KEJANG',
    label: 'pingsan, hilang kesadaran, atau kejang',
    pola: /pingsan|hilang kesadaran|tidak sadarkan diri|kejang/i,
  },
  {
    kode: 'PERDARAHAN',
    label: 'muntah/batuk darah atau BAB berdarah/hitam',
    pola: /muntah darah|batuk darah|(?:bab|berak|pup|feses|tinja)(?:nya)? (?:ber)?(?:darah|hitam)/i,
  },
  {
    kode: 'MENYAKITI_DIRI',
    label: 'pikiran menyakiti diri atau mengakhiri hidup',
    // "mau mati" tanpa subjek sering berarti HP/lampu ("hp aku mau mati"), jadi wajib ada subjek orang atau kata "pengen/ingin"
    pola: /bunuh diri|(?:pengen|ingin) mati|(?:^|[.,!?;]\s*)(?:aku|saya|gue|gw) (?:udah |sudah )?mau mati|(?:meng)?akhiri hidup|(?:nyakitin|menyakiti|melukai|nyilet) diri|self[- ]?harm|(?:nggak|gak|tidak) (?:pengen|ingin|mau) hidup lagi|hidup(?:ku)? (?:nggak|gak|tidak) ada gunanya/i,
  },
];

const POLA_KONTEKS_TENSI = /tensi|tekanan darah|\btd\b|mmhg|sistolik|diastolik/i;
const POLA_KONTEKS_GULA = /(?:gula darah|kadar gula|cek gula|gula(?:ku| aku| saya)|\bgds\b|\bgdp\b|\bgd2pp\b)\D{0,15}(\d{2,3})/i;

function cekTensi(teks) {
  if (!POLA_KONTEKS_TENSI.test(teks)) return null;
  let sistolik = null;
  let diastolik = null;
  const rasio = /\b(\d{2,3}) ?\/ ?(\d{2,3})\b/.exec(teks);
  if (rasio) {
    sistolik = Number(rasio[1]);
    diastolik = Number(rasio[2]);
  }
  const s = /sistolik\D{0,12}(\d{2,3})/i.exec(teks);
  const d = /diastolik\D{0,12}(\d{2,3})/i.exec(teks);
  if (s) sistolik = Number(s[1]);
  if (d) diastolik = Number(d[1]);
  if ((sistolik && sistolik >= 180) || (diastolik && diastolik >= 120)) {
    return { kode: 'TENSI_KRISIS', label: `tensi sangat tinggi (${sistolik || '?'}/${diastolik || '?'})` };
  }
  return null;
}

function cekGula(teks) {
  const m = POLA_KONTEKS_GULA.exec(teks);
  if (!m) return null;
  const nilai = Number(m[1]);
  if (nilai < 70) return { kode: 'GULA_RENDAH', label: `gula darah rendah (${nilai} mg/dL)` };
  if (nilai >= 300) return { kode: 'GULA_SANGAT_TINGGI', label: `gula darah sangat tinggi (${nilai} mg/dL)` };
  return null;
}

/**
 * Kembalikan daftar tanda bahaya yang terdeteksi: [{ kode, label }].
 */
function deteksiTandaBahaya(teks) {
  const s = String(teks || '');
  if (!s.trim()) return [];
  const hasil = DAFTAR_TANDA_BAHAYA.filter((t) => t.pola.test(s)).map(({ kode, label }) => ({ kode, label }));
  const tensi = cekTensi(s);
  if (tensi) hasil.push(tensi);
  const gula = cekGula(s);
  if (gula) hasil.push(gula);
  return hasil;
}

/**
 * Instruksi tambahan untuk AI saat tanda bahaya terdeteksi. Ditaruh di akhir system prompt agar diprioritaskan.
 */
function blokTandaBahaya(daftar) {
  if (!daftar || daftar.length === 0) return '';
  const adaMenyakitiDiri = daftar.some((t) => t.kode === 'MENYAKITI_DIRI');
  return [
    'PRIORITAS KESELAMATAN (pesan terbaru user mengandung kemungkinan tanda bahaya: ' + daftar.map((t) => t.label).join('; ') + '):',
    '- Kesampingkan dulu topik lain (rencana, jadwal, Team Hore). Tanggapi dengan tenang, peduli, dan langsung ke inti.',
    '- Pastikan dulu apakah ini terjadi SEKARANG atau cerita lama. Kalau cerita lama dan sekarang sudah aman, cukup tanggapi dengan peduli dan sarankan kontrol ke dokter.',
    '- Kalau sedang terjadi atau angkanya baru diukur: sarankan segera ke IGD terdekat atau hubungi *119* (gawat darurat medis), minta ditemani orang terdekat, dan jangan menyetir sendiri.',
    '- Untuk gula darah rendah yang user masih sadar: sarankan segera makan/minum yang manis (misal teh manis atau permen), cek ulang 15 menit lagi, dan ke fasilitas kesehatan kalau tidak membaik.',
    adaMenyakitiDiri
      ? '- Untuk pikiran menyakiti diri: dengarkan tanpa menghakimi, bilang dia tidak sendirian dan perasaannya valid, tanyakan apakah dia aman saat ini, dorong untuk menghubungi orang terdekat sekarang juga atau tenaga profesional (layanan darurat *119*, IGD atau puskesmas terdekat). Jangan memberi tips olahraga/diet di balasan ini.'
      : '',
    '- Jangan bercanda, jangan mencatatnya sebagai pencapaian, dan jangan memastikan diagnosis.',
  ]
    .filter(Boolean)
    .join('\n');
}

module.exports = { deteksiTandaBahaya, blokTandaBahaya };
