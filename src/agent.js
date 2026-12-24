const fs = require('fs');
const config = require('./config');
const { buatPromptGrillMe, buatPromptRefleksi, buatPromptOnboarding, buatPromptHarian, buatPromptTeamHore, buatPromptAdmin, buatBlokAdmin } = require('./prompts');
const {
  TOOLS_GRILL_ME,
  TOOLS_ONBOARDING,
  TOOLS_HARIAN,
  TOOLS_TEAM_HORE,
  buatEksekutorTools,
  mulaiProgramSendiri,
  TOOLS_ADMIN,
  TOOLS_KHUSUS_ADMIN,
  hentikanTeamHore,
} = require('./tools');
const { buatAjakanSimpanNomor } = require('./komunitas');
const { adalahAdmin } = require('./admin');
const { bacaDetailPromo } = require('./promo');
const { deteksiTandaBahaya, blokTandaBahaya } = require('./keselamatan');
const { tanggalHariIniISO, selisihHariISO, zonaUser } = require('./waktu');
const { POLA_BARIS_DAFTAR, pendekkanParagraf, terjemahkanPilihan } = require('./format');

const MAX_TOOL_ITERATIONS = 6;
// Teks yang ditulis AI bersamaan dengan panggilan tool tidak ikut terkirim; tanpa catatan ini AI mengira sudah
// menyapa/mengapresiasi, lalu balasan finalnya mulai dari tengah
const infoTeksBelumTerkirim = (teks) =>
  `Tulisanmu ini BELUM terkirim ke user: "${teks.slice(0, 600)}". Tulis balasan utuh dari awal: buka dengan inti tulisan itu (apresiasi atau tanggapan hangatnya), baru lanjutkan. Jangan bilang ada yang belum terkirim.`;
const TOOL_PENCATAT = new Set([
  'catat_log_harian',
  'ubah_log',
  'hapus_log',
  'simpan_plan_user',
  'tambah_jadwal',
  'hapus_jadwal',
  'perbarui_plan',
  'ubah_gaya_bahasa',
  'atur_pesan_otomatis',
  'jeda_pendampingan',
  'lanjutkan_pendampingan',
]);
// Klaim "baru saja mencatat" (bukan sekadar membaca data lama seperti "minggu ini kamu tercatat 4x olahraga")
const POLA_KLAIM_TERCATAT = /\b(?:sudah|udah|dah|telah|berhasil|beres)\s+(?:(?:aku|saya|ku|ke)\s*)?(?:di|ter|ku)?(?:catat|catet|simpan|rekam|kunci|aktifkan)(?:kan|in)?\b|(?<!(?:nanti|akan|mau|bisa|boleh)\s)\b(?:aku|saya)\s+(?:catat|catet|simpan)(?:kan|in)?\b|\bku(?:catat|catet|simpan)\b/i;
// Tool baca data: kalau dipanggil, kata "tercatat" di balasan merujuk data lama
const TOOL_BACA_DATA = new Set(['lihat_progres']);
// Permintaan eksplisit user untuk langsung menyusun rencana (bukan sekadar kata "setuju"/"kunci" biasa)
const POLA_MINTA_RENCANA = /\b(?:buat(?:kan|in)?|bikin(?:kan|in)?|susun(?:kan|in)?|kasih)\s+(?:aku\s+|saya\s+)?(?:plan|rencana|program|jadwal)(?:nya)?\b|\blangsung\s+(?:aja\s+|saja\s+)?(?:ke\s+)?(?:plan|rencana|program|jadwal|bikin|buat|susun)\b|\bkunci\s+(?:aja\s+|saja\s+)?(?:plan|rencana|jadwal|program)(?:nya)?\b|\bgas\s+(?:jam|mulai)\b/i;
// Team Hore yang mengetik "mulai" sebagai pesan utuh langsung dipindah ke program sendiri tanpa AI; kalimat bebas dipahami AI lewat tool
const POLA_PERINTAH_MULAI = /^(?:mulai|daftar|ikut(?:an)?(?: program)?|mau ikut(?: program)?)[.!]*$/i;

function normalisasiPerintah(teks) {
  return String(teks || '').trim().replace(/\s+/g, ' ');
}
// Hapus data permanen: ditangani deterministik (tanpa AI) dan wajib dikonfirmasi
const BATAS_KONFIRMASI_HAPUS_MS = 10 * 60 * 1000;
const POLA_OBJEK_HAPUS = /^(?:data|akun)(?:ku|nya)?$/;
const KATA_PENGISI_HAPUS = new Set([
  'tolong', 'mohon', 'minta', 'aku', 'saya', 'gue', 'gw', 'mau', 'ingin', 'pengen', 'pingin', 'dong', 'ya', 'aja', 'saja',
  'sekarang', 'semua', 'seluruh', 'pribadi', 'di', 'sini', 'kamu', 'permanen', 'min', 'kak', 'please', 'sih',
]);
const POLA_KONFIRMASI_HAPUS = /^(?:ya|iya|yes|y) hapus(?: (?:aja|saja|semua|sekarang))?$/;
const POLA_BATAL_HAPUS = /^(?:batal|batalin|ga|gak|nggak|enggak|engga|tidak|nope|no|ga jadi|gak jadi|nggak jadi|enggak jadi|tidak jadi|jangan)(?: (?:deh|dulu|aja|ya|jadi))*$/;

