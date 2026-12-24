const fs = require('fs');
const qrcode = require('qrcode-terminal');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
} = require('@whiskeysockets/baileys');
const config = require('./config');
const { ekstrakTeksPesan, deteksiMedia, ekstrakKutipan } = require('./media');
const { adalahAdmin } = require('./admin');

// WhatsApp menghapus indikator "mengetik" setelah beberapa detik, jadi perlu diperbarui selama AI berpikir
const INTERVAL_MENGETIK_MS = 8000;
const PESAN_GAGAL_UMUM = 'Maaf, ada kendala waktu memproses pesanmu barusan. Coba kirim ulang sebentar lagi ya.';

function buatLoggerSenyap() {
  const noop = () => {};
  const logger = { level: 'silent', trace: noop, debug: noop, info: noop, warn: noop, error: noop, fatal: noop };
  logger.child = () => logger;
  return logger;
}

/**
 * Tentukan JID identitas user yang stabil.
 * Baileys v7 bisa mengirim remoteJid berformat LID (@lid). Kalau nomor aslinya tersedia di remoteJidAlt,
 * pakai nomor itu agar profil user tidak terpecah dua dan link wa.me / whitelist nomor tetap cocok.
 * Mengembalikan null untuk grup, status, broadcast, dan channel.
 */
function tentukanJidIdentitas(key = {}) {
  const utama = String(key.remoteJid || '');
  if (!utama || utama.endsWith('@g.us') || utama.endsWith('@broadcast') || utama.endsWith('@newsletter')) return null;
  const alt = String(key.remoteJidAlt || '');
  const pilih = utama.endsWith('@lid') && alt.endsWith('@s.whatsapp.net') ? alt : utama;
  return jidNormalizedUser(pilih);
}

function jidDiizinkan(jidIdentitas, key = {}, whitelist = config.whitelistJids) {
  if (!whitelist || whitelist.length === 0) return true;
  const kandidat = [jidIdentitas, key.remoteJid, key.remoteJidAlt].filter(Boolean);
  return whitelist.some((w) => {
    const nomorW = w.replace(/\D/g, '');
    return kandidat.some((j) => w === j || (nomorW && j.split('@')[0].split(':')[0] === nomorW));
  });
}

/**
 * Ubah pesan keluar (teks, { kontak }, atau { videoNote: lokasi file }) jadi konten Baileys. Nomor di kartu kontak memakai nomor akun yang
 * sedang tersambung, supaya tidak salah walau BOT_PHONE_NUMBER di .env belum diperbarui.
 */
