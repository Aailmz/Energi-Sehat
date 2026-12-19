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
 * Normalisasi string jam ke format "HH:MM" atau null jika tidak valid.
 */
function normalisasiJam(jam) {
  const m = String(jam || '').trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/**
 * Cek apakah sebuah jadwal cocok dengan hari ini.
 * hariPola: "setiap_hari" | "hari_kerja" | "akhir_pekan" | "senin,rabu,jumat"
 */
function cocokHari(hariPola, namaHari) {
  const pola = String(hariPola || 'setiap_hari').toLowerCase().trim();
  const hari = String(namaHari || '').toLowerCase().trim();
  if (!pola || pola === 'setiap_hari' || pola === 'harian' || pola === 'semua') return true;
  if (pola === 'hari_kerja' || pola === 'weekday') {
    return ['senin', 'selasa', 'rabu', 'kamis', 'jumat'].includes(hari);
  }
  if (pola === 'akhir_pekan' || pola === 'weekend') {
    return ['sabtu', 'minggu'].includes(hari);
  }
  const daftar = pola.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  return daftar.includes(hari);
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
  cocokHari,
};