function kataPerintah(teks) {
  return String(teks || '')
    .toLowerCase()
    .replaceAll(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * True kalau pesan utuhnya berupa permintaan hapus semua data (misal "tolong hapus semua data saya").
 * "hapus data tensi kemarin" TIDAK dianggap (itu koreksi log, ditangani AI).
 */
function mintaHapusData(teks) {
  const kata = kataPerintah(teks);
  if (kata.length === 0 || kata.length > 10) return false;
  const iHapus = kata.findIndex((k) => /^hapus(?:kan|in)?$/.test(k));
  if (iHapus < 0) return false;
  const sisa = kata.filter((_, i) => i !== iHapus);
  return sisa.some((k) => POLA_OBJEK_HAPUS.test(k)) && sisa.every((k) => POLA_OBJEK_HAPUS.test(k) || KATA_PENGISI_HAPUS.has(k));
}

const BALASAN_KONFIRMASI_HAPUS = [
  'Bisa. Yang bakal hilang permanen: profil, rencana, pengingat, catatan harian, riwayat obrolan, dan Team Hore ⚠️',
  'Kalau yakin, balas *YA HAPUS* dalam 10 menit ini.\n\nCuma mau rehat dari pengingat? Bilang aja *jeda dulu*, datamu tetap aman 😊',
];
const BALASAN_DATA_TERHAPUS = 'Beres, semua datamu sudah aku hapus. Makasih udah ngobrol bareng aku 🙏\n\nMau mulai lagi kapan pun, sapa aja ya.';

const POLA_KLAIM_PLAN_TERSIMPAN = /\b(?:rencana(?:nya)?|plan(?:nya)?|jadwal(?:nya)?|program(?:nya)?)\b.{0,40}\b(?:sudah|udah|telah|resmi)\b.{0,25}\b(?:simpan|catat|catet|kunci|aktif|jadwalkan)\b|\b(?:sudah|udah|telah)\s+(?:aku|saya)\s+(?:simpan|catat|catet|kunci|aktifkan)\b/i;
// Janji akan mengingatkan ("nanti aku ingetin pas jamnya") = klaim pengingat aktif, padahal bisa saja belum tersimpan
const POLA_JANJI_INGATKAN =
  /\b(?:nanti|ntar|besok|siap)\s+(?:aku|saya|ku)\s*(?:yang\s+)?(?:ingetin|ingatin|ingatkan|ingetkan|kabarin|colek)\b|\b(?:aku|saya)\s+(?:bakal|akan)\s+(?:ingetin|ingatin|ingatkan|ingetkan)\b/i;
// Menarasikan aksi tanpa memanggil tool: "aku siapin pengingatnya ya", "tunggu sebentar, aku simpan dulu jadwalnya"
const POLA_NIAT_SIMPAN =
  /\b(?:aku|saya|ku)\s+(?:(?:mau|akan|bakal|coba|langsung)\s+)?(?:siapin|siapkan|set|setting|pasang|pasangin|atur|aturin|simpan|simpen|catat|catet|kunci|aktifin|aktifkan|buatin|bikinin|jadwalin|jadwalkan)(?:in|kan)?\b(?:\s+\S+){0,3}?\s+(?:pengingat|jadwal|rencana|plan|reminder)|\btunggu\s+(?:sebentar|bentar)\b.{0,40}\b(?:simpan|simpen|catat|catet|set|siapin|pasang)/i;
/**
 * True kalau ada kalimat pernyataan (bukan pertanyaan) yang cocok dengan salah satu pola klaim.
 * "Mau aku pasangin pengingat jam berapa?" adalah tawaran, bukan klaim.
 */
function adaKlaim(isi, daftarPola) {
  return String(isi || '')
    .split(/(?<=[.!?\n])/)
    .map((k) => k.trim())
    .filter((k) => k && !k.endsWith('?'))
    .some((k) => daftarPola.some((p) => p.test(k)));
}

const adaPertanyaan = (isi) => /\?/.test(String(isi || ''));

const POLA_MINTA_INGATKAN = /\b(?:ingetin|ingatin|ingatkan|ingetkan|reminder|pengingat|alarm)\b/i;
const TOOL_JADWAL = new Set(['tambah_jadwal', 'hapus_jadwal', 'simpan_plan_user']);
// User membahas jeda/lanjut pendampingan ("jeda dulu ya", "maksudku jedanya mulai minggu depan", "udah balik, lanjut")
const POLA_MINTA_JEDA =
  /\b(?:jeda(?:nya|in)?|pause|cuti|libur(?:an)?|mudik|rehat|stop|berhenti|lanjut(?:in|kan)?|(?:aktif(?:in|kan)?|nyala(?:in|kan)?|mulai|jalan)\s+lagi)\b/i;
// Balasan yang menyatakan status jeda/pengingat berubah ("aku koreksi ya, jedanya baru mulai Senin depan", "pengingatnya tetap jalan")
const POLA_KLAIM_JEDA =
  /\b(?:pengingat|reminder|ingetan|jeda|pendampingan)(?:nya)?\b.{0,60}?\b(?:berhenti|stop|libur|dijeda|jeda|off|tetap\s+jalan|tetep\s+jalan|jalan\s+lagi|aktif\s+lagi|nyala\s+lagi|lanjut|mulai|sampai|baru|batal)\b|\b(?:udah|sudah|aku|saya)\s+(?:aku\s+)?(?:jeda|jedain|betulin|benerin|koreksi|ubah|ubahin|ganti|gantiin|atur|aturin|stop|stopin|hentikan|lanjutkan|lanjutin|aktifin|aktifkan|nyalain)\b/i;
const TOOL_JEDA = new Set(['jeda_pendampingan', 'lanjutkan_pendampingan']);
// User mengoreksi data ("eh salah, 20 menit deh bukan 15", "maksudku jam 7", "ralat")
const POLA_MINTA_KOREKSI = /\b(?:salah|bukan|maksud(?:ku|nya)?|ralat|koreksi|keliru|harusnya|seharusnya|ganti(?:in)?|ubah(?:in)?|benerin|betulin|revisi)\b/i;
// Balasan yang menyatakan data sudah dibetulkan ("oke, aku benerin jadi 20 menit ya", "udah aku ubah")
const POLA_KLAIM_KOREKSI =
  /\b(?:udah|sudah|aku|saya)\s+(?:aku\s+|ku)?(?:benerin|betulin|perbaiki|perbaikin|koreksi|ubah|ubahin|ganti|gantiin|revisi|ralat|update|edit)\b|\b(?:udah|sudah|berhasil)\s+(?:di|ke)?(?:benerin|betulin|perbaiki|koreksi|ubah|ganti|revisi|update|edit)\b/i;
// Pilihan dari evaluasi mingguan: rencananya harus benar-benar diubah, bukan cuma dijanjikan
const POLA_PILIH_UBAH_RENCANA = /^\d\. (?:ringanin|naikin)\b/i;
// Admin diberi tahu promonya sudah diurus ("udah aku pasang ya") padahal tool-nya belum dipanggil
const TOOL_PROMO = ['atur_promo', 'matikan_promo'];
const POLA_KLAIM_PROMO =
  /\b(?:(?:udah|sudah)\s+(?:aku\s*|ku|di)?|aku\s+)(?:pasang|ganti|ubah|update|perpanjang|matikan|matiin|stop|hentikan|hapus|aktifkan|aktifin|nyalain)(?:in|kan)?\b|\bpromo(?:nya)?\b.{0,30}\b(?:udah|sudah|resmi)\b.{0,10}\b(?:terpasang|aktif|mati|berhenti|dimatikan)\b/i;
const POLA_BERHENTI_HORE = /^\s*berhenti\s+(?:jadi\s+)?team\s+hore\s*[.!]*\s*$/i;
const POLA_STOP_RINGKAS =
  /^(?:stop|berhenti|unsubscribe|udahan|jangan (?:kirim|chat|hubungi|kabarin|wa)(?: (?:aku|saya|pesan))?(?: lagi)?)(?: (?:aja|dong|ya|deh|dulu|lagi|kak|min))*[.!]*$/i;
// Team Hore minta berhenti dikabari dengan kalimat bebas (pengaman kalau AI lupa memanggil tool)
const POLA_MINTA_BERHENTI = /\b(?:stop|berhenti|unsubscribe|jangan\s+(?:kirim|chat|hubungi|kabarin|wa)|(?:ga|gak|nggak|enggak|tidak)\s+(?:usah|perlu|mau)\s+(?:di)?(?:kirim|chat|hubungi|kabarin|kabari))/i;
const POLA_STOP_PROMO = /^(?:stop|berhenti|matikan|jangan kirim)(?: (?:kirim|info))* promo(?:nya)?(?: (?:aja|dong|ya|deh|dulu|lagi|kak|min))*[.!]*$/i;
// "Undangannya ada di bawah" hanya benar kalau tool-nya dipanggil; kalimat tanya/tawaran tidak ikut (lihat adaKlaim)
const POLA_KLAIM_UNDANGAN = /\bundangan(?:nya)?\b.{0,40}\b(?:di\s*bawah|(?:udah|sudah)\s+(?:aku|saya|siap|ku)|aku\s+(?:kirim|siapin|buatin)|terusin|teruskan)|\b(?:terusin|teruskan)\b.{0,30}\b(?:undangan|pesan|di\s*bawah)/i;
const POLA_KODE_HORE = /\b(HORE-[A-Z0-9]+-[A-Z0-9]+)\b/i;
const POLA_SAPAAN_RINGKAS = /^(?:p+|ping|tes+t?|halo+|hai+|hi+|hello+|helo+|mulai|start|permisi|ass?alamu'?alaikum|selamat\s+(?:pagi|siang|sore|malam)|pagi|siang|sore|malam|oi+|woi+|uy+)(?:\s+(?:mas|mbak|kak|min|admin|bot|bang|pak|bu))?[.!?\s]*$/i;

// Kenalan sengaja singkat: program ditawarkan di pesan user ke-4 (sapaan, nama, lalu 2 cerita), sisanya digali sambil jalan.
// Dihitung dari jumlah balasan, bukan menit, supaya orang yang membalas berjam-jam kemudian tidak langsung ditodong.
const GILIRAN_SEBELUM_TAWARAN = 2;
const GILIRAN_MAKS_KENALAN = 4;

/**
 * Tentukan tahap onboarding saat ini:
 * - 'GRILL_ME': kenalan singkat (panggilan, yang mau dibenahi, gambaran keseharian)
 * - 'REFLEKSI': satu insight, lalu tawarkan program
 * - 'SUSUN_RENCANA': pastikan keamanannya, usulkan rencana dalam poin singkat, sepakati jam, lalu simpan
 */
function tentukanTahapOnboarding(user, history, teksBaru) {
  const p = user.profil || {};
  // Tahap SUSUN_RENCANA bersifat lengket: sekali masuk, tidak mundur lagi ke kenalan
  if (p._sudah_refleksi || p._tahap === 'SUSUN_RENCANA') return 'SUSUN_RENCANA';
  if (POLA_MINTA_RENCANA.test(String(teksBaru || ''))) return 'SUSUN_RENCANA';

  // Balasan sebelum pesan ini, tanpa sapaan pembuka dan pesan 1 huruf ("p")
  const giliranUser = history.filter((h) => h.role === 'user');
  const giliranSubstantif = giliranUser.filter((h, idx) => idx >= 1 && String(h.content || '').trim().length > 1).length;
  const adaBahan = Boolean(p.goals?.length || p.kesibukan || p.pola_makan_minum_tidur || p.kondisi_fisik_dan_cedera);
  const intiLengkap = Boolean(p.kesibukan && p.pola_makan_minum_tidur && p.kondisi_fisik_dan_cedera);
  if (intiLengkap || (adaBahan && giliranSubstantif >= GILIRAN_SEBELUM_TAWARAN) || giliranSubstantif >= GILIRAN_MAKS_KENALAN) return 'REFLEKSI';
  return 'GRILL_ME';
}

// Sama dengan aturan di prompt: maksimal 2 bubble per balasan (kartu, undangan, dan video note ikut dihitung)
const MAKS_BUBBLE = 2;

/**
 * Pecah balasan panjang berparagraf menjadi beberapa bubble chat WA terpisah,
 * sambil tetap menjaga blok daftar poin tetap menyatu di satu bubble
 * dan membatasi jumlah bubble agar chat tidak banjir.
 */
function pecahBubble(teks, maksBubble = MAKS_BUBBLE) {
  const bersih = pendekkanParagraf(rapikanJawaban(teks));
  if (!bersih) return [];
  const bagian = bersih
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (bagian.length <= 1) return bagian;

  // Gabungkan daftar poin dengan judul berakhiran ":", dengan pertanyaannya, atau dengan poin sebelumnya
  const hasil = [];
  for (const b of bagian) {
    const prev = hasil[hasil.length - 1];
    const isDaftar = POLA_BARIS_DAFTAR.test(b);
    const barisTerakhirPrev = prev ? prev.split('\n').pop() : '';
    if (prev && isDaftar && (/[:?]\W*$/.test(prev) || POLA_BARIS_DAFTAR.test(barisTerakhirPrev))) {
      hasil[hasil.length - 1] = `${prev}\n${b}`;
    } else {
      hasil.push(b);
    }
  }

  return hasil.length > maksBubble ? gabungMerata(hasil, maksBubble) : hasil;
}

/**
 * Gabung paragraf berlebih jadi tepat `maks` bubble dengan ukuran merata (sisa ditaruh di bubble belakang),
 * supaya tidak ada satu bubble terakhir yang menampung semua sisa paragraf.
 */
function gabungMerata(bagian, maks) {
  const dasar = Math.floor(bagian.length / maks);
  const sisa = bagian.length % maks;
  const hasil = [];
  let i = 0;
  for (let b = 0; b < maks; b++) {
    const ukuran = dasar + (b >= maks - sisa ? 1 : 0);
    hasil.push(bagian.slice(i, i + ukuran).join('\n\n'));
    i += ukuran;
  }
  return hasil;
}

const POLA_NAMA_BUKAN_ORANG = /\b(?:toko|shop|store|official|olshop|cv|pt|admin|cs|grosir|jual|laundry|catering|bengkel)\b/i;
const POLA_SAPAAN_DEPAN = /^(?:mas|mbak|mba|pak|bapak|bu|ibu|kak|kakak|bang|abang|om|tante|teh|aa|kang|dek|adik|ayah|bunda|mama|papa|umi|abi)\s+/i;

/**
 * Bersihkan pushName WA ("~Mirza 🔥", "Mas Budi", "Toko Berkah") jadi calon nama panggilan, atau null.
 */
function bersihkanNamaWa(pushName) {
  const s = String(pushName || '')
    .normalize('NFKC')
    .replace(/[^\p{L}\s'.-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || POLA_NAMA_BUKAN_ORANG.test(s)) return null;
  const tanpaSapaan = s.replace(POLA_SAPAAN_DEPAN, '');
  const kata = tanpaSapaan.split(' ')[0].replace(/^[.'-]+|[.'-]+$/g, '');
  if (kata.length < 2 || kata.length > 15) return null;
  return kata.charAt(0).toUpperCase() + kata.slice(1).toLowerCase();
}

/**
 * Sambutan pertama dari persona: kenalan, manfaat, privasi, lalu tanya panggilan (nama + Mas/Mbak/Pak/Bu).
 * Nama persona hanya disebut di sini.
 */
function buatSambutanPertama(user) {
  const namaWa = user.profil?.nama_wa;
  const tanyaPanggilan = namaWa ? `Aku panggil kamu siapa nih? 😄 Mas ${namaWa}, Mbak ${namaWa}, Pak, Bu, atau yang lain?` : 'Aku panggil kamu siapa nih? 😄 Sekalian mau dipanggil Mas, Mbak, Kak, Pak, atau Bu ya.';
  return [
    `Halo! Aku *${config.personaName}*, asisten AI dari *${config.botName}* 👋😊\n\nAku temenin kamu hidup sehat pelan-pelan: bikin rencana ringan, ngingetin, dan nyemangatin 💪`,
    `Ceritamu cuma dipakai buat pendampingan ini. Mau dihapus? Ketik *hapus data* kapan aja 🔒\n\n${tanyaPanggilan}`,
  ];
}

/**
 * Sambutan saat seseorang bergabung lewat link undangan Team Hore.
 */
function susunSambutanTeamHore({ namaMember, namaDikenal, status, sudahAktif }) {
  if (sudahAktif) return [`Kamu udah jadi *Team Hore*-nya *${namaMember}* kok, makasih ya! 🙌 Nanti aku kabarin perkembangannya.`];
  if (status !== 'SUPPORTER') {
    return [
      `Mantap${namaDikenal ? `, ${namaDikenal}` : ''}! Sekarang kamu resmi jadi *Team Hore*-nya *${namaMember}* 🎉`,
      `Tiap minggu aku kabarin singkat. Kalau dia mulai kendor, kirim satu chat semangat ya 📣\n\nMau berhenti? Balas *berhenti team hore*.`,
    ];
  }
  if (namaDikenal) return [`Makasih, ${namaDikenal}! Sekarang kamu juga *Team Hore*-nya *${namaMember}* 🎉`, `Kalau sama *${namaMember}*, kamu siapanya nih? 😊`];
  return [
    `Halo! Aku *${config.personaName}*, asisten AI dari *${config.botName}* 👋😊\n\nMakasih udah mau jadi *Team Hore*-nya *${namaMember}*! Semangat dari orang terdekat itu paling ngena 💪`,
    `Kenalan dulu yuk! Aku panggil kamu siapa, dan kamu siapanya *${namaMember}*?`,
  ];
}

const SAMBUTAN_MULAI_PROGRAM = (nama) => [
  `Asik${nama ? `, ${nama}` : ''}! Kamu nggak bakal jalan sendirian 🙌🎉`,
  nama
    ? 'Ngobrol santai dulu ya. Apa yang paling pengen kamu benahi? Misal berat badan, tidur, atau gampang capek 😊'
    : 'Ngobrol santai dulu ya. Aku panggil kamu siapa nih? Mas, Mbak, Kak, Pak, atau Bu, plus namanya 😊',
];

/**
 * Gabungkan pesan keluar jadi teks riwayat (kartu kontak dan video dilewati karena bukan teks).
 */
function teksRiwayat(daftarPesan) {
  return daftarPesan.filter((p) => typeof p === 'string').join('\n\n');
}

/**
 * Instruksi tambahan saat user kembali setelah lama tidak ngobrol (sambut tanpa menghakimi).
 */
function blokKembaliSetelahLama(user, tahap, hariIni = tanggalHariIniISO()) {
  const terakhir = String(user?.terakhir_interaksi || '').slice(0, 10);
  if (!terakhir || tahap === 'SUPPORTER' || tahap === 'ADMIN') return null;
  const lama = selisihHariISO(terakhir, hariIni);
  if (tahap === 'HARIAN' && lama >= 2) {
    return (
      `USER BARU KEMBALI: user terakhir ngobrol ${lama} hari lalu. Sambut hangat seperti teman yang senang dia muncul lagi, ` +
      'tanpa menyindir atau menanyakan kenapa lama menghilang. Tanggapi pesannya dulu, lalu ajak mulai lagi dari langkah paling ringan di rencananya, bukan langsung mengejar target.'
    );
  }
  if (tahap !== 'HARIAN' && lama >= 1) {
    return (
      `USER BARU KEMBALI: obrolan kenalan kalian terhenti ${lama} hari lalu. Sapa hangat, ingatkan singkat sampai mana obrolan terakhir, ` +
      'lalu lanjutkan dari situ tanpa mengulang pertanyaan yang sudah terjawab.'
    );
  }
  return null;
}

function rapikanJawaban(teks) {
  return String(teks || '')
    .trim()
    .replace(/\*\*/g, '*')
    // Judul markdown (#) tidak dirender WhatsApp
    .replace(/^#{1,6}\s+/gm, '')
    // Anti-halusinasi URL: link markdown jadi teks biasa, URL karangan dibuang
    .replace(/\[([^\]\n]{1,200})\]\((?:https?:\/\/|www\.)[^)\s]*\)/g, '$1')
    .replace(/\(?(?:https?:\/\/|www\.)[^\s)]+\)?/g, '')
    .replace(/ {2,}/g, ' ')
    .replace(/ ([.,!?])/g, '$1')
    // Strip di awal baris dipakai sebagai poin -> jadikan "- "
    .replace(/^[ \t]*[—–][ \t]+/gm, '- ')
    // Rentang angka/kata tanpa spasi (90–120, Senin–Jumat) tetap rentang, bukan koma
    .replace(/(\d)\s*[—–]\s*(\d)/g, '$1-$2')
    .replace(/(\d)\s*--\s*(\d)/g, '$1-$2')
    .replace(/(\S)[—–](\S)/g, '$1-$2')
    // Sisanya (tanda pisah sebagai jeda kalimat) -> koma
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s*--\s*/g, ', ');
}

// Saat ekstraktor profil aktif, tool profil tidak ditawarkan ke AI percakapan (profil diisi di belakang layar)
const TOOL_PROFIL = new Set(['simpan_profil_sementara', 'perbarui_profil_user']);

function buatAgent({ store, llm, kirimNotifKeJid = null, simpanKontak = null, ekstraktor = null, jam = Date.now }) {
  const eksekutorTools = buatEksekutorTools(store);
  const ekstraksiBerjalan = new Map();
  const konfirmasiHapus = new Map();
  const catatOtomatis = Boolean(ekstraktor);
  const saringTools = (daftar) => (catatOtomatis ? daftar.filter((t) => !TOOL_PROFIL.has(t.function.name)) : daftar);

  // Pesan bot sejak balasan user terakhir, terbaru dulu (info promo atau pengingat bisa menyela setelah pertanyaan bernomor)
  function pesanBotBelumDibalas(jid) {
    const terbaruDulu = store.getHistory(jid, 6).reverse();
    const batas = terbaruDulu.findIndex((h) => h.role === 'user');
    return (batas < 0 ? terbaruDulu : terbaruDulu.slice(0, batas)).map((h) => h.content);
  }

  /**
   * Catat giliran yang dijawab tanpa AI, supaya AI tetap tahu apa yang sudah dibicarakan.
   */
  function catatGiliran(jid, teks, balasan) {
    store.tambahHistory(jid, 'user', teks);
    store.tambahHistory(jid, 'assistant', teksRiwayat(balasan));
    store.sentuhInteraksi(jid);
  }

  async function kabariMemberAdaTeamHore(member, namaSupporter) {
    if (!kirimNotifKeJid || !member?.jid) return;
    const pesan = [
      `Kabar baik${member.nama ? `, ${member.nama}` : ''}! ${namaSupporter ? `*${namaSupporter}*` : 'Satu orang'} baru aja gabung jadi *Team Hore* kamu 🎉📣`,
      'Bukan orang yang kamu undang? Bilang aja, nanti aku keluarkan.',
    ].join('\n\n');
    try {
      await kirimNotifKeJid(member.jid, pesan);
      store.tambahHistory(member.jid, 'assistant', pesan);
    } catch (err) {
      console.error('Gagal kirim notif aktivasi Team Hore ke member:', err.message);
    }
  }

  /**
   * Aktivasi lewat kode undangan. Nama & hubungan ditanyakan langsung ke orangnya, bukan ke member yang mengundang.
   */
  async function aktifkanTeamHore(jid, kode, teks, namaPengirim) {
    const userLama = store.getUser(jid);
    const namaDikenal = userLama?.nama || null;
    const hasil = store.aktivasiTeamHore(kode, jid, namaDikenal || bersihkanNamaWa(namaPengirim));
    if (!hasil.ok) {
      if (hasil.alasan === 'DIRI_SENDIRI') {
        return ['Undangan ini buat orang lain, kamu nggak bisa jadi Team Hore untuk dirimu sendiri ya. Terusin pesan undangannya ke minimal 2 orang terdekatmu.'];
      }
      if (hasil.alasan === 'SUDAH_NONAKTIF') return ['Undangan Team Hore ini sudah nggak aktif. Minta temanmu kirim undangan yang baru ya.'];
      return [`Kode undangan *${kode}* nggak ketemu. Coba klik lagi link dari temanmu, atau cek kodenya ya.`];
    }

    const namaMember = hasil.member?.nama || 'temanmu';
    if (!userLama) {
      const namaWa = bersihkanNamaWa(namaPengirim);
      store.pastikanUser(jid, null);
      store.updateUser(jid, { status: 'SUPPORTER', ...(namaWa ? { profil: { nama_wa: namaWa } } : {}) });
    }
    if (!hasil.sudahAktif) await kabariMemberAdaTeamHore(hasil.member, hasil.relasi.nama_supporter);

    const balasan = susunSambutanTeamHore({ namaMember, namaDikenal, status: store.getUser(jid).status, sudahAktif: hasil.sudahAktif });
    catatGiliran(jid, teks, balasan);
    return balasan;
  }

  /**
   * Tangani pesan khusus aktivasi atau berhenti Team Hore sebelum masuk ke LLM.
   */
  async function cekPerintahTeamHore(jid, teks, namaPengirim) {
    const matchKode = String(teks || '').match(POLA_KODE_HORE);
    if (matchKode) {
      return { ditangani: true, balasan: await aktifkanTeamHore(jid, matchKode[1].toUpperCase(), teks, namaPengirim) };
    }

    const didukung = store.getMemberYangDidukung(jid);
    const status = store.getUser(jid)?.status;
    // "stop" dari member berarti jeda pendampingan (ditangani AI); dari Team Hore murni berarti berhenti dikabari
    const mintaBerhenti =
      POLA_BERHENTI_HORE.test(String(teks || '')) ||
      (didukung.length > 0 && (!status || status === 'SUPPORTER') && POLA_STOP_RINGKAS.test(normalisasiPerintah(teks)));
    if (!mintaBerhenti) return { ditangani: false };

    if (didukung.length === 0) {
      return { ditangani: true, balasan: ['Saat ini kamu memang nggak terdaftar sebagai Team Hore siapa pun, jadi nggak ada kabar yang bakal aku kirim.'] };
    }
    const nama = hentikanTeamHore(store, jid).map((n) => `*${n}*`).join(' dan ');
    const balasan = [`Oke, mulai sekarang aku nggak kirim kabar soal ${nama} lagi. Makasih ya udah pernah nemenin! Kalau suatu saat mau balik, tinggal klik lagi link undangannya.`];
    if (status) catatGiliran(jid, teks, balasan);
    return { ditangani: true, balasan };
  }

  /**
   * Buat user baru tanpa langsung memakai pushName WA sebagai nama (sering berisi emoji/nama toko).
   * pushName disimpan sebagai petunjuk `nama_wa` sampai user mengonfirmasi panggilannya.
   */
  function pastikanUserBaru(jid, namaPengirim) {
    const ada = store.getUser(jid);
    if (ada) return ada;
    store.pastikanUser(jid, null);
    // Team Hore dari versi lama belum punya baris user: jangan dipaksa masuk kenalan program
    if (store.getMemberYangDidukung(jid).length > 0) store.updateUser(jid, { status: 'SUPPORTER' });
    const namaWa = bersihkanNamaWa(namaPengirim);
    return namaWa ? store.updateUser(jid, { profil: { nama_wa: namaWa } }) : store.getUser(jid);
  }

  /**
   * Admin yang belum ikut program tidak dibawa ke alur kenalan. Kalau nomornya dicopot dari ADMIN_JIDS, dia kembali jadi user biasa.
   */
  function sesuaikanStatusAdmin(user, admin) {
    const p = user.profil || {};
    if (admin && user.status === 'ONBOARDING' && !p._ikut_program && !p._sudah_refleksi && !p._tahap) return store.updateUser(user.jid, { status: 'ADMIN' });
    if (!admin && user.status === 'ADMIN') return store.updateUser(user.jid, { status: store.getMemberYangDidukung(user.jid).length > 0 ? 'SUPPORTER' : 'ONBOARDING' });
    return user;
  }

  function blokAdmin(user) {
    const hariIni = tanggalHariIniISO(zonaUser(user));
    return buatBlokAdmin({ promo: bacaDetailPromo(hariIni), terkirimHariIni: store.hitungPromoTerkirim(hariIni), hariIni });
  }

  function pilihPromptDanTools(user, tahap, isPesanPertama, history = []) {
    const opsi = { catatOtomatis };
    if (tahap === 'ADMIN') return { tools: TOOLS_KHUSUS_ADMIN, systemPrompt: buatPromptAdmin(user, isPesanPertama) };
    if (tahap === 'SUPPORTER') {
      const didukung = store
        .getMemberYangDidukung(user.jid)
        .map((d) => ({ ...d, hari_aktif: store.hitungRingkasanKonsistensi(d.member_jid, 7).hariTercatat }));
      return { tools: TOOLS_TEAM_HORE, systemPrompt: buatPromptTeamHore(user, didukung) };
    }
    if (tahap === 'HARIAN') {
      // Gali faktor kesehatan hanya sesekali (kira-kira 1 dari 3 giliran) supaya tidak terasa diwawancarai
      const giliranUser = history.filter((h) => h.role === 'user').length;
      return {
        tools: saringTools(TOOLS_HARIAN),
        systemPrompt: buatPromptHarian(user, store.getJadwalUser(user.jid), store.getLogRentang(user.jid, 7, tanggalHariIniISO(zonaUser(user))), store.getTeamHoreMember(user.jid), {
          ...opsi,
          bolehGaliFaktor: giliranUser % 3 === 2,
        }),
      };
    }
    if (tahap === 'SUSUN_RENCANA') return { tools: saringTools(TOOLS_ONBOARDING), systemPrompt: buatPromptOnboarding(user) };
    if (tahap === 'REFLEKSI') return { tools: saringTools(TOOLS_GRILL_ME), systemPrompt: buatPromptRefleksi(user) };
    return { tools: saringTools(TOOLS_GRILL_ME), systemPrompt: buatPromptGrillMe(user, isPesanPertama, opsi) };
  }

  /**
   * Tunggu ekstraksi profil giliran sebelumnya selesai, supaya tahap & state memakai profil terbaru.
   */
  async function tungguEkstraksi(jid) {
    const berjalan = ekstraksiBerjalan.get(jid);
    if (berjalan) await berjalan;
  }

  async function tungguSemuaEkstraksi() {
    await Promise.all([...ekstraksiBerjalan.values()]);
  }

  function jadwalkanEkstraksi(jid, teksUser, balasan, pesanSebelumnya) {
    if (!ekstraktor) return;
    const sebelumnya = ekstraksiBerjalan.get(jid) || Promise.resolve();
    const tugas = sebelumnya
      .then(() => ekstraktor.jalankan({ jid, teksUser, balasan, pesanSebelumnya }))
      .catch((err) => console.error(`⚠️ Ekstraksi profil gagal untuk ${jid}:`, err.message))
      .finally(() => {
        if (ekstraksiBerjalan.get(jid) === tugas) ekstraksiBerjalan.delete(jid);
      });
    ekstraksiBerjalan.set(jid, tugas);
  }

  /**
   * Simpan nomor user di kontak WA bot (syarat supaya status sampai ke mereka), sekali setelah namanya diketahui.
   */
  async function simpanKontakUser(jid) {
    if (!simpanKontak) return;
    try {
      const { nama, profil, status } = store.getUser(jid) || {};
      // Member yang programnya sudah jalan sebelum ada kartu kontak tetap ikut disimpan
      if (!nama || profil._kontak_disimpan || !(profil._kontak_terkirim || status === 'AKTIF')) return;
      const tersimpan = await simpanKontak(jid, `${nama} (${config.botName})`);
      if (tersimpan && store.getUser(jid)) store.updateUser(jid, { profil: { _kontak_disimpan: true } });
    } catch (err) {
      console.error(`⚠️ Gagal menyimpan kontak ${jid}:`, err.message);
    }
  }

  const adaPesanTambahan = (konteks) => konteks.pesanSebelum.length > 0 || konteks.pesanTambahan.length > 0;

  /**
   * Video note sambutan dikirim sekali setelah perkenalan, kalau file videonya memang ada.
   */
  function perluVideoSambutan({ user, tahap, isPesanPertama, konteks, adaBahaya }) {
    if (adaBahaya || isPesanPertama || user?.profil?._video_terkirim || adaPesanTambahan(konteks)) return false;
    return (tahap === 'GRILL_ME' || tahap === 'REFLEKSI') && fs.existsSync(config.videoSambutan);
  }

  /**
   * Ajakan simpan nomor dikirim sekali, setelah orangnya terbukti mau ngobrol, dan tidak ditumpuk dengan pesan lain
   * (kartu rencana, undangan, info komunitas) atau saat ada tanda bahaya.
   */
  function perluAjakanSimpanNomor({ user, tahap, isPesanPertama, konteks, adaBahaya }) {
    if (adaBahaya || user?.profil?._kontak_terkirim || adaPesanTambahan(konteks)) return false;
    if (tahap === 'ADMIN') return false;
    if (tahap === 'SUPPORTER') return Boolean(user?.nama) && store.getMemberYangDidukung(user.jid).length > 0;
    return tahap !== 'HARIAN' && !isPesanPertama;
  }

  /**
   * Jalankan percakapan dengan AI (termasuk eksekusi tool & pengaman anti-klaim palsu).
   * Mengembalikan { isi } jika ada balasan final, atau { gagal: string[] } berisi pesan maaf.
   */
  async function jalankanPercakapanAi({ jid, user, tahap, tier, tools, messages, konteks, teksUser = '', admin = false }) {
    const isOnboarding = tahap !== 'HARIAN';
    const toolSukses = new Set();
    let sudahTegurKlaim = false;
    // Promo yang sudah telanjur diubah tetap dikonfirmasi walau AI gagal membalas, supaya admin tidak mengira perintahnya gagal
    const gagal = (pesan) => (konteks.konfirmasiCadangan ? { isi: konteks.konfirmasiCadangan } : { gagal: [pesan] });

    for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
      let completion;
      try {
        completion = await llm.panggilChat({
          tier,
          messages,
          tools,
          temperature: isOnboarding ? 0.6 : 0.5,
          maxTokens: isOnboarding ? 2000 : 1200,
        });
      } catch (err) {
        console.error(`❌ Error LLM (${tier}):`, err.message);
        return gagal('Maaf nih, koneksiku lagi agak bermasalah sebentar. Coba kirim ulang ya.');
      }

      const pesanAi = completion.choices?.[0]?.message;
      if (!pesanAi) {
        return gagal('Maaf, pesan barusan agak kepotong di aku. Bisa diulangi sebentar?');
      }
      messages.push(pesanAi);

      if (!pesanAi.tool_calls || pesanAi.tool_calls.length === 0) {
        const isi = rapikanJawaban(pesanAi.content);
        if (!isi) {
          return gagal('Maaf, balasanku barusan kosong. Bisa coba kirim lagi?');
        }
        const teguran = sudahTegurKlaim ? null : cekKlaimPalsu({ isi, tahap, toolSukses, teksUser, admin });
        if (teguran) {
          sudahTegurKlaim = true;
          messages.push({ role: 'user', content: teguran });
          continue;
        }
        return { isi };
      }

      const teksTertahan = rapikanJawaban(pesanAi.content);
      for (const tc of pesanAi.tool_calls) {
        const hasil = await eksekusiToolCall(tc, konteks);
        if (hasil?.ok) toolSukses.add(tc.function?.name);
        messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(teksTertahan ? { ...hasil, info_pengiriman: infoTeksBelumTerkirim(teksTertahan) } : hasil) });
      }
    }

    console.error(`⚠️ Batas iterasi tool tercapai untuk ${jid} (${user.status})`);
    return gagal('Maaf, prosesnya kepanjangan di aku. Coba ulangi pesanmu dengan lebih singkat ya.');
  }

  /**
   * Pengaman anti-klaim palsu: AI bilang "sudah dicatat/disimpan" padahal tool-nya belum berhasil dipanggil.
   * Mengembalikan pesan teguran (role user) atau null.
   */
  function cekKlaimPalsu({ isi, tahap, toolSukses, teksUser = '', admin = false }) {
    if (TOOL_PROMO.some((n) => toolSukses.has(n))) return null;
    if (admin && toolSukses.size === 0 && adaKlaim(isi, [POLA_KLAIM_PROMO])) {
      return (
        '[PESAN SISTEM] Kamu menyatakan promonya sudah dipasang, diubah, atau dimatikan, padahal `atur_promo` / `matikan_promo` belum dipanggil di giliran ini, jadi BELUM ada yang berubah. ' +
        'Kalau itu yang diminta, panggil tool-nya SEKARANG. Kalau bukan soal promo atau kamu merujuk keadaan yang memang sudah ada, tulis ulang jawabanmu tanpa mengklaim baru mengubahnya. Jangan sebut pesan sistem ini.'
      );
    }
    const klaimRencana = adaKlaim(isi, [POLA_KLAIM_PLAN_TERSIMPAN, POLA_JANJI_INGATKAN, POLA_NIAT_SIMPAN]);
    if (tahap === 'SUSUN_RENCANA' && !toolSukses.has('simpan_plan_user') && klaimRencana) {
      return (
        '[PESAN SISTEM] Kamu barusan menyatakan rencana/jadwal sudah disimpan atau menjanjikan akan mengingatkan, padahal tool `simpan_plan_user` BELUM berhasil dipanggil di giliran ini, jadi pengingatnya BELUM aktif. ' +
        'Jika user sudah setuju dengan rencana & jadwalnya, PANGGIL tool `simpan_plan_user` SEKARANG (sertakan `kondisi_fisik_dan_cedera`, `detail_program`, dan `daftar_jadwal`). ' +
        'Jika user belum setuju atau screening fisik belum selesai, tulis ulang jawabanmu tanpa mengklaim rencana tersimpan atau pengingat akan dikirim. Jangan sebut pesan sistem ini.'
      );
    }
    if (tahap === 'SUPPORTER' && !toolSukses.has('berhenti_team_hore') && POLA_MINTA_BERHENTI.test(teksUser)) {
      return (
        '[PESAN SISTEM] Pesan orang ini terbaca seperti minta berhenti dikabari, padahal tool `berhenti_team_hore` belum dipanggil, jadi kabarnya MASIH akan terkirim. ' +
        'Kalau memang itu maksudnya, panggil `berhenti_team_hore` SEKARANG. Kalau bukan, tulis ulang jawabanmu tanpa mengklaim kabarnya sudah dihentikan. Jangan sebut pesan sistem ini.'
      );
    }
    if (tahap !== 'HARIAN') return null;
    if (!toolSukses.has('buat_undangan_team_hore') && adaKlaim(isi, [POLA_KLAIM_UNDANGAN])) {
      return (
        '[PESAN SISTEM] Kamu menyebut pesan undangan Team Hore seolah sudah ada, padahal tool `buat_undangan_team_hore` belum dipanggil di giliran ini, jadi undangannya TIDAK terkirim. ' +
        'Kalau user mau mengundang, panggil tool itu SEKARANG. Kalau tidak, tulis ulang jawabanmu tanpa menyebut undangannya sudah ada. Jangan sebut pesan sistem ini.'
      );
    }
    if (POLA_PILIH_UBAH_RENCANA.test(teksUser) && !toolSukses.has('perbarui_plan') && !adaPertanyaan(isi)) {
      return (
        '[PESAN SISTEM] User memilih rencananya diubah, tapi `perbarui_plan` belum dipanggil, jadi rencananya BELUM berubah. ' +
        'Panggil `perbarui_plan` SEKARANG dengan versi barunya, lalu sebutkan perubahannya singkat. Jangan sebut pesan sistem ini.'
      );
    }
    const jadwalBerubah = [...toolSukses].some((n) => TOOL_JADWAL.has(n));
    const janji = adaKlaim(isi, [POLA_JANJI_INGATKAN, POLA_NIAT_SIMPAN]);
    if (!jadwalBerubah && POLA_MINTA_INGATKAN.test(teksUser) && janji) {
      return (
        '[PESAN SISTEM] User minta diingatkan dan kamu menjanjikan akan mengingatkan, padahal belum ada jadwal yang ditambahkan di giliran ini. ' +
        'Jika ini jam/rutinitas baru, panggil `tambah_jadwal` SEKARANG. Jika jadwal itu SUDAH ADA di JADWAL PENGINGAT AKTIF, tidak perlu tool; tulis ulang dengan jelas bahwa pengingat itu memang sudah terpasang. Jangan sebut pesan sistem ini.'
      );
    }
    const jedaBerubah = [...toolSukses].some((n) => TOOL_JEDA.has(n));
    if (!jedaBerubah && POLA_MINTA_JEDA.test(teksUser) && adaKlaim(isi, [POLA_KLAIM_JEDA])) {
      return (
        '[PESAN SISTEM] Kamu barusan menyatakan jeda/pengingat sudah diatur, diubah, atau dilanjutkan, padahal tool `jeda_pendampingan` / `lanjutkan_pendampingan` BELUM dipanggil di giliran ini, jadi status jeda di sistem BELUM berubah (lihat baris PENDAMPINGAN di STATE). ' +
        'Jika user minta jeda atau mengoreksi tanggal jedanya, panggil `jeda_pendampingan` SEKARANG (isi `mulai_tanggal` kalau jedanya baru mulai nanti, misalnya "minggu depan" = Senin depan di PATOKAN TANGGAL). ' +
        'Jika user minta mulai lagi, panggil `lanjutkan_pendampingan`. Jika user tidak minta mengubah jeda, tulis ulang jawabanmu tanpa mengklaim status pengingat berubah. Jangan sebut pesan sistem ini.'
      );
    }
    const adaPencatatSukses = [...toolSukses].some((n) => TOOL_PENCATAT.has(n));
    if (!adaPencatatSukses && POLA_MINTA_KOREKSI.test(teksUser) && adaKlaim(isi, [POLA_KLAIM_KOREKSI])) {
      return (
        '[PESAN SISTEM] Kamu barusan menyatakan sudah membetulkan/mengubah data, padahal belum ada tool yang dipanggil di giliran ini, jadi datanya BELUM berubah. ' +
        'Jika user mengoreksi catatan, panggil `ubah_log` SEKARANG (pakai [ID x] dari LOG 7 HARI TERAKHIR di STATE), atau `hapus_log` kalau catatannya harus dibuang. ' +
        'Jika yang dikoreksi rencana atau jadwal, pakai `perbarui_plan`, `tambah_jadwal`, atau `hapus_jadwal`. Jika tidak ada yang perlu diubah, tulis ulang jawabanmu tanpa mengklaim sudah membetulkan. Jangan sebut pesan sistem ini.'
      );
    }
    const adaBacaData = [...toolSukses].some((n) => TOOL_BACA_DATA.has(n));
    if (adaPencatatSukses || adaBacaData || !POLA_KLAIM_TERCATAT.test(isi)) return null;
    return (
      '[PESAN SISTEM] Kamu barusan menyatakan data sudah dicatat/disimpan, padahal belum ada tool pencatat yang dipanggil di giliran ini. ' +
      'Jika user memang baru memberikan data baru yang jelas, panggil tool yang sesuai SEKARANG. ' +
      'Jika yang kamu maksud adalah data LAMA yang sudah ada di LOG/STATE, JANGAN panggil tool pencatat; tulis ulang jawabanmu dengan jelas bahwa itu catatan sebelumnya. ' +
      'Jika datanya belum jelas, tanyakan detailnya tanpa mengklaim sudah dicatat. Jangan sebut pesan sistem ini.'
    );
  }

  async function eksekusiToolCall(tc, konteks) {
    const namaTool = tc.function?.name;
    let args;
    try {
      const parsed = JSON.parse(tc.function?.arguments || '{}');
      args = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      // Jangan jalankan tool dengan argumen kosong (bisa menyimpan data sampah); minta AI mengulang
      return {
        ok: false,
        error: `ARGUMEN_TIDAK_VALID: argumen untuk ${namaTool} bukan JSON yang valid (mungkin terpotong). Panggil ulang tool ini dengan argumen JSON lengkap.`,
      };
    }
    const handler = eksekutorTools[namaTool];
    if (!handler) return { ok: false, error: `Tool ${namaTool} tidak tersedia di mode ini.` };
    try {
      return await handler(args, konteks);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  /**
   * Simpan penanda tahap onboarding setelah balasan berhasil, agar giliran berikutnya tidak mundur.
   */
  function simpanPenandaTahap(jid, user, tahap) {
    if (tahap === 'REFLEKSI') {
      store.updateUser(jid, { profil: { _sudah_refleksi: true } });
      return;
    }
    if (tahap === 'SUSUN_RENCANA' && user.profil?._tahap !== 'SUSUN_RENCANA') {
      const terkini = store.getUser(jid);
      if (terkini?.status === 'ONBOARDING') store.updateUser(jid, { profil: { _tahap: 'SUSUN_RENCANA' } });
    }
  }

  /**
   * Alur hapus data permanen: minta konfirmasi dulu, lalu hapus hanya kalau user membalas "YA HAPUS" dalam 10 menit.
   * Mengembalikan balasan (string[]) kalau ditangani, atau null untuk lanjut ke alur biasa.
   */
  async function tanganiHapusData(jid, teks) {
    const frasa = kataPerintah(teks).join(' ');
    const batas = konfirmasiHapus.get(jid);
    if (batas !== undefined) {
      konfirmasiHapus.delete(jid);
      const masihBerlaku = jam() <= batas;
      if (POLA_KONFIRMASI_HAPUS.test(frasa)) {
        if (!masihBerlaku) {
          return ['Konfirmasinya sudah lewat 10 menit, jadi datamu belum aku hapus. Kalau masih mau, ketik *hapus data* lagi ya.'];
        }
        await tungguEkstraksi(jid);
        store.hapusUser(jid);
        return [BALASAN_DATA_TERHAPUS];
      }
      if (masihBerlaku && POLA_BATAL_HAPUS.test(frasa)) {
        const balasan = 'Oke, nggak jadi aku hapus ya. Semua datamu tetap aman.';
        if (store.getUser(jid)) {
          store.tambahHistory(jid, 'user', teks);
          store.tambahHistory(jid, 'assistant', balasan);
        }
        return [balasan];
      }
    }

    if (!mintaHapusData(teks)) return null;
    const user = store.getUser(jid);
    if (!user && store.getMemberYangDidukung(jid).length === 0) {
      return ['Saat ini aku belum menyimpan data apa pun tentang kamu, jadi nggak ada yang perlu dihapus.'];
    }
    konfirmasiHapus.set(jid, jam() + BATAS_KONFIRMASI_HAPUS_MS);
    if (user) {
      store.tambahHistory(jid, 'user', teks);
      store.tambahHistory(jid, 'assistant', BALASAN_KONFIRMASI_HAPUS.join('\n\n'));
    }
    return [...BALASAN_KONFIRMASI_HAPUS];
  }

  /**
   * Proses satu pesan masuk (sudah digabung jika beruntun, sudah ditranskrip jika VN, sudah dibaca jika Foto).
   * Mengembalikan array pesan balasan: teks, { kontak } untuk kartu kontak, atau { videoNote } untuk video note
   */
  async function prosesPesan({ jid, teks: teksAsli, namaPengirim = null, sumber = 'teks', fotoTanpaPesan = false }) {
    const teks = terjemahkanPilihan(teksAsli, pesanBotBelumDibalas(jid));

    // 1. Cek kode aktivasi / berhenti Team Hore terlebih dahulu
    const cekHore = await cekPerintahTeamHore(jid, teks, namaPengirim);
    if (cekHore.ditangani) return cekHore.balasan;

    // 2. Hapus data permanen (deterministik, dengan konfirmasi)
    const balasanHapus = await tanganiHapusData(jid, teks);
    if (balasanHapus) return balasanHapus;

    await tungguEkstraksi(jid);
    const admin = adalahAdmin(jid);
    const user = sesuaikanStatusAdmin(pastikanUserBaru(jid, namaPengirim), admin);

    // Dari admin, "stop promo" berarti mematikan promonya untuk semua orang (ditangani AI)
    if (!admin && POLA_STOP_PROMO.test(normalisasiPerintah(teks))) {
      store.updateUser(jid, { profil: { _tanpa_promo: true } });
      const balasan = ['Siap, info promonya aku stop ya 👌'];
      catatGiliran(jid, teks, balasan);
      return balasan;
    }

    // 3. Team Hore mengetik "mulai": langsung pindah ke program sendiri tanpa mengulang perkenalan
    if (user.status === 'SUPPORTER' && POLA_PERINTAH_MULAI.test(normalisasiPerintah(teks))) {
      const sambutan = SAMBUTAN_MULAI_PROGRAM(mulaiProgramSendiri(store, jid).nama);
      catatGiliran(jid, teks, sambutan);
      return sambutan;
    }

    const history = store.getHistory(jid, config.chat.maxHistory);
    const isPesanPertama = history.length === 0;
    const isOnboarding = user.status === 'ONBOARDING';

    // Sapaan singkat pertama kali: langsung kirim sambutan hangat dari persona tanpa memanggil AI
    if (isOnboarding && isPesanPertama && POLA_SAPAAN_RINGKAS.test(String(teks || '').trim())) {
      const sambutan = buatSambutanPertama(user);
      catatGiliran(jid, teks, sambutan);
      return sambutan;
    }

    const isSupporter = user.status === 'SUPPORTER';
    const tier = user.status === 'AKTIF' ? 'cheap' : 'smart';
    let tahap = 'HARIAN';
    if (isSupporter || user.status === 'ADMIN') tahap = user.status;
    else if (isOnboarding) tahap = tentukanTahapOnboarding(user, history, teks);
    const tandaBahaya = deteksiTandaBahaya(teks);
    const { tools: toolsDasar, systemPrompt: promptDasar } = pilihPromptDanTools(user, tahap, isPesanPertama, history);
    const tools = admin ? [...toolsDasar, ...TOOLS_ADMIN] : toolsDasar;
    // Blok situasional ditaruh paling akhir; tanda bahaya paling bawah agar paling diprioritaskan
    const systemPrompt = [promptDasar, blokKembaliSetelahLama(user, tahap), admin ? blokAdmin(user) : null, blokTandaBahaya(tandaBahaya)]
      .filter(Boolean)
      .join('\n\n');

    const messages = [{ role: 'system', content: systemPrompt }, ...history, { role: 'user', content: teks }];
    const konteks = { jid, sumber, fotoTanpaPesan, teksUser: teks, pesanTambahan: [], pesanSebelum: [] };
    const hasil = await jalankanPercakapanAi({ jid, user, tahap, tier, tools, messages, konteks, teksUser: teks, admin });
    if (hasil.gagal) return hasil.gagal;

    const adaBahaya = tandaBahaya.length > 0;
    // Saat ada tanda bahaya AI menyingkirkan topik program, jadi tawarannya belum benar-benar disampaikan
    if (isOnboarding && !adaBahaya && !konteks.urusanAdmin) simpanPenandaTahap(jid, user, tahap);
    const userKini = store.getUser(jid);
    const situasi = { user: userKini, tahap, isPesanPertama, konteks, adaBahaya };
    let isi = hasil.isi;
    if (konteks.urusanAdmin) {
      // Giliran mengurus promo tidak ditempeli video sambutan atau kartu kontak. Contoh pesan promo sudah terkirim sebagai bubble sendiri,
      // jadi kalau AI ikut menulisnya, buang supaya tidak dobel
      const contoh = konteks.pesanTambahan.join('\n\n').split('\n\n');
      isi = isi.split(/\n\s*\n/).filter((p) => !contoh.includes(p.trim()) && !(contoh.length > 1 && /\blagi ada \*/.test(p))).join('\n\n') || konteks.konfirmasiCadangan || isi;
    } else if (perluVideoSambutan(situasi)) {
      konteks.pesanSebelum.push({ videoNote: config.videoSambutan });
      store.updateUser(jid, { profil: { _video_terkirim: true } });
    } else if (perluAjakanSimpanNomor(situasi)) {
      // Kartunya makan satu bubble, jadi pengantarnya menyatu dengan balasan; pertanyaan AI tetap di paling akhir
      const ajakan = buatAjakanSimpanNomor(tahap === 'SUPPORTER' ? 'kabar dariku' : undefined);
      konteks.pesanSebelum.push(ajakan.kartu);
      isi = `${ajakan.teks}\n\n${isi}`;
      store.updateUser(jid, { profil: { _kontak_terkirim: true } });
    }
    store.tambahHistory(jid, 'user', teks);
    // Kartu rencana & undangan ikut masuk riwayat supaya AI tahu apa yang sudah dilihat user
    store.tambahHistory(jid, 'assistant', teksRiwayat([...konteks.pesanSebelum, isi, ...konteks.pesanTambahan]));
    store.sentuhInteraksi(jid);

    // Team Hore bukan peserta: profil kesehatannya tidak dicatat, kecuali dia baru saja memilih mulai program sendiri
    if (!['SUPPORTER', 'ADMIN'].includes(userKini?.status) && !konteks.urusanAdmin) {
      const pesanSebelumnya = [...history].reverse().find((h) => h.role === 'assistant')?.content || '';
      jadwalkanEkstraksi(jid, teks, hasil.isi, pesanSebelumnya);
    }
    tungguEkstraksi(jid).then(() => simpanKontakUser(jid));

    // Kartu rencana / template undangan ikut makan jatah bubble, jadi total pesan tetap maksimal MAKS_BUBBLE
    const jatahBubbleAi = Math.max(1, MAKS_BUBBLE - konteks.pesanSebelum.length - konteks.pesanTambahan.length);
    return [...konteks.pesanSebelum, ...pecahBubble(isi, jatahBubbleAi), ...konteks.pesanTambahan];
  }

  return {
    prosesPesan,
    cekPerintahTeamHore,
    tungguSemuaEkstraksi,
  };
}

module.exports = {
  buatAgent,
  rapikanJawaban,
  pecahBubble,
  tentukanTahapOnboarding,
  bersihkanNamaWa,
  buatSambutanPertama,
  blokKembaliSetelahLama,
  mintaHapusData,
  POLA_KODE_HORE,
};
