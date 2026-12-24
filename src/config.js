require('dotenv').config();
const path = require('path');

function parseList(val) {
  return String(val || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// "10:00-19:00" -> ['10:00', '19:00']; kosong atau salah tulis -> null (fitur mati)
function parseRentangJam(val) {
  const m = /^\s*([01]\d|2[0-3]):([0-5]\d)\s*-\s*([01]\d|2[0-3]):([0-5]\d)\s*$/.exec(String(val || ''));
  const rentang = m && [`${m[1]}:${m[2]}`, `${m[3]}:${m[4]}`];
  return rentang && rentang[0] < rentang[1] ? rentang : null;
}

const config = {
  // Nama program/brand (dipakai di sapaan pembuka, undangan Team Hore, dan rekap)
  botName: (process.env.BOT_NAME || 'Energi Sehat').trim(),
  // Nama persona pendamping (hanya disebut di sapaan pembuka)
  personaName: (process.env.BOT_PERSONA_NAME || 'Vita').trim(),
  botPhoneNumber: String(process.env.BOT_PHONE_NUMBER || '').replace(/\D/g, ''),
  // Channel WhatsApp komunitas (kosongkan CHANNEL_URL= di .env untuk mematikan)
  channelUrl: (process.env.CHANNEL_URL ?? 'https://whatsapp.com/channel/0029VbEeIgd8fewlcf9GAH3t').trim(),

  // Promo diisi manual di file teks ini (lihat src/promo.js). Video note sambutan dikirim sekali kalau filenya ada.
  filePromo: process.env.FILE_PROMO || path.join(__dirname, '..', 'data', 'promo.txt'),
  videoSambutan: process.env.VIDEO_SAMBUTAN || path.join(__dirname, '..', 'data', 'video-sambutan.mp4'),

  ai: {
    apiKey: process.env.AI_API_KEY || '',
    baseURL: process.env.AI_BASE_URL || 'https://ai.sumopod.com/v1',
    modelSmart: process.env.AI_MODEL_SMART || process.env.AI_MODEL || 'deepseek-reasoner',
    modelCheap: process.env.AI_MODEL_CHEAP || process.env.AI_MODEL || 'deepseek-chat',
    modelMedia: process.env.AI_MODEL_MEDIA || 'gemini-2.5-flash',
    // reasoning_effort per tier (kosong = tidak dikirim). CHEAP default "none": model reasoning seperti
    // deepseek-v4-flash bisa menghabiskan seluruh max_tokens untuk berpikir sampai jawabannya kosong.
    reasoning: {
      smart: process.env.AI_REASONING_SMART ?? '',
      cheap: process.env.AI_REASONING_CHEAP ?? 'none',
      media: process.env.AI_REASONING_MEDIA ?? '',
    },
  },

  chat: {
    jedaBalasMs: Math.max(0, Number(process.env.JEDA_BALAS_DETIK ?? 3)) * 1000,
    maxFileBytes: Math.max(1, Number(process.env.MAX_FILE_MB || 10)) * 1024 * 1024,
    maxHistory: 24,
    // User yang diam lebih dari ini tidak dikirimi pengingat & rekap lagi sampai dia membalas
    batasHariDiam: Math.max(1, Number(process.env.BATAS_HARI_DIAM || 7)),
    // Jeda acak antar pesan otomatis supaya kiriman tidak meledak bersamaan
    jedaKirimOtomatisMs: [1500, 4000],
    // Rentang jam lokal user saat Vita boleh mengajak ngobrol duluan (kosongkan JAM_INISIATIF= untuk mematikan)
    jamInisiatif: parseRentangJam(process.env.JAM_INISIATIF ?? '10:00-19:00'),
  },

  teamHore: {
    batasHariKendor: Math.max(1, Number(process.env.BATAS_HARI_KENDOR || 3)),
    cooldownAlertHari: Math.max(1, Number(process.env.COOLDOWN_ALERT_HARI || 4)),
    // Kabar kendor ke Team Hore maksimal sekian kali per masa sepi
    maksAlertKendor: Math.max(1, Number(process.env.MAKS_ALERT_KENDOR || 2)),
    jamCekKendorWib: process.env.JAM_CEK_KENDOR_WIB || '20:30',
    jamRekapMingguanWib: process.env.JAM_REKAP_MINGGUAN_WIB || '19:30',
  },

  // Nomor yang boleh mengatur promo lewat chat biasa dengan Vita (lihat src/admin.js)
  adminJids: parseList(process.env.ADMIN_JIDS),
  whitelistJids: parseList(process.env.WHITELIST_JIDS),
  dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'energi-sehat.db'),
  dirData: path.join(__dirname, '..', 'data'),
  dirAuth: path.join(__dirname, '..', 'auth_session'),
};

module.exports = config;
