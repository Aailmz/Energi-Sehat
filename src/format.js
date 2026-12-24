/**
 * Bentuk pesan di layar HP: paragraf maksimal kira-kira 3 baris, dan pertanyaan tertutup memakai pilihan bernomor.
 */

// Satu baris bubble WhatsApp di HP memuat kira-kira 38 karakter
const MAKS_KARAKTER_PARAGRAF = 115;
const POLA_BARIS_DAFTAR = /^(?:[-•*]|\d+[.)])\s+/;
// Kalimat + emoji yang menempel di belakangnya ("Mantap! 🎉") dihitung satu kesatuan. Emoji yang disusul huruf besar
// ("bentar lagi 😄 Targetnya tetap") juga dianggap akhir kalimat karena di chat sering menggantikan titik.
const EMOJI = '\\p{Extended_Pictographic}[\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\u200D\\uFE0F]*';
const POLA_KALIMAT = new RegExp(`.+?(?:(?<!\\b(?:dr|drg|prof|no|jl|min|maks|s\\.d))[.!?]+["')*_]*(?:\\s*${EMOJI})*(?=\\s|$)|${EMOJI}(?=\\s+[*_]?\\p{Lu})|$)`, 'gsu');

// Kalimat tunggal yang kepanjangan dipenggal di kata sambungnya: "..., jadi ..." -> "... . Jadi ..."
const POLA_SAMBUNGAN = /,\s+(?=(?:jadi|tapi|terus|makanya|soalnya|karena)\s)/i;
function penggalKalimat(kalimat, maks) {
  if (kalimat.length <= maks) return [kalimat];
  const potongan = kalimat.split(POLA_SAMBUNGAN);
  return potongan.map((p, i) => `${i ? p[0].toUpperCase() + p.slice(1) : p}${i < potongan.length - 1 ? '.' : ''}`);
}

const tebalBelumDitutup = (teks) => (teks.match(/\*/g) || []).length % 2 === 1;

function pecahSatuParagraf(paragraf, maks) {
  if (paragraf.length <= maks || paragraf.split('\n').some((b) => POLA_BARIS_DAFTAR.test(b.trim()))) return [paragraf];
  const hasil = [];
  for (const kalimat of (paragraf.match(POLA_KALIMAT) || [paragraf]).map((k) => k.trim()).filter(Boolean).flatMap((k) => penggalKalimat(k, maks))) {
    const terakhir = hasil[hasil.length - 1];
    if (terakhir && (terakhir.length + kalimat.length + 1 <= maks || tebalBelumDitutup(terakhir))) {
      hasil[hasil.length - 1] = `${terakhir} ${kalimat}`;
    } else {
      hasil.push(kalimat);
    }
  }
  return hasil;
}

/**
 * Pecah paragraf yang lebih dari 3 baris HP di batas kalimat. Daftar poin dan kalimat tunggal yang panjang dibiarkan utuh.
 */
function pendekkanParagraf(teks, maks = MAKS_KARAKTER_PARAGRAF) {
  return String(teks || '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .flatMap((p) => pecahSatuParagraf(p, maks))
    .join('\n\n');
}

const POLA_BALASAN_ANGKA = /^(?:(?:yang|no\.?|nomor|pilih|opsi)\s*)?([1-9])\uFE0F?\u20E3?[.)]?(?:\s+(?:aja|saja|ya|deh|dong|kak))*[.!]*$/i;

/**
 * Balasan "1" diterjemahkan jadi "1. Mau" sesuai pilihan bernomor di pesan bot yang belum dibalas (terbaru dulu),
 * supaya AI dan semua pemeriksaan berbasis teks tidak perlu menebak. Tanpa pilihan yang cocok, teks dikembalikan apa adanya.
 */
function terjemahkanPilihan(teks, pesanBot = []) {
  const angka = POLA_BALASAN_ANGKA.exec(String(teks || '').trim())?.[1];
  if (!angka) return teks;
  const pilihan = (pesanBot.find((p) => /^[1-9][.)]\s/m.test(p)) || '')
    .split('\n')
    .map((b) => /^([1-9])[.)]\s+(.+)$/.exec(b.trim()))
    .filter((m) => m?.[1] === angka)
    .pop();
  return pilihan ? `${angka}. ${pilihan[2].trim()}` : teks;
}

module.exports = { MAKS_KARAKTER_PARAGRAF, POLA_BARIS_DAFTAR, pendekkanParagraf, terjemahkanPilihan };
