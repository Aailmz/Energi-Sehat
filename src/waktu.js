// Semua perhitungan tanggal & jam memakai WIB (Asia/Jakarta), bukan UTC.
const ZONA_WAKTU = 'Asia/Jakarta';

const fmtTanggal = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_WAKTU,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const fmtJamMenit = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONA_WAKTU,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const fmtHariEn = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONA_WAKTU,
  weekday: 'short',
});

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

function tanggalISO(date = new Date()) {
  return fmtTanggal.format(date);
}

function tanggalHariIniISO() {
  return tanggalISO(new Date());
}

function tanggalMundurISO(jumlahHari, dari = new Date()) {
  return tanggalISO(new Date(dari.getTime() - jumlahHari * 24 * 60 * 60 * 1000));
}

function selisihHariISO(awalISO, akhirISO) {
  const [ya, ma, da] = awalISO.split('-').map(Number);
  const [yb, mb, db] = akhirISO.split('-').map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / (24 * 60 * 60 * 1000));
}

function jamMenitWIB(date = new Date()) {
  return fmtJamMenit.format(date);
}

function hariWIB(date = new Date()) {
  const en = fmtHariEn.format(date);
  return MAP_HARI[en] || 'senin';
}

function formatWaktuWIB(date = new Date()) {
  return `${hariWIB(date)}, ${tanggalISO(date)} ${jamMenitWIB(date)} WIB`;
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

module.exports = {
  ZONA_WAKTU,
  DAFTAR_HARI,
  tanggalISO,
  tanggalHariIniISO,
  tanggalMundurISO,
  selisihHariISO,
  jamMenitWIB,
  hariWIB,
  formatWaktuWIB,
  normalisasiJam,
  normalisasiHariPola,
  cocokHari,
  hariPolaKeTeks,
  formatTanggalTampil,
};
