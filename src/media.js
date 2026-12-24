const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const config = require('./config');

let sharp = null;
try {
  sharp = require('sharp');
} catch {
  // opsional; jika tidak tersedia, kirim gambar apa adanya
}

function normalisasiKontenPesan(message) {
  if (!message) return null;
  let m = message;
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  return m;
}

/**
 * Ambil teks pesan yang sedang dibalas (fitur reply/quote WA) agar AI tahu konteksnya.
 */
function ekstrakKutipan(rawMessage, maksKarakter = 200) {
  const m = normalisasiKontenPesan(rawMessage);
  if (!m) return '';
  const konteks =
    m.extendedTextMessage?.contextInfo ||
    m.imageMessage?.contextInfo ||
    m.audioMessage?.contextInfo ||
    m.stickerMessage?.contextInfo ||
    null;
  const quoted = konteks?.quotedMessage;
  if (!quoted) return '';
  let teks = ekstrakTeksPesan(quoted);
  if (!teks && quoted.audioMessage) teks = '[voice note]';
  if (!teks && quoted.imageMessage) teks = '[foto]';
  const satuBaris = String(teks || '').replace(/\s+/g, ' ').trim();
  return satuBaris.length > maksKarakter ? `${satuBaris.slice(0, maksKarakter)}…` : satuBaris;
}

