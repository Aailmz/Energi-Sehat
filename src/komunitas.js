const config = require('./config');

/**
 * Semua info publik soal Energi Sehat & Elowrie ada di file ini. Dokumen internal (harga pokok, margin, investor)
 * tidak boleh masuk ke prompt. Teks yang memuat link dikirim sebagai template karena AI dilarang menulis link.
 */

// Fakta yang boleh dipakai AI saat ditanya. Klaim gizi/khasiat sengaja dilarang sampai ada hasil uji lab.
const INFO_KOMUNITAS = [
  `TENTANG ${config.botName.toUpperCase()} & ELOWRIE (pakai HANYA fakta ini):`,
  `- ${config.botName} adalah komunitas hidup sehat milik Elowrie. Elowrie adalah merek minuman dari lemon dan madu asli.`,
  '- Penawaran spesial dari Elowrie dan partnernya (sarana olahraga, restoran, toko retail) nanti dibagikan lewat status nomor ini dan channel WhatsApp.',
  '- Kalau user bertanya soal komunitas, Elowrie, partner, promo, atau channel: panggil `kirim_info_energi_sehat` (teks dan link channel terkirim otomatis). Jangan membahas Elowrie kalau user tidak bertanya.',
  '- Yang tidak tertulis di sini (harga, biaya layanan, nama partner, isi promo, izin edar): jujur bilang belum punya infonya, jangan mengarang.',
  '- Jangan menyebut minuman Elowrie rendah kalori, tanpa gula, atau berkhasiat, dan jangan menyarankannya sebagai solusi kesehatan. Kalau ditanya cocok atau tidak, sampaikan bahwa ada gula dari madunya, jadi yang gula darahnya tinggi perlu membatasi.',
].join('\n');

function barisChannel() {
  return config.channelUrl ? `status nomorku dan di channel ini, ikutin sekarang biar nggak kelewat 👇\n${config.channelUrl}` : 'status nomorku, jadi pastiin nomorku udah kamu simpan ya.';
}

// Untuk yang penasaran (Team Hore atau siapa pun yang bertanya)
function buatTeksInfoKomunitas() {
  return [
    `*${config.botName}* itu komunitas hidup sehat dari *Elowrie*, minuman dari lemon dan madu asli 🍋`,
    'Tahu cara hidup sehat itu gampang. Yang susah itu jalaninnya sendirian. Makanya di sini kamu ditemenin: rencananya dibikin pas sama keseharianmu, diingetin di jam yang kamu pilih, dan orang terdekatmu ikut nyemangatin.',
    `Bonusnya, bakal ada penawaran spesial dari Elowrie dan partnernya: sarana olahraga, restoran, sampai toko retail. Infonya muncul di ${barisChannel()}`,
  ].join('\n\n');
}

// Untuk member, dikirim sekali setelah evaluasi mingguan pertama
function buatTeksChannelMember() {
  return [
    `Oh ya, karena kamu udah jadi bagian dari *${config.botName}*, ada bonusnya nih 🎁`,
    `Bakal ada penawaran spesial dari Elowrie dan partnernya buat komunitas ini: sarana olahraga, restoran, sampai toko retail. Infonya muncul di ${barisChannel()}`,
  ].join('\n\n');
}

/**
 * Ajakan simpan nomor + kartu kontak yang tinggal diketuk. Objek { kontak } diubah jadi vCard oleh lapisan WA.
 */
function buatAjakanSimpanNomor(alasan = 'pengingat dan kabar dariku') {
  return [
    `Sebelum lanjut, simpan nomorku dulu ya. Biar ${alasan} nggak ketuker sama nomor asing, dan info spesial di statusku bisa kamu lihat. Tinggal ketuk kartu di bawah ini 👇`,
    { kontak: { nama: `${config.personaName} ${config.botName}`, organisasi: config.botName, nomor: config.botPhoneNumber } },
  ];
}

module.exports = { INFO_KOMUNITAS, buatTeksInfoKomunitas, buatTeksChannelMember, buatAjakanSimpanNomor };
