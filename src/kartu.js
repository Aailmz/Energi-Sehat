const { hariPolaKeTeks, zonaUser } = require('./waktu');

const MAKS_PANJANG_POIN = 90;

/**
 * Ambil inti satu bagian rencana untuk kartu: kalimat pertama saja ("Capek? 5 menit aja" tetap utuh), dipotong di batas kata kalau masih kepanjangan.
 * Versi lengkapnya tetap tersimpan di rencana dan dijelaskan kalau user minta.
 */
function poin(nilai) {
  const utuh = String(nilai ?? '').replaceAll(/\s+/g, ' ').trim();
  const kalimat = (/^.*?[.!](?=\s|$)/.exec(utuh)?.[0] || utuh).replace(/[.;,]+$/, '');
  if (kalimat.length <= MAKS_PANJANG_POIN) return kalimat;
  return `${kalimat.slice(0, MAKS_PANJANG_POIN).replace(/[\s,;]+\S*$/, '')}...`;
}

const baris = (awalan, nilai) => {
  const isi = poin(nilai);
  return isi ? `${awalan} ${isi}` : null;
};

/**
 * Kartu rencana singkat yang dikirim otomatis setelah rencana disepakati. Isinya poin saja;
 * alasan, manfaat, dan teknik dijelaskan Esti kalau diminta.
 */
function buatKartuRencana(user, jadwals = []) {
  const plan = user?.plan || {};
  const detail = plan.detail_program || {};
  const nama = poin(user?.profil?.panggilan || user?.nama);
  const zona = zonaUser(user);

  const pengingat = jadwals.slice(0, 8).map((j) => `⏰ ${j.jam_wib} ${zona}, ${hariPolaKeTeks(j.hari_pola)}: ${poin(j.nama_rutinitas)}`);

  return [
    `📋 *Rencana${nama ? ` ${nama}` : ''}*`,
    [baris('🎯', detail.fokus_utama || plan.ringkasan_plan), ...pengingat, baris('🛟 *Plan B:*', detail.plan_b), baris('⚠️', plan.catatan_keamanan)]
      .filter(Boolean)
      .join('\n'),
    'Udah jalan? Kabarin aku lewat teks, foto, atau voice note 💬',
  ].join('\n\n');
}

module.exports = { buatKartuRencana };
