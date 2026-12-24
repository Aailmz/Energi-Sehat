// Default semua perhitungan memakai WIB (Asia/Jakarta), bukan UTC.
// User di WITA/WIT bisa punya zona sendiri (profil.zona_waktu); jam jadwal disimpan sebagai jam lokal user.
const ZONA_WAKTU = 'Asia/Jakarta';
const ZONA_INDONESIA = { WIB: 'Asia/Jakarta', WITA: 'Asia/Makassar', WIT: 'Asia/Jayapura' };
const DAFTAR_ZONA = Object.keys(ZONA_INDONESIA);

const MAP_HARI = {
  Sun: 'minggu',
  Mon: 'senin',
  Tue: 'selasa',
  Wed: 'rabu',
  Thu: 'kamis',
  Fri: 'jumat',
  Sat: 'sabtu',
};

const DAFTAR_HARI = ['senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu', 'minggu'];

/**
 * "wita", "Asia/Makassar", " WIT " -> kode zona baku; null kalau tidak dikenal.
 */
function normalisasiZona(zona) {
  const teks = String(zona || '').trim().toUpperCase();
  if (ZONA_INDONESIA[teks]) return teks;
  const dariIana = DAFTAR_ZONA.find((k) => ZONA_INDONESIA[k].toUpperCase() === teks);
  return dariIana || null;
}

function zonaUser(user) {
  return normalisasiZona(user?.profil?.zona_waktu) || 'WIB';
}

