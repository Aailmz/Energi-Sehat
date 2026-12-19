const fs = require('fs');
const qrcode = require('qrcode-terminal');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
} = require('@whiskeysockets/baileys');
const config = require('./config');
const { ekstrakTeksPesan, deteksiMedia } = require('./media');

function buatLoggerSenyap() {
  const noop = () => {};
  const logger = { level: 'silent', trace: noop, debug: noop, info: noop, warn: noop, error: noop, fatal: noop };
  logger.child = () => logger;
  return logger;
}

function jidDiizinkan(jid) {
  if (!config.whitelistJids || config.whitelistJids.length === 0) return true;
  const nomor = jid.split('@')[0];
  return config.whitelistJids.some((w) => w === jid || w.replace(/\D/g, '') === nomor);
}

function buatKoneksiWa({ mediaHandler, onPesanSiap }) {
  let sock = null;
  let sedangTutup = false;

  // Buffer debounce pesan beruntun per JID
  const antrean = new Map();

  async function kirimPesan(jid, teks) {
    if (!sock) throw new Error('Koneksi WhatsApp belum siap.');
    await sock.sendMessage(jid, { text: teks });
  }

  async function setMengetik(jid, aktif) {
    if (!sock) return;
    try {
      await sock.sendPresenceUpdate(aktif ? 'composing' : 'paused', jid);
    } catch {
      // abaikan error presence
    }
  }

  function jadwalkanProsesAntrean(jid) {
    const item = antrean.get(jid);
    if (!item) return;
    if (item.timer) clearTimeout(item.timer);

    item.timer = setTimeout(async () => {
      const paket = antrean.get(jid);
      antrean.delete(jid);
      if (!paket || paket.bagian.length === 0) return;

      const teksGabungan = paket.bagian.join('\n\n').trim();
      if (!teksGabungan) return;

      await setMengetik(jid, true);
      try {
        const balasan = await onPesanSiap({
          jid,
          teks: teksGabungan,
          namaPengirim: paket.namaPengirim,
          sumber: paket.sumber,
        });
        const daftarPesan = (balasan || []).filter(Boolean);
        for (let i = 0; i < daftarPesan.length; i++) {
          if (i > 0) {
            await setMengetik(jid, true);
            const jedaKetik = Math.min(1300, Math.max(650, daftarPesan[i].length * 8));
            await new Promise((r) => setTimeout(r, jedaKetik));
          }
          await kirimPesan(jid, daftarPesan[i]);
        }
      } catch (err) {
        console.error(`❌ Gagal memproses pesan dari ${jid}:`, err.message);
        try {
          await kirimPesan(jid, 'Maaf, terjadi kendala saat memproses pesanmu. Coba kirim ulang sebentar lagi ya.');
        } catch {
          // abaikan
        }
      } finally {
        await setMengetik(jid, false);
      }
    }, config.chat.jedaBalasMs);
  }

  async function tanganiPesanMasuk(msg) {
    if (!msg.message || msg.key.fromMe) return;

    const jid = msg.key.remoteJid;
    // MVP: Full 1-on-1 saja (abaikan grup dan status)
    if (!jid || jid.endsWith('@g.us') || jid === 'status@broadcast') return;
    if (!jidDiizinkan(jid)) return;

    const namaPengirim = msg.pushName || null;
    const teks = ekstrakTeksPesan(msg.message);
    const infoMedia = deteksiMedia(msg.message);

    if (!teks && !infoMedia) return;

    let kontenSiap = teks;
    let sumber = 'teks';

    if (infoMedia) {
      await setMengetik(jid, true);
      try {
        const buffer = await mediaHandler.unduhBuffer(msg, infoMedia);

        if (infoMedia.tipe === 'voice') {
          sumber = 'voice';
          const transkrip = await mediaHandler.transkripVoiceNote(buffer, infoMedia.mimetype);
          kontenSiap = `[Voice Note ditranskrip]: ${transkrip}`;
        } else if (infoMedia.tipe === 'foto') {
          sumber = 'foto';
          const hasilFoto = await mediaHandler.bacaFotoKesehatan(buffer, infoMedia.mimetype, infoMedia.caption);
          kontenSiap = [
            infoMedia.caption ? `[User mengirim foto dengan caption: "${infoMedia.caption}"]` : '[User mengirim foto]',
            `Hasil analisis foto:\n${hasilFoto}`,
          ].join('\n');
        }
      } catch (err) {
        console.error(`❌ Gagal proses media (${infoMedia.tipe}) dari ${jid}:`, err.message);
        await setMengetik(jid, false);
        await kirimPesan(jid, `Maaf, aku gagal membaca ${infoMedia.tipe === 'voice' ? 'voice note' : 'foto'} barusan (${err.message}). Boleh coba kirim ulang?`);
        return;
      }
    }

    if (!antrean.has(jid)) {
      antrean.set(jid, { bagian: [], namaPengirim, sumber, timer: null });
    }
    const paket = antrean.get(jid);
    paket.bagian.push(kontenSiap);
    if (namaPengirim) paket.namaPengirim = namaPengirim;
    if (sumber !== 'teks') paket.sumber = sumber;

    jadwalkanProsesAntrean(jid);
  }

  async function hubungkan() {
    fs.mkdirSync(config.dirAuth, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(config.dirAuth);
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
      version,
      auth: state,
      logger: buatLoggerSenyap(),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        console.log(`\n📱 Scan QR WhatsApp untuk ${config.botName}:`);
        qrcode.generate(qr, { small: true });
      }
      if (connection === 'open') {
        console.log(`✅ WhatsApp terhubung sebagai ${config.botName}!`);
      }
      if (connection === 'close' && !sedangTutup) {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const harusReconnect = statusCode !== DisconnectReason.loggedOut;
        console.log(`⚠️ Koneksi WA terputus (kode ${statusCode}). Reconnect: ${harusReconnect}`);
        if (harusReconnect) {
          setTimeout(() => hubungkan(), 3000);
        } else {
          console.log('❌ Sesi WhatsApp logged out. Hapus folder auth_session lalu jalankan ulang untuk scan QR baru.');
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      for (const msg of messages) {
        await tanganiPesanMasuk(msg);
      }
    });
  }

  function tutup() {
    sedangTutup = true;
    for (const item of antrean.values()) {
      if (item.timer) clearTimeout(item.timer);
    }
    antrean.clear();
    if (sock) {
      try {
        sock.end();
      } catch {
        // abaikan
      }
    }
  }

  return {
    hubungkan,
    kirimPesan,
    tutup,
  };
}

module.exports = { buatKoneksiWa };
