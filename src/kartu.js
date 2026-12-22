const { hariPolaKeTeks, zonaUser } = require('./waktu');

const MAKS_PANJANG_BAGIAN = 400;

function teksBersih(nilai) {
  const teks = String(nilai ?? '').replaceAll(/\s+/g, ' ').trim();
  return teks.length > MAKS_PANJANG_BAGIAN ? `${teks.slice(0, MAKS_PANJANG_BAGIAN - 3).trim()}...` : teks;
}

function bagian(judul, isi) {
  const teks = teksBersih(isi);
  return teks ? `*${judul}:* ${teks}` : null;
}

function bagianDaftar(judul, daftar) {
  const item = (Array.isArray(daftar) ? daftar : []).map(teksBersih).filter(Boolean).slice(0, 6);
  return item.length ? `*${judul}:*\n${item.map((i) => `- ${i}`).join('\n')}` : null;
}

function sapaanKartu(user) {
  const p = user?.profil || {};
  return teksBersih(p.panggilan || user?.nama || '');
}

/**
 * Kartu ringkasan rencana yang dikirim otomatis setelah rencana disepakati.
 * Satu pesan utuh supaya gampang disimpan, di-pin, atau diteruskan.
 */
function buatKartuRencana(user, jadwals = []) {
  const plan = user?.plan || {};
  const detail = plan.detail_program || {};
  const nama = sapaanKartu(user);
  const zona = zonaUser(user);

  const pengingat = jadwals
    .slice(0, 8)
    .map((j) => `- ${j.jam_wib} ${zona}, ${hariPolaKeTeks(j.hari_pola)}: ${teksBersih(j.nama_rutinitas)}`);

  const isi = [
    `📋 *Rencana${nama ? ` ${nama}` : ''}*`,
    bagian('Fokus', detail.fokus_utama || plan.ringkasan_plan),
    detail.fokus_utama ? bagian('Ringkasnya', plan.ringkasan_plan) : null,
    bagian('Langkahnya', detail.takaran_dan_langkah),
    bagian('Tipsnya', detail.teknik_dan_panduan),
    bagian('Plan B', detail.plan_b),
    bagianDaftar('Kebiasaan pendukung', plan.kebiasaan_pendukung),
    bagian('Perhatikan', plan.catatan_keamanan),
    pengingat.length ? `⏰ *Pengingat:*\n${pengingat.join('\n')}` : null,
    '*Cara pakainya:* cukup balas kabar singkat kapan aja, boleh teks, foto makanan, atau voice note. Mau ganti jam, rehat dulu, atau ubah rencana, bilang aja.',
  ];
  return isi.filter(Boolean).join('\n\n');
}

module.exports = { buatKartuRencana };
