const fs = require('fs');
const path = require('path');
const config = require('./config');
const { tanggalHariIniISO, tanggalValid } = require('./waktu');

/**
 * Promo disimpan di file teks (default data/promo.txt) dan dibaca ulang setiap kali dipakai, jadi tidak perlu restart.
 * Diisi lewat chat admin atau diedit langsung. Baris berawalan "#" diabaikan; "mulai: 2026-12-25" dan "sampai: 2026-12-31" opsional.
 * File kosong atau tidak ada = tidak ada promo, dan Vita tidak menyebut promo sama sekali.
 */
function bacaFile() {
  try {
    return fs.readFileSync(config.filePromo, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).map((b) => b.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Promo yang tertulis di file beserta keadaannya: AKTIF, TERJADWAL, BERAKHIR, atau TANGGAL_SALAH. Null kalau tidak ada.
 */
function bacaDetailPromo(hariIni = tanggalHariIniISO()) {
  const tanggal = { mulai: null, sampai: null };
  const teks = [];
  for (const baris of bacaFile()) {
    if (baris.startsWith('#')) continue;
    const m = /^(mulai|sampai)\s*:\s*(.*)$/i.exec(baris);
    if (m) tanggal[m[1].toLowerCase()] = m[2];
    else teks.push(baris);
  }
  if (teks.length === 0) return null;
  const { mulai, sampai } = tanggal;
  let keadaan = 'AKTIF';
  // Tanggal yang salah tulis tidak dianggap aktif: lebih baik diam daripada menjanjikan promo basi
  if ([mulai, sampai].some((t) => t !== null && !tanggalValid(t))) keadaan = 'TANGGAL_SALAH';
  else if (sampai && sampai < hariIni) keadaan = 'BERAKHIR';
  else if (mulai && mulai > hariIni) keadaan = 'TERJADWAL';
  return { teks: teks.join(' '), mulai, sampai, keadaan };
}

function bacaPromo(hariIni = tanggalHariIniISO()) {
  const promo = bacaDetailPromo(hariIni);
  return promo?.keadaan === 'AKTIF' ? promo.teks : null;
}

/**
 * Tulis promo baru (atau kosongkan kalau tanpa teks). Baris komentar yang ada di file dipertahankan.
 */
function simpanPromo({ teks = '', mulai = null, sampai = null } = {}) {
  const isi = [...bacaFile().filter((b) => b.startsWith('#')), teks && mulai ? `mulai: ${mulai}` : '', teks && sampai ? `sampai: ${sampai}` : '', teks].filter(Boolean);
  fs.mkdirSync(path.dirname(config.filePromo), { recursive: true });
  // Lewat file sementara supaya bot tidak pernah membaca promo yang baru tertulis separuh
  const sementara = `${config.filePromo}.tmp`;
  fs.writeFileSync(sementara, `${isi.join('\n')}\n`);
  fs.renameSync(sementara, config.filePromo);
}

const PEMBUKA_PROMO = ['🎁 Oh ya, lagi ada', '✨ Eh, jangan kelewat ya, lagi ada', '🎉 Kabar baik, lagi ada'];
// Supaya paragrafnya tetap muat 3 baris di layar HP
const MAKS_KARAKTER_PROMO = 80;

/**
 * Rapikan promo dari chat admin supaya pas disambung setelah "lagi ada ..." dan aman ditulis sebagai satu baris file.
 */
function rapikanTeksPromo(teks) {
  return String(teks ?? '')
    .replaceAll(/[*_~`#]/g, '')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .replace(/^(?:(?:mulai|sampai)\s*:\s*|(?:lagi\s+)?ada\s+(?=\S))+/i, '')
    .replace(/[\s.,!]+$/, '');
}

/**
 * Pesan penutup obrolan: ajak cek status WhatsApp. Tidak perlu tahu nomor sudah disimpan atau belum.
 */
function buatTeksPromoPenutup(promo, { hariIni = tanggalHariIniISO(), perluJagaGula = false } = {}) {
  return [
    `${PEMBUKA_PROMO[Number(hariIni.slice(-2)) % PEMBUKA_PROMO.length]} *${promo.replaceAll('*', '')}*`,
    'Detailnya ada di *status WA*-ku, cek sekarang ya 👀 Kalau nggak muncul, simpan dulu nomorku 📌',
    perluJagaGula ? 'Kalau promonya minuman manis, tetap jaga porsinya ya 🙏' : '',
    '_Nggak mau info promo? Balas *stop promo*._',
  ]
    .filter(Boolean)
    .join('\n\n');
}

module.exports = { MAKS_KARAKTER_PROMO, bacaPromo, bacaDetailPromo, simpanPromo, rapikanTeksPromo, buatTeksPromoPenutup };
