const fs = require('fs');
const config = require('./config');
const { tanggalHariIniISO } = require('./waktu');

/**
 * Promo aktif, diisi manual di file teks (default data/promo.txt) dan dibaca ulang setiap kali dipakai, jadi tidak perlu restart.
 * Baris berawalan "#" diabaikan. Baris "sampai: 2026-12-31" (opsional) mematikan promo otomatis setelah tanggal itu.
 * File kosong atau tidak ada = tidak ada promo, dan Esti tidak menyebut promo sama sekali.
 */
function bacaPromo(hariIni = tanggalHariIniISO()) {
  let isi;
  try {
    isi = fs.readFileSync(config.filePromo, 'utf8');
  } catch {
    return null;
  }
  const teks = [];
  for (const baris of isi.replace(/^\uFEFF/, '').split(/\r?\n/).map((b) => b.trim())) {
    if (!baris || baris.startsWith('#')) continue;
    const sampai = /^sampai\s*:\s*(.*)$/i.exec(baris);
    if (!sampai) {
      teks.push(baris);
      continue;
    }
    // Tanggal yang salah tulis dianggap sudah lewat: lebih baik diam daripada menjanjikan promo basi
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sampai[1]) || sampai[1] < hariIni) return null;
  }
  return teks.join(' ').trim() || null;
}

const PEMBUKA_PROMO = ['🎁 Oh ya, lagi ada', '✨ Eh, jangan kelewat ya, lagi ada', '🎉 Kabar baik, lagi ada'];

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

module.exports = { bacaPromo, buatTeksPromoPenutup };