function susunKontenWa(pesan, idBot = '') {
  if (typeof pesan === 'string') return { text: pesan };
  if (pesan.videoNote) return { video: { url: pesan.videoNote }, ptv: true };
  const { nama, organisasi, nomor: nomorConfig } = pesan.kontak;
  const nomor = String(idBot).endsWith('@s.whatsapp.net') ? String(idBot).split('@')[0].split(':')[0] : nomorConfig;
  if (!nomor) return { text: `Simpan nomor ini dengan nama *${nama}* ya.` };
  const vcard = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${nama}`, `ORG:${organisasi};`, `TEL;type=CELL;type=VOICE;waid=${nomor}:+${nomor}`, 'END:VCARD'].join('\n');
  return { contacts: { displayName: nama, contacts: [{ displayName: nama, vcard }] } };
}

function buatKoneksiWa({ mediaHandler, onPesanSiap }) {
  let sock = null;
  let sedangTutup = false;

  /**
   * Antrean per JID identitas:
   * - bagian: Promise konten berurutan (VN/foto diproses paralel, tapi urutannya tetap)
   * - sedangProses: true selama AI memproses; pesan baru ditampung lalu diproses setelahnya (tidak paralel)
   */
  const antrean = new Map();

  function ambilAntrean(jid) {
    if (!antrean.has(jid)) {
      antrean.set(jid, { bagian: [], kunci: [], namaPengirim: null, balasKe: jid, timer: null, sedangProses: false });
    }
    return antrean.get(jid);
  }

  async function kirimPesan(jid, pesan) {
    if (!sock) throw new Error('Koneksi WhatsApp belum siap.');
    await sock.sendMessage(jid, susunKontenWa(pesan, sock.user?.id));
  }

  /**
   * Simpan nomor user ke kontak akun bot. Status WA hanya sampai ke orang yang nomornya ada di kontak pengirim.
   * Mengembalikan false kalau belum bisa disimpan (WA terputus, atau nomor aslinya disembunyikan).
   */
  async function simpanKontak(jid, nama) {
    if (!sock || !jid.endsWith('@s.whatsapp.net')) return false;
    await sock.addOrEditContact(jid, { fullName: nama, firstName: nama, saveOnPrimaryAddressbook: true });
    console.log(`👤 Kontak disimpan: ${nama}`);
    return true;
  }

  async function setPresence(jid, status) {
    if (!sock) return;
    try {
      await sock.sendPresenceUpdate(status, jid);
    } catch {
      // abaikan error presence
    }
  }

  function mulaiMengetik(jid) {
    setPresence(jid, 'composing');
    const interval = setInterval(() => setPresence(jid, 'composing'), INTERVAL_MENGETIK_MS);
    return () => {
      clearInterval(interval);
      setPresence(jid, 'paused');
    };
  }

  async function tandaiDibaca(kunci) {
    if (!sock || kunci.length === 0) return;
    try {
      await sock.readMessages(kunci);
    } catch {
      // abaikan error read receipt
    }
  }

  async function kirimBeruntun(jid, daftarPesan) {
    const pesan = (daftarPesan || []).filter(Boolean);
    for (let i = 0; i < pesan.length; i++) {
      if (i > 0) {
        await setPresence(jid, 'composing');
        const jedaKetik = Math.min(1300, Math.max(650, (pesan[i].length || 0) * 8));
        await new Promise((r) => setTimeout(r, jedaKetik));
      }
      try {
        await kirimPesan(jid, pesan[i]);
      } catch (err) {
        // Video sambutan cuma pelengkap: kalau gagal terkirim, balasan teksnya tetap harus sampai
        if (!pesan[i].videoNote) throw err;
        console.error(`⚠️ Video note gagal terkirim ke ${jid}:`, err.message);
      }
    }
  }

  function pesanGagalMedia(tipe, err) {
    if (err?.kode === 'FILE_TERLALU_BESAR') {
      return `Filenya kebesaran buat aku buka (maksimal ${Math.round(config.chat.maxFileBytes / 1024 / 1024)} MB). Coba kirim versi yang lebih kecil ya.`;
    }
    if (tipe === 'voice') return 'Maaf, voice note barusan nggak kebaca di aku. Boleh coba kirim ulang, atau ketik aja?';
    return 'Maaf, foto barusan nggak kebaca di aku. Boleh coba kirim ulang dengan lebih jelas?';
  }

  /**
   * Ubah satu pesan WA menjadi konten teks siap proses. Mengembalikan null jika gagal (pesan maaf sudah dikirim).
   */
  async function siapkanKonten(msg, balasKe, teks, infoMedia, kutipan) {
    const awalan = kutipan ? `[Membalas pesan: "${kutipan}"]\n` : '';
    if (!infoMedia) return { konten: `${awalan}${teks}`, sumber: 'teks' };

    if (infoMedia.tipe === 'stiker') {
      return { konten: `${awalan}[User mengirim stiker]`, sumber: 'teks' };
    }
    if (infoMedia.tipe === 'dokumen') {
      await kirimPesan(balasKe, 'Maaf, aku belum bisa buka file dokumen kayak PDF. Kalau isinya hasil lab atau resep, coba kirim sebagai foto atau screenshot ya.');
      return null;
    }

    try {
      const buffer = await mediaHandler.unduhBuffer(msg, infoMedia);
      if (infoMedia.tipe === 'voice') {
        const transkrip = await mediaHandler.transkripVoiceNote(buffer, infoMedia.mimetype);
        return { konten: `${awalan}[Voice Note ditranskrip]: ${transkrip}`, sumber: 'voice' };
      }
      const hasilFoto = await mediaHandler.bacaFotoKesehatan(buffer, infoMedia.mimetype, infoMedia.caption);
      return {
        konten: [
          `${awalan}${infoMedia.caption ? `[User mengirim foto dengan caption: "${infoMedia.caption}"]` : '[User mengirim foto]'}`,
          `Hasil analisis foto:\n${hasilFoto}`,
        ].join('\n'),
        sumber: 'foto',
        tanpaPesan: !infoMedia.caption,
      };
    } catch (err) {
      console.error(`❌ Gagal proses media (${infoMedia.tipe}) dari ${balasKe}:`, err.message);
      try {
        await kirimPesan(balasKe, pesanGagalMedia(infoMedia.tipe, err));
      } catch {
        // abaikan
      }
      return null;
    }
  }

  function jadwalkanProses(jid) {
    const item = antrean.get(jid);
    if (!item || item.sedangProses) return;
    if (item.timer) clearTimeout(item.timer);
    item.timer = setTimeout(() => prosesAntrean(jid), config.chat.jedaBalasMs);
  }

  async function prosesAntrean(jid) {
    const item = antrean.get(jid);
    if (!item || item.sedangProses) return;
    item.timer = null;
    const daftarBagian = item.bagian.splice(0);
    const kunci = item.kunci.splice(0);
    if (daftarBagian.length === 0) {
      antrean.delete(jid);
      return;
    }

    item.sedangProses = true;
    const hentikanMengetik = mulaiMengetik(item.balasKe);
    try {
      await tandaiDibaca(kunci);
      const hasil = (await Promise.all(daftarBagian)).filter(Boolean);
      if (hasil.length > 0) {
        const teksGabungan = hasil.map((h) => h.konten).join('\n\n').trim();
        const sumber = hasil.find((h) => h.sumber !== 'teks')?.sumber || 'teks';
        const balasan = await onPesanSiap({ jid, teks: teksGabungan, namaPengirim: item.namaPengirim, sumber, fotoTanpaPesan: hasil.every((h) => h.tanpaPesan) });
        await kirimBeruntun(item.balasKe, balasan);
      }
    } catch (err) {
      console.error(`❌ Gagal memproses pesan dari ${jid}:`, err.message);
      try {
        await kirimPesan(item.balasKe, PESAN_GAGAL_UMUM);
      } catch {
        // abaikan
      }
    } finally {
      hentikanMengetik();
      item.sedangProses = false;
      // Pesan yang masuk selama AI memproses langsung diproses berikutnya (berurutan, bukan paralel)
      if (item.bagian.length > 0) {
        jadwalkanProses(jid);
      } else if (!item.timer) {
        antrean.delete(jid);
      }
    }
  }

  async function tanganiPesanMasuk(msg) {
    if (!msg.message || msg.key.fromMe) return;

    // MVP: full 1-on-1 saja (abaikan grup, status, broadcast, channel)
    const jid = tentukanJidIdentitas(msg.key);
    if (!jid) return;
    if (!jidDiizinkan(jid, msg.key) && !adalahAdmin(jid)) return;

    const teks = ekstrakTeksPesan(msg.message);
    const infoMedia = deteksiMedia(msg.message);
    if (!teks && !infoMedia) return;

    const item = ambilAntrean(jid);
    if (msg.pushName) item.namaPengirim = msg.pushName;
    item.balasKe = msg.key.remoteJid || jid;
    item.kunci.push(msg.key);

    if (infoMedia && infoMedia.tipe !== 'stiker') setPresence(item.balasKe, 'composing');
    item.bagian.push(siapkanKonten(msg, item.balasKe, teks, infoMedia, ekstrakKutipan(msg.message)));
    jadwalkanProses(jid);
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
        try {
          await tanganiPesanMasuk(msg);
        } catch (err) {
          console.error('❌ Gagal menangani pesan masuk:', err.message);
        }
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
    simpanKontak,
    tutup,
    // Diekspos untuk pengujian antrean tanpa koneksi WA sungguhan
    _uji: {
      tanganiPesanMasuk,
      pasangSocket: (s) => {
        sock = s;
      },
    },
  };
}

module.exports = { buatKoneksiWa, susunKontenWa, tentukanJidIdentitas, jidDiizinkan };
