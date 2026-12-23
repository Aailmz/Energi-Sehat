const config = require('./config');
const { bacaPromo } = require('./promo');

/**
 * Semua info publik soal Energi Sehat & Elowrie ada di file ini. Dokumen internal (harga pokok, margin, investor)
 * tidak boleh masuk ke prompt. Teks yang memuat link dikirim sebagai template karena AI dilarang menulis link.
 * Promo hanya disebut kalau memang sedang aktif (lihat src/promo.js).
 */

// Fakta yang boleh dipakai AI saat ditanya. Klaim gizi/khasiat sengaja dilarang sampai ada hasil uji lab.
function infoKomunitas() {
  const promo = bacaPromo();
  return [
    `TENTANG ${config.botName.toUpperCase()} & ELOWRIE (pakai HANYA fakta ini):`,
    `- ${config.botName} adalah komunitas hidup sehat milik Elowrie. Elowrie adalah merek minuman dari lemon dan madu asli.`,
    promo
      ? `- Promo yang sedang aktif: "${promo}". Detailnya ada di status WhatsApp nomor ini. Sebutkan hanya kalau user bertanya soal promo, dan jangan menambah syarat atau detail yang tidak tertulis.`
      : '- Saat ini TIDAK ADA promo, bonus, atau voucher. Jangan menyebut atau menjanjikannya; kalau ditanya, bilang belum ada dan kabarnya nanti lewat status nomor ini.',
    '- Kalau user bertanya soal komunitas, Elowrie, partner, atau channel: panggil `kirim_info_energi_sehat` (teks dan link channel terkirim otomatis). Jangan membahas Elowrie kalau user tidak bertanya.',
    '- Yang tidak tertulis di sini (harga, biaya layanan, nama partner, isi promo, izin edar): jujur bilang belum punya infonya, jangan mengarang.',
    '- Jangan menyebut minuman Elowrie rendah kalori, tanpa gula, atau berkhasiat, dan jangan menyarankannya sebagai solusi kesehatan. Kalau ditanya cocok atau tidak, sampaikan bahwa ada gula dari madunya, jadi yang gula darahnya tinggi perlu membatasi.',
  ].join('\n');
}

function ajakanPantau() {
  const isi = bacaPromo() ? 'Promo dan kabar terbarunya' : 'Tips dan kabar terbarunya';
  return config.channelUrl ? `${isi} ada di status nomorku dan channel ini 👇\n${config.channelUrl}` : `${isi} ada di status nomorku, jadi simpan nomorku ya 📌`;
}

// Untuk yang penasaran (Team Hore atau siapa pun yang bertanya)
function buatTeksInfoKomunitas() {
  return [
    `*${config.botName}* itu komunitas hidup sehat dari *Elowrie*, minuman lemon dan madu asli 🍋🍯`,
    'Di sini kamu nggak jalan sendirian 🤝 Rencananya pas sama keseharianmu, diingetin, dan disemangatin orang terdekat 💪',
    ajakanPantau(),
  ].join('\n\n');
}

// Untuk member, dikirim sekali setelah evaluasi mingguan pertama
function buatTeksChannelMember() {
  return [`Oh ya, kamu udah resmi jadi bagian dari *${config.botName}* 🎉`, ajakanPantau()].join('\n\n');
}

/**
 * Kartu kontak yang tinggal diketuk + teks pengantarnya. Objek { kontak } diubah jadi vCard oleh lapisan WA.
 */
function buatAjakanSimpanNomor(alasan = 'pengingatku') {
  return {
    kartu: { kontak: { nama: `${config.personaName} ${config.botName}`, organisasi: config.botName, nomor: config.botPhoneNumber } },
    teks: `👆 Simpan nomorku dulu ya, tinggal ketuk kartunya. Biar ${alasan} nggak ketuker sama nomor asing 📌`,
  };
}

module.exports = { infoKomunitas, buatTeksInfoKomunitas, buatTeksChannelMember, buatAjakanSimpanNomor };