const cacheFormatter = new Map();
const OPSI_FORMATTER = {
  tanggal: ['en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }],
  jam: ['en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }],
  hari: ['en-US', { weekday: 'short' }],
};

function formatter(jenis, zona) {
  const kode = normalisasiZona(zona) || 'WIB';
  const kunci = `${jenis}:${kode}`;
  if (!cacheFormatter.has(kunci)) {
    const [locale, opsi] = OPSI_FORMATTER[jenis];
    cacheFormatter.set(kunci, new Intl.DateTimeFormat(locale, { ...opsi, timeZone: ZONA_INDONESIA[kode] }));
  }
  return cacheFormatter.get(kunci);
}

function tanggalISO(date = new Date(), zona = 'WIB') {
  return formatter('tanggal', zona).format(date);
}

function tanggalHariIniISO(zona = 'WIB') {
  return tanggalISO(new Date(), zona);
}

function tanggalMundurISO(jumlahHari, dari = new Date(), zona = 'WIB') {
  return tanggalISO(new Date(dari.getTime() - jumlahHari * 24 * 60 * 60 * 1000), zona);
}

function selisihHariISO(awalISO, akhirISO) {
  const [ya, ma, da] = awalISO.split('-').map(Number);
  const [yb, mb, db] = akhirISO.split('-').map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / (24 * 60 * 60 * 1000));
}

function jamMenitLokal(date = new Date(), zona = 'WIB') {
  // Beberapa versi ICU menulis tengah malam sebagai "24:00"
  return formatter('jam', zona).format(date).replace(/^24/, '00');
}

function jamMenitWIB(date = new Date()) {
  return jamMenitLokal(date, 'WIB');
}

function hariLokal(date = new Date(), zona = 'WIB') {
  return MAP_HARI[formatter('hari', zona).format(date)] || 'senin';
}

function hariWIB(date = new Date()) {
  return hariLokal(date, 'WIB');
}

function formatWaktuLokal(date = new Date(), zona = 'WIB') {
  const kode = normalisasiZona(zona) || 'WIB';
  return `${hariLokal(date, kode)}, ${tanggalISO(date, kode)} ${jamMenitLokal(date, kode)} ${kode}`;
}

function formatWaktuWIB(date = new Date()) {
  return formatWaktuLokal(date, 'WIB');
}

/**
 * Geser jam "HH:MM" sebanyak menit (boleh negatif), dibatasi di hari yang sama (00:00 sampai 23:59).
 */
function geserMenit(jam, menit) {
  const [h, m] = String(jam).split(':').map(Number);
  const total = Math.min(23 * 60 + 59, Math.max(0, h * 60 + m + menit));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

// Petunjuk zona dari domisili. Hanya kata yang jelas; "Kalimantan" saja dibiarkan (bisa WIB atau WITA).
const KATA_ZONA_WIT = [
  'papua', 'jayapura', 'sorong', 'manokwari', 'merauke', 'timika', 'nabire', 'biak', 'wamena', 'fakfak', 'raja ampat',
  'maluku', 'ambon', 'ternate', 'tidore', 'tual', 'sofifi', 'halmahera', 'morotai',
];
const KATA_ZONA_WITA = [
  'bali', 'denpasar', 'badung', 'gianyar', 'tabanan', 'buleleng', 'singaraja', 'kuta', 'ubud', 'jimbaran',
  'lombok', 'mataram', 'ntb', 'nusa tenggara', 'sumbawa', 'bima', 'ntt', 'kupang', 'flores', 'labuan bajo', 'ende', 'maumere', 'sumba',
  'sulawesi', 'makassar', 'manado', 'gorontalo', 'palu', 'kendari', 'mamuju', 'parepare', 'pare-pare', 'bitung', 'tomohon', 'gowa', 'maros',
  'kalimantan timur', 'kaltim', 'kalimantan selatan', 'kalsel', 'kalimantan utara', 'kaltara',
  'balikpapan', 'samarinda', 'bontang', 'banjarmasin', 'banjarbaru', 'tarakan', 'penajam', 'kutai',
];
const KATA_ZONA_WIB = [
  'jawa', 'jakarta', 'jabodetabek', 'bogor', 'depok', 'tangerang', 'bekasi', 'bandung', 'cimahi', 'sukabumi', 'cirebon', 'tasikmalaya',
  'banten', 'serang', 'cilegon', 'semarang', 'solo', 'surakarta', 'yogyakarta', 'jogja', 'yogya', 'magelang', 'klaten', 'purwokerto',
  'tegal', 'pekalongan', 'surabaya', 'sidoarjo', 'gresik', 'malang', 'kediri', 'jember', 'banyuwangi', 'madura',
  'sumatera', 'sumatra', 'medan', 'aceh', 'padang', 'palembang', 'pekanbaru', 'riau', 'jambi', 'bengkulu', 'lampung', 'batam',
  'kepri', 'bangka', 'belitung', 'kalimantan barat', 'kalbar', 'pontianak', 'singkawang', 'kalimantan tengah', 'kalteng',
  'palangkaraya', 'palangka raya', 'sampit',
];

function cocokKataDaerah(teks, daftar) {
  return daftar.some((kata) => new RegExp(`(?:^|[^a-z])${kata}(?:$|[^a-z])`).test(teks));
}

/**
 * Tebak zona waktu dari teks domisili (misal "Denpasar, Bali" -> WITA). Null kalau tidak yakin.
 */
function tebakZonaDariDomisili(domisili) {
  const teks = String(domisili || '').toLowerCase().slice(0, 120);
  if (!teks.trim()) return null;
  if (cocokKataDaerah(teks, KATA_ZONA_WIT)) return 'WIT';
  if (cocokKataDaerah(teks, KATA_ZONA_WITA)) return 'WITA';
  if (cocokKataDaerah(teks, KATA_ZONA_WIB)) return 'WIB';
  return null;
}

/**
 * Sesuaikan jam 12-an dengan keterangan waktu Indonesia/Inggris (pagi, siang, sore, malam, am, pm).
 */
function jamDenganPeriode(h, periode) {
  if (!periode || h >= 13) return h;
  switch (periode) {
    case 'pagi':
    case 'subuh':
    case 'am':
      return h === 12 ? 0 : h;
    case 'siang':
      return h < 10 ? h + 12 : h;
    case 'sore':
      return h < 12 ? h + 12 : h;
    case 'malam':
      if (h === 12) return 0;
      return h >= 6 ? h + 12 : h;
    case 'pm':
      return h < 12 ? h + 12 : h;
    default:
      return h;
  }
}

/**
 * Normalisasi string jam ke format "HH:MM" atau null jika tidak valid.
 * Menerima: "6:30", "20.05", "07:00 WIB", "19:30:00", "7 pagi", "jam 10 malam", "7.30 pagi".
 * Angka tunggal tanpa keterangan (misal "7") ditolak karena ambigu pagi/malam.
 */
function normalisasiJam(jam) {
  const s = String(jam || '')
    .toLowerCase()
    .replace(/\b(?:pukul|pkl|jam|wib|wita|wit)\b\.?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})? ?(pagi|subuh|siang|sore|malam|am|pm)?$/.exec(s);
  if (!m) return null;
  const [, jamStr, menitStr, periode] = m;
  if (menitStr === undefined && !periode) return null;
  const h = jamDenganPeriode(Number(jamStr), periode);
  const min = menitStr === undefined ? 0 : Number(menitStr);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

const ALIAS_HARI = {
  senin: 'senin', sen: 'senin', monday: 'senin', mon: 'senin',
  selasa: 'selasa', sel: 'selasa', tuesday: 'selasa', tue: 'selasa',
  rabu: 'rabu', rab: 'rabu', wednesday: 'rabu', wed: 'rabu',
  kamis: 'kamis', kam: 'kamis', thursday: 'kamis', thu: 'kamis',
  jumat: 'jumat', jum: 'jumat', friday: 'jumat', fri: 'jumat',
  sabtu: 'sabtu', sab: 'sabtu', saturday: 'sabtu', sat: 'sabtu',
  minggu: 'minggu', ahad: 'minggu', min: 'minggu', sunday: 'minggu', sun: 'minggu',
};
const KATA_PENGISI_HARI = new Set(['setiap', 'tiap', 'hari', 'dan', 'and', 'every', 'tiap2', 'hr']);
const HARI_KERJA = ['senin', 'selasa', 'rabu', 'kamis', 'jumat'];

function polaDariDaftarHari(daftar) {
  const urut = DAFTAR_HARI.filter((h) => daftar.has(h));
  if (urut.length === 7) return 'setiap_hari';
  if (urut.join(',') === HARI_KERJA.join(',')) return 'hari_kerja';
  if (urut.join(',') === 'sabtu,minggu') return 'akhir_pekan';
  return urut.join(',');
}

/**
 * Rentang hari: "senin-jumat", "senin s/d jumat", "jumat sampai senin" (melingkar). Null jika bukan rentang.
 */
function polaDariRentangHari(s) {
  const rentang = /^(?:(?:setiap|tiap) )?([a-z]+) ?(?:-|–|—|s\/d|s\.d\.?|sd|sampai|hingga|to) ?([a-z]+)$/.exec(s);
  if (!rentang || !ALIAS_HARI[rentang[1]] || !ALIAS_HARI[rentang[2]]) return null;
  const awal = DAFTAR_HARI.indexOf(ALIAS_HARI[rentang[1]]);
  const akhir = DAFTAR_HARI.indexOf(ALIAS_HARI[rentang[2]]);
  const hasil = new Set([DAFTAR_HARI[awal]]);
  for (let i = awal; i !== akhir; ) {
    i = (i + 1) % 7;
    hasil.add(DAFTAR_HARI[i]);
  }
  return polaDariDaftarHari(hasil);
}

/**
 * Normalisasi pola hari jadwal ke bentuk baku:
 * "setiap_hari" | "hari_kerja" | "akhir_pekan" | "senin,rabu,jumat".
 * Mengembalikan null jika ada nama hari yang tidak dikenal.
 */
function normalisasiHariPola(hariPola) {
  if (hariPola === undefined || hariPola === null || String(hariPola).trim() === '') return 'setiap_hari';
  const s = String(hariPola)
    .toLowerCase()
    .replace(/jum['’` ]?at/g, 'jumat')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (/^(?:(?:setiap|tiap) ?hari|harian|semua(?: hari)?|every ?day|daily)$/.test(s)) return 'setiap_hari';
  if (/^(?:(?:setiap|tiap) )?(?:hari kerja|weekdays?|workdays?)$/.test(s)) return 'hari_kerja';
  if (/^(?:(?:setiap|tiap) )?(?:akhir pekan|akhir minggu|weekends?)$/.test(s)) return 'akhir_pekan';

  const dariRentang = polaDariRentangHari(s);
  if (dariRentang) return dariRentang;

  const hari = new Set();
  for (const token of s.split(/[\s,;&/+]+/).filter(Boolean)) {
    if (KATA_PENGISI_HARI.has(token)) continue;
    const baku = ALIAS_HARI[token];
    if (!baku) return null;
    hari.add(baku);
  }
  if (hari.size === 0) return null;
  return polaDariDaftarHari(hari);
}

/**
 * Cek apakah sebuah jadwal cocok dengan hari ini.
 * hariPola: "setiap_hari" | "hari_kerja" | "akhir_pekan" | "senin,rabu,jumat" (variasi lain dinormalisasi dulu)
 */
function cocokHari(hariPola, namaHari) {
  const pola = normalisasiHariPola(hariPola);
  const hari = String(namaHari || '').toLowerCase().trim();
  if (!pola) return false;
  if (pola === 'setiap_hari') return true;
  if (pola === 'hari_kerja') return HARI_KERJA.includes(hari);
  if (pola === 'akhir_pekan') return ['sabtu', 'minggu'].includes(hari);
  return pola.split(',').includes(hari);
}

const NAMA_HARI_TAMPIL = {
  senin: 'Senin', selasa: 'Selasa', rabu: 'Rabu', kamis: 'Kamis', jumat: 'Jumat', sabtu: 'Sabtu', minggu: 'Minggu',
};
const NAMA_BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

/**
 * Pola hari baku -> teks yang enak dibaca user, misal "senin,rabu" -> "Senin & Rabu".
 */
function hariPolaKeTeks(hariPola) {
  const pola = normalisasiHariPola(hariPola);
  if (pola === 'setiap_hari') return 'tiap hari';
  if (pola === 'hari_kerja') return 'Senin-Jumat';
  if (pola === 'akhir_pekan') return 'Sabtu & Minggu';
  if (!pola) return String(hariPola || '');
  const nama = pola.split(',').map((h) => NAMA_HARI_TAMPIL[h] || h);
  return nama.length > 1 ? `${nama.slice(0, -1).join(', ')} & ${nama.at(-1)}` : nama[0];
}

/**
 * "2026-12-25" -> "25 Des 2026" (tahun disembunyikan kalau sama dengan tahun ini).
 */
function formatTanggalTampil(tanggal, tahunIni = tanggalHariIniISO().slice(0, 4)) {
  const [y, m, d] = String(tanggal || '').split('-').map(Number);
  if (!y || !m || !d) return String(tanggal || '');
  const teks = `${d} ${NAMA_BULAN[m - 1]}`;
  return String(y) === tahunIni ? teks : `${teks} ${y}`;
}

function geserTanggal(tanggal, hari) {
  return tanggalMundurISO(-hari, new Date(`${tanggal}T12:00:00+07:00`));
}

const POLA_HARI_MULAI = /\b(?:mulai|pas|hari)\s+(?:hari\s+)?(senin|selasa|rabu|kamis|jumat|sabtu|minggu)\b/;
const WAKTU_RELATIF = String.raw`(?:besok|lusa|minggu depan|pekan depan|bulan depan|senin|selasa|rabu|kamis|jumat|sabtu|minggu|tanggal\s+\d{1,2})`;
// "sampai besok", "hingga minggu depan", "minggu depan aku mulai lagi" = tanggal akhir, bukan tanggal mulai
const POLA_BATAS_AKHIR = [
  new RegExp(String.raw`\b(?:sampai|sampe|smpe|ampe|hingga)\s+(?:dengan\s+)?(?:hari\s+)?(?:${WAKTU_RELATIF}|\d{1,2})\b`, 'g'),
  new RegExp(String.raw`\b${WAKTU_RELATIF}(?:\s+\S+){0,3}?\s+(?:mulai lagi|lanjut|lanjutin|aktif lagi|balik lagi|nyala(?:in|kan)? lagi)\b`, 'g'),
];
// "besok/lusa" baru dianggap awal jeda kalau jelas: "mulai besok" atau "besok aku cuti/mudik/berangkat/opname"
const POLA_BESOK_LUSA_MULAI =
  /\bmulai\s+(besok|lusa)\b|\b(besok|lusa)(?:\s+\S+){0,3}?\s+(?:cuti|mudik|libur|liburan|berangkat|opname|operasi|pergi|dinas|pulang kampung|keluar kota|ke luar kota)\b/;

/**
 * Tebak tanggal mulai di masa depan dari ucapan user: "besok", "lusa", "minggu depan" (Senin depan),
 * "bulan depan" (tanggal 1), "mulai Jumat", "tanggal 28". Null kalau tidak ada / bukan masa depan.
 */
function tebakTanggalMulaiDariTeks(teks, hariIni = tanggalHariIniISO()) {
  const t = POLA_BATAS_AKHIR.reduce((acc, pola) => acc.replaceAll(pola, ' '), String(teks || '').toLowerCase().replaceAll("jum'at", 'jumat'));
  const urutanHariIni = DAFTAR_HARI.indexOf(hariLokal(new Date(`${hariIni}T12:00:00+07:00`)));
  const besokLusa = t.match(POLA_BESOK_LUSA_MULAI);
  if (besokLusa) return geserTanggal(hariIni, (besokLusa[1] || besokLusa[2]) === 'lusa' ? 2 : 1);
  if (/\b(?:minggu|pekan) depan\b/.test(t)) return geserTanggal(hariIni, 7 - urutanHariIni);
  if (/\bbulan depan\b/.test(t)) {
    const [y, m] = hariIni.split('-').map(Number);
    return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  }
  const hari = t.match(POLA_HARI_MULAI)?.[1];
  if (hari) {
    const selisih = (DAFTAR_HARI.indexOf(hari) - urutanHariIni + 7) % 7;
    return selisih === 0 ? null : geserTanggal(hariIni, selisih);
  }
  const tgl = Number(t.match(/\btanggal\s+(\d{1,2})\b/)?.[1]);
  if (tgl >= 1 && tgl <= 31) {
    const [y, m, d] = hariIni.split('-').map(Number);
    if (tgl === d) return null;
    if (tgl > d) return `${y}-${String(m).padStart(2, '0')}-${String(tgl).padStart(2, '0')}`;
    return m === 12 ? `${y + 1}-01-${String(tgl).padStart(2, '0')}` : `${y}-${String(m + 1).padStart(2, '0')}-${String(tgl).padStart(2, '0')}`;
  }
  return null;
}

/**
 * Patokan tanggal untuk AI (model tanpa reasoning sering salah menghitung "minggu depan").
 */
function patokanTanggal(hariIni = tanggalHariIniISO()) {
  const urutan = DAFTAR_HARI.indexOf(hariLokal(new Date(`${hariIni}T12:00:00+07:00`)));
  return `besok ${geserTanggal(hariIni, 1)}, lusa ${geserTanggal(hariIni, 2)}, Senin depan (awal minggu depan) ${geserTanggal(hariIni, 7 - urutan)}`;
}

function tanggalValid(tanggal) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(tanggal)) && geserTanggal('2000-01-01', selisihHariISO('2000-01-01', tanggal)) === tanggal;
}

/**
 * "2026-12-25" -> "Jumat, 25 Des"
 */
function hariTanggalTampil(tanggal) {
  const hari = hariLokal(new Date(`${tanggal}T12:00:00+07:00`));
  return `${hari[0].toUpperCase()}${hari.slice(1)}, ${formatTanggalTampil(tanggal)}`;
}

/**
 * Kapan pengingat berikutnya benar-benar datang, misal "Jumat, 25 Des jam 06:00 (lusa)". Dihitung di kode karena AI
 * sering salah menebak harinya. Teks kosong kalau tidak ada jadwal.
 */
function pengingatBerikutnya(jadwals, zona = 'WIB', sekarang = new Date()) {
  for (let i = 0; i <= 7; i++) {
    const hari = new Date(sekarang.getTime() + i * 24 * 60 * 60 * 1000);
    const tanggal = tanggalISO(hari, zona);
    const namaHari = hariLokal(hari, zona);
    const jam = (jadwals || [])
      .filter((j) => cocokHari(j.hari_pola, namaHari) && j.terakhir_terkirim !== tanggal)
      .map((j) => j.jam_wib)
      .sort()[0];
    if (jam) {
      const sebutan = ['hari ini', 'besok', 'lusa'][i];
      return `${hariTanggalTampil(tanggal)} jam ${jam}${sebutan ? ` (${sebutan})` : ''}`;
    }
  }
  return '';
}

module.exports = {
  geserTanggal,
  tanggalValid,
  hariTanggalTampil,
  pengingatBerikutnya,
  ZONA_WAKTU,
  ZONA_INDONESIA,
  DAFTAR_ZONA,
  DAFTAR_HARI,
  normalisasiZona,
  zonaUser,
  tebakZonaDariDomisili,
  tanggalISO,
  tanggalHariIniISO,
  tanggalMundurISO,
  selisihHariISO,
  jamMenitLokal,
  jamMenitWIB,
  hariLokal,
  hariWIB,
  formatWaktuLokal,
  formatWaktuWIB,
  geserMenit,
  normalisasiJam,
  normalisasiHariPola,
  cocokHari,
  hariPolaKeTeks,
  formatTanggalTampil,
  tebakTanggalMulaiDariTeks,
  patokanTanggal,
};