function ekstrakTeksPesan(rawMessage) {
  const m = normalisasiKontenPesan(rawMessage);
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

function deteksiMedia(rawMessage) {
  const m = normalisasiKontenPesan(rawMessage);
  if (!m) return null;

  if (m.audioMessage) {
    return {
      tipe: 'voice',
      mimetype: m.audioMessage.mimetype || 'audio/ogg',
      ukuran: Number(m.audioMessage.fileLength) || 0,
      durasiDetik: Number(m.audioMessage.seconds) || 0,
      caption: '',
    };
  }
  if (m.imageMessage) {
    return {
      tipe: 'foto',
      mimetype: m.imageMessage.mimetype || 'image/jpeg',
      ukuran: Number(m.imageMessage.fileLength) || 0,
      caption: (m.imageMessage.caption || '').trim(),
    };
  }
  if (m.stickerMessage) {
    return { tipe: 'stiker', mimetype: m.stickerMessage.mimetype || 'image/webp', ukuran: 0, caption: '' };
  }
  if (m.documentMessage) {
    const mimetype = m.documentMessage.mimetype || 'application/octet-stream';
    return {
      // Gambar yang dikirim sebagai dokumen (kualitas asli) tetap dibaca seperti foto
      tipe: mimetype.startsWith('image/') ? 'foto' : 'dokumen',
      mimetype,
      ukuran: Number(m.documentMessage.fileLength) || 0,
      caption: (m.documentMessage.caption || '').trim(),
    };
  }
  return null;
}

function formatAudioDariMime(mimetype) {
  const mime = String(mimetype || 'audio/ogg').split(';')[0].trim().toLowerCase();
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'm4a';
  if (mime.includes('webm')) return 'webm';
  return 'ogg';
}

function buatMediaHandler(llm, { downloader = downloadMediaMessage, maxBytes = config.chat.maxFileBytes } = {}) {
  function errorTerlaluBesar() {
    const err = new Error(`Ukuran file terlalu besar (maksimal ${Math.round(maxBytes / 1024 / 1024)} MB).`);
    err.kode = 'FILE_TERLALU_BESAR';
    return err;
  }

  async function unduhBuffer(waMsg, info) {
    if (info.ukuran && info.ukuran > maxBytes) throw errorTerlaluBesar();
    const buffer = await downloader(waMsg, 'buffer', {});
    if (!buffer || buffer.length === 0) {
      throw new Error('Gagal mengunduh media dari WhatsApp.');
    }
    if (buffer.length > maxBytes) throw errorTerlaluBesar();
    return buffer;
  }

  /**
   * Transkrip Voice Note ke teks memakai model multimodal (default: Gemini Flash via Sumopod).
   */
  async function transkripVoiceNote(buffer, mimetype = 'audio/ogg') {
    const base64 = buffer.toString('base64');
    const format = formatAudioDariMime(mimetype);
    const mimeClean = String(mimetype || 'audio/ogg').split(';')[0].trim();

    const instruksi =
      'Transkrip isi audio voice note ini ke dalam teks bahasa Indonesia (atau bahasa daerah/Inggris sesuai yang diucapkan) secara akurat dan apa adanya. ' +
      'Jangan menambahkan komentar, pembuka, atau penutup. Tulis HANYA hasil transkripnya. ' +
      'Jika audio tidak terdengar jelas atau kosong, tulis "[audio tidak jelas]".';

    // Coba format OpenAI input_audio (didukung banyak gateway termasuk Sumopod -> Gemini)
    try {
      const completion = await llm.panggilChat({
        tier: 'media',
        temperature: 0.1,
        maxTokens: 1500,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: instruksi },
              {
                type: 'input_audio',
                input_audio: {
                  data: base64,
                  format,
                },
              },
            ],
          },
        ],
      });
      const teks = completion.choices?.[0]?.message?.content?.trim();
      if (teks) return teks;
    } catch (errInputAudio) {
      // Fallback: format data URL (beberapa gateway OpenAI-compatible untuk Gemini menerima image_url / file data URI)
      try {
        const completion = await llm.panggilChat({
          tier: 'media',
          temperature: 0.1,
          maxTokens: 1500,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: instruksi },
                {
                  type: 'image_url',
                  image_url: { url: `data:${mimeClean};base64,${base64}` },
                },
              ],
            },
          ],
        });
        const teks = completion.choices?.[0]?.message?.content?.trim();
        if (teks) return teks;
      } catch {
        throw errInputAudio;
      }
    }

    return '[audio tidak jelas]';
  }

  /**
   * Analisis foto kesehatan: makanan (estimasi kalori & makro), layar alat tensi/timbangan/glukometer, atau screenshot olahraga.
   */
  async function bacaFotoKesehatan(buffer, mimetype = 'image/jpeg', caption = '') {
    let data = buffer;
    let mime = String(mimetype || 'image/jpeg').split(';')[0].trim();

    if (sharp) {
      try {
        data = await sharp(buffer)
          .rotate()
          .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 82 })
          .toBuffer();
        mime = 'image/jpeg';
      } catch {
        // pakai gambar asli
      }
    }

    const promptVision = [
      'Kamu menganalisis foto untuk asisten pendamping hidup sehat.',
      'Identifikasi jenis foto dan ekstrak informasinya secara ringkas dan akurat dalam bahasa Indonesia:',
      '1. Jika FOTO MAKANAN/MINUMAN: sebutkan daftar menu yang terlihat, perkiraan porsi, estimasi total kalori (kkal), dan perkiraan makro (karbo, protein, lemak). Tegaskan bahwa ini estimasi visual.',
      '2. Jika FOTO ALAT KESEHATAN (tensi, timbangan, glukometer/gula darah): tulis angka persis yang terbaca (misal sistolik/diastolik/nadi, berat kg, gula mg/dL). Jangan menebak angka yang buram; tulis [tidak jelas].',
      '3. Jika SCREENSHOT OLAHRAGA (Strava, smartwatch, treadmill, dll): tulis jenis olahraga, durasi, jarak, kalori terbakar, atau detak jantung yang terlihat.',
      '4. Jika poster promo atau pengumuman: salin isi pentingnya apa adanya (penawaran, syarat, tanggal berlaku), jangan menambah apa pun.',
      '5. Jika foto lain: jelaskan singkat apa yang terlihat.',
      caption ? `Catatan dari user: "${caption}"` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const completion = await llm.panggilChat({
      tier: 'media',
      temperature: 0.2,
      maxTokens: 1000,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: promptVision },
            {
              type: 'image_url',
              image_url: { url: `data:${mime};base64,${data.toString('base64')}` },
            },
          ],
        },
      ],
    });

    return completion.choices?.[0]?.message?.content?.trim() || '[foto tidak terbaca]';
  }

  return {
    unduhBuffer,
    transkripVoiceNote,
    bacaFotoKesehatan,
  };
}

module.exports = {
  normalisasiKontenPesan,
  ekstrakTeksPesan,
  ekstrakKutipan,
  deteksiMedia,
  buatMediaHandler,
};
