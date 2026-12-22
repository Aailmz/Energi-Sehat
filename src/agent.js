const config = require('./config');
const { buatPromptGrillMe, buatPromptRefleksi, buatPromptOnboarding, buatPromptHarian } = require('./prompts');
const { TOOLS_GRILL_ME, TOOLS_ONBOARDING, TOOLS_HARIAN, buatEksekutorTools } = require('./tools');
const { deteksiTandaBahaya, blokTandaBahaya } = require('./keselamatan');

const MAX_TOOL_ITERATIONS = 6;
const TOOL_PENCATAT = new Set(['catat_log_harian', 'simpan_plan_user', 'tambah_jadwal', 'hapus_jadwal', 'perbarui_plan', 'ubah_gaya_bahasa']);
// Klaim "baru saja mencatat" (bukan sekadar membaca data lama seperti "minggu ini kamu tercatat 4x olahraga")
const POLA_KLAIM_TERCATAT = /\b(?:sudah|udah|dah|telah|berhasil|beres)\s+(?:(?:aku|saya|ku|ke)\s*)?(?:di|ter|ku)?(?:catat|catet|simpan|rekam|kunci|aktifkan)(?:kan|in)?\b|(?<!(?:nanti|akan|mau|bisa|boleh)\s)\b(?:aku|saya)\s+(?:catat|catet|simpan)(?:kan|in)?\b|\bku(?:catat|catet|simpan)\b/i;
// Tool baca data: kalau dipanggil, kata "tercatat" di balasan merujuk data lama
const TOOL_BACA_DATA = new Set(['lihat_progres']);
// Permintaan eksplisit user untuk langsung menyusun rencana (bukan sekadar kata "setuju"/"kunci" biasa)
const POLA_MINTA_RENCANA = /\b(?:buat(?:kan|in)?|bikin(?:kan|in)?|susun(?:kan|in)?|kasih)\s+(?:aku\s+|saya\s+)?(?:plan|rencana|program|jadwal)(?:nya)?\b|\blangsung\s+(?:aja\s+|saja\s+)?(?:ke\s+)?(?:plan|rencana|program|jadwal|bikin|buat|susun)\b|\bkunci\s+(?:aja\s+|saja\s+)?(?:plan|rencana|jadwal|program)(?:nya)?\b|\bgas\s+(?:jam|mulai)\b/i;
// Supporter yang mau ikut program sendiri harus mengetik "mulai" sebagai pesan utuh
const POLA_PERINTAH_MULAI = /^(?:mulai|daftar|ikut(?:an)?(?: program)?|mau ikut(?: program)?)[.!]*$/i;

function normalisasiPerintah(teks) {
  return String(teks || '').trim().replace(/\s+/g, ' ');
}
const POLA_KLAIM_PLAN_TERSIMPAN = /\b(?:rencana(?:nya)?|plan(?:nya)?|jadwal(?:nya)?|program(?:nya)?)\b.{0,40}\b(?:sudah|udah|telah|resmi)\b.{0,25}\b(?:simpan|catat|catet|kunci|aktif|jadwalkan)\b|\b(?:sudah|udah|telah)\s+(?:aku|saya)\s+(?:simpan|catat|catet|kunci|aktifkan)\b/i;
const POLA_KODE_HORE = /\b(HORE-[A-Z0-9]+-[A-Z0-9]+)\b/i;
const POLA_SAPAAN_RINGKAS = /^(?:p+|ping|tes+t?|halo+|hai+|hi+|hello+|helo+|mulai|start|permisi|ass?alamu'?alaikum|selamat\s+(?:pagi|siang|sore|malam)|pagi|siang|sore|malam|oi+|woi+|uy+)(?:\s+(?:mas|mbak|kak|min|admin|bot|bang|pak|bu))?[.!?\s]*$/i;

/**
 * Tentukan tahap onboarding saat ini:
 * - 'GRILL_ME': gali keseharian utuh (kesibukan, pola makan/minum/tidur, kondisi fisik/cedera)
 * - 'REFLEKSI': beri rangkuman + insight nyata + kembalikan pilihan fokus ke user (belum nodong jadwal)
 * - 'SUSUN_RENCANA': bahas solusi konkret sesuai fokus pilihan user + kenalkan pengingat + simpan plan
 */
function tentukanTahapOnboarding(user, history, teksBaru) {
  const p = user.profil || {};
  const teks = String(teksBaru || '');
  // Tahap SUSUN_RENCANA bersifat lengket: sekali masuk, tidak mundur lagi ke Grill Me
  if (p._sudah_refleksi || p._tahap === 'SUSUN_RENCANA') return 'SUSUN_RENCANA';
  if (POLA_MINTA_RENCANA.test(teks)) return 'SUSUN_RENCANA';

  const intiLengkap = Boolean(p.kesibukan && p.pola_makan_minum_tidur && p.kondisi_fisik_dan_cedera);
  const aspekTambahan = [
    p.sarana && p.sarana.length ? 'ok' : '',
    p.hambatan,
    p.goals && p.goals.length ? 'ok' : '',
    p.preferensi_aktivitas,
    p.catatan_tambahan,
  ].filter(Boolean).length;

  // Hitung giliran substantif (abaikan sapaan singkat "p"/"halo" dan balasan 1 kata nama)
  const giliranUser = history.filter((h) => h.role === 'user');
  const giliranSubstantif = giliranUser.filter((h, idx) => idx >= 1 && String(h.content || '').trim().length > 1).length;

  // Pengaman anti-stuck: kalau user sudah bilang mau coba setelah ngobrol cukup panjang -> langsung boleh susun rencana
  if (giliranSubstantif >= 5 && /\b(mau\s+coba|boleh\s+coba|boleh\s+tuh|oke\s+deh|siap\s+mulai)\b/i.test(teks)) {
    return 'SUSUN_RENCANA';
  }

  // Masuk REFLEKSI saat 3 inti lengkap + cukup dalam, ATAU pengaman anti-stuck di giliran substantif >= 6
  if ((intiLengkap && (aspekTambahan >= 1 || giliranSubstantif >= 4)) || giliranSubstantif >= 6) {
    return 'REFLEKSI';
  }
  return 'GRILL_ME';
}

const MAKS_BUBBLE = 4;
const POLA_BARIS_DAFTAR = /^(?:[-•*]|\d+[.)])\s+/;

/**
 * Pecah balasan panjang berparagraf menjadi beberapa bubble chat WA terpisah,
 * sambil tetap menjaga blok daftar poin tetap menyatu di satu bubble
 * dan membatasi jumlah bubble agar chat tidak banjir.
 */
function pecahBubble(teks, maksBubble = MAKS_BUBBLE) {
  const bersih = rapikanJawaban(teks);
  if (!bersih) return [];
  const bagian = bersih
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (bagian.length <= 1) return bagian;

  // Gabungkan daftar poin dengan judul berakhiran ":" atau dengan poin sebelumnya
  const hasil = [];
  for (const b of bagian) {
    const prev = hasil[hasil.length - 1];
    const isDaftar = POLA_BARIS_DAFTAR.test(b);
    const barisTerakhirPrev = prev ? prev.split('\n').pop() : '';
    if (prev && isDaftar && (prev.endsWith(':') || POLA_BARIS_DAFTAR.test(barisTerakhirPrev))) {
      hasil[hasil.length - 1] = `${prev}\n${b}`;
    } else {
      hasil.push(b);
    }
  }

  if (hasil.length > maksBubble) {
    const kepala = hasil.slice(0, maksBubble - 1);
    kepala.push(hasil.slice(maksBubble - 1).join('\n\n'));
    return kepala;
  }
  return hasil;
}

const POLA_NAMA_BUKAN_ORANG = /\b(?:toko|shop|store|official|olshop|cv|pt|admin|cs|grosir|jual|laundry|catering|bengkel)\b/i;
const POLA_SAPAAN_DEPAN = /^(?:mas|mbak|mba|pak|bapak|bu|ibu|kak|kakak|bang|abang|om|tante|teh|aa|kang|dek|adik|ayah|bunda|mama|papa|umi|abi)\s+/i;

/**
 * Bersihkan pushName WA ("~Mirza 🔥", "Mas Budi", "Toko Berkah") jadi calon nama panggilan, atau null.
 */
function bersihkanNamaWa(pushName) {
  const s = String(pushName || '')
    .normalize('NFKC')
    .replace(/[^\p{L}\s'.-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || POLA_NAMA_BUKAN_ORANG.test(s)) return null;
  const tanpaSapaan = s.replace(POLA_SAPAAN_DEPAN, '');
  const kata = tanpaSapaan.split(' ')[0].replace(/^[.'-]+|[.'-]+$/g, '');
  if (kata.length < 2 || kata.length > 15) return null;
  return kata.charAt(0).toUpperCase() + kata.slice(1).toLowerCase();
}

/**
 * Sambutan pertama dari persona: kenalan, manfaat, privasi, lalu tanya panggilan (nama + Mas/Mbak/Pak/Bu).
 * Nama persona hanya disebut di sini.
 */
function buatSambutanPertama(user) {
  const namaWa = user.profil?.nama_wa;
  const tanyaPanggilan = namaWa
    ? `Biar enak ngobrolnya, aku panggil kamu siapa nih? Mas ${namaWa}, Mbak ${namaWa}, Pak, Bu, atau ada panggilan lain?`
    : 'Biar enak ngobrolnya, aku panggil kamu siapa nih? Sekalian sebut mau dipanggil Mas, Mbak, Kak, Pak, atau Bu ya.';
  return [
    `Halo! Aku *${config.personaName}* dari *${config.botName}* 👋`,
    'Aku bakal nemenin kamu bangun kebiasaan sehat yang pas sama keseharianmu: nyusun rencana bareng, ngingetin di jam yang kamu mau, dan nyatet progresmu. Cukup lewat chat, *voice note*, atau foto makanan.\n\nCeritamu cuma dipakai buat pendampingan ini dan bisa kamu hapus kapan aja.',
    tanyaPanggilan,
  ];
}

function rapikanJawaban(teks) {
  return String(teks || '')
    .trim()
    .replace(/\*\*/g, '*')
    // Judul markdown (#) tidak dirender WhatsApp
    .replace(/^#{1,6}\s+/gm, '')
    // Anti-halusinasi URL: link markdown jadi teks biasa, URL karangan dibuang
    .replace(/\[([^\]\n]{1,200})\]\((?:https?:\/\/|www\.)[^)\s]*\)/g, '$1')
    .replace(/\(?(?:https?:\/\/|www\.)[^\s)]+\)?/g, '')
    .replace(/ {2,}/g, ' ')
    .replace(/ ([.,!?])/g, '$1')
    // Strip di awal baris dipakai sebagai poin -> jadikan "- "
    .replace(/^[ \t]*[—–][ \t]+/gm, '- ')
    // Rentang angka/kata tanpa spasi (90–120, Senin–Jumat) tetap rentang, bukan koma
    .replace(/(\d)\s*[—–]\s*(\d)/g, '$1-$2')
    .replace(/(\d)\s*--\s*(\d)/g, '$1-$2')
    .replace(/(\S)[—–](\S)/g, '$1-$2')
    // Sisanya (tanda pisah sebagai jeda kalimat) -> koma
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s*--\s*/g, ', ');
}

// Saat ekstraktor profil aktif, tool profil tidak ditawarkan ke AI percakapan (profil diisi di belakang layar)
const TOOL_PROFIL = new Set(['simpan_profil_sementara', 'perbarui_profil_user']);

function buatAgent({ store, llm, kirimNotifKeJid = null, ekstraktor = null }) {
  const eksekutorTools = buatEksekutorTools(store);
  const ekstraksiBerjalan = new Map();
  const catatOtomatis = Boolean(ekstraktor);
  const saringTools = (daftar) => (catatOtomatis ? daftar.filter((t) => !TOOL_PROFIL.has(t.function.name)) : daftar);

  /**
   * Tangani pesan khusus aktivasi atau berhenti Team Hore sebelum masuk ke LLM.
   */
  async function cekPerintahTeamHore(jid, teks, namaPengirim) {
    const matchKode = String(teks || '').match(POLA_KODE_HORE);
    if (matchKode) {
      const kode = matchKode[1].toUpperCase();
      const hasil = store.aktivasiTeamHore(kode, jid, namaPengirim);
      if (!hasil.ok) {
        if (hasil.alasan === 'DIRI_SENDIRI') {
          return { ditangani: true, balasan: ['Kamu tidak bisa menjadi Team Hore untuk dirimu sendiri ya. Kirimkan link undangannya ke kawan atau saudara.'] };
        }
        if (hasil.alasan === 'SUDAH_NONAKTIF') {
          return { ditangani: true, balasan: ['Undangan Team Hore ini sudah tidak aktif. Minta temanmu buat undangan baru ya.'] };
        }
        return { ditangani: true, balasan: [`Kode undangan *${kode}* tidak ditemukan. Pastikan kodenya sudah benar ya.`] };
      }

      const namaMember = hasil.member?.nama || 'temanmu';
      const namaSup = hasil.relasi.nama_supporter || namaPengirim || 'Team Hore';

      // Kabari member bahwa Team Hore-nya sudah aktif
      if (kirimNotifKeJid && hasil.member?.jid) {
        try {
          await kirimNotifKeJid(
            hasil.member.jid,
            `Kabar baik! *${namaSup}* sudah resmi bergabung menjadi *Team Hore* kamu. Semangat jaga konsistensinya!`,
          );
        } catch (err) {
          console.error('Gagal kirim notif aktivasi Team Hore ke member:', err.message);
        }
      }

      return {
        ditangani: true,
        balasan: [
          [
            `Halo *${namaSup}*! Makasih banget udah mau jadi *Team Hore* buat *${namaMember}*.`,
            `Tenang aja, nggak ribet kok. Nanti aku kabarin singkat kalau *${namaMember}* lagi rajin atau mulai agak kendor, biar kamu bisa langsung japri nyemangatin dia.`,
            `Kapan pun mau berhenti tinggal balas *berhenti team hore*, atau kalau kamu sendiri mau ikut dibantu jaga pola hidup sehat, tinggal ketik *mulai* ya.`,
          ].join('\n\n'),
        ],
      };
    }

    if (/^\s*berhenti\s+team\s+hore\s*$/i.test(String(teks || ''))) {
      const didukung = store.getMemberYangDidukung(jid);
      if (didukung.length === 0) {
        return { ditangani: true, balasan: ['Saat ini kamu tidak terdaftar sebagai Team Hore untuk siapa pun.'] };
      }
      for (const rel of didukung) {
        store.nonaktifkanTeamHore(rel.id, jid);
      }
      return {
        ditangani: true,
        balasan: [`Baik, kamu sudah dinonaktifkan sebagai Team Hore (${didukung.map((d) => d.member_nama || 'member').join(', ')}). Terima kasih sudah pernah ikut menyemangati!`],
      };
    }

    return { ditangani: false };
  }

  /**
   * Buat user baru tanpa langsung memakai pushName WA sebagai nama (sering berisi emoji/nama toko).
   * pushName disimpan sebagai petunjuk `nama_wa` sampai user mengonfirmasi panggilannya.
   */
  function pastikanUserBaru(jid, namaPengirim) {
    const ada = store.getUser(jid);
    if (ada) return ada;
    store.pastikanUser(jid, null);
    const namaWa = bersihkanNamaWa(namaPengirim);
    return namaWa ? store.updateUser(jid, { profil: { nama_wa: namaWa } }) : store.getUser(jid);
  }

  function pilihPromptDanTools(user, tahap, isPesanPertama, history = []) {
    const opsi = { catatOtomatis };
    if (tahap === 'HARIAN') {
      // Gali faktor kesehatan hanya sesekali (kira-kira 1 dari 3 giliran) supaya tidak terasa diwawancarai
      const giliranUser = history.filter((h) => h.role === 'user').length;
      return {
        tools: saringTools(TOOLS_HARIAN),
        systemPrompt: buatPromptHarian(user, store.getJadwalUser(user.jid), store.getLogRentang(user.jid, 7), store.getTeamHoreMember(user.jid), {
          ...opsi,
          bolehGaliFaktor: giliranUser % 3 === 2,
        }),
      };
    }
    if (tahap === 'SUSUN_RENCANA') return { tools: saringTools(TOOLS_ONBOARDING), systemPrompt: buatPromptOnboarding(user) };
    if (tahap === 'REFLEKSI') return { tools: saringTools(TOOLS_GRILL_ME), systemPrompt: buatPromptRefleksi(user) };
    return { tools: saringTools(TOOLS_GRILL_ME), systemPrompt: buatPromptGrillMe(user, isPesanPertama, opsi) };
  }

  /**
   * Tunggu ekstraksi profil giliran sebelumnya selesai, supaya tahap & state memakai profil terbaru.
   */
  async function tungguEkstraksi(jid) {
    const berjalan = ekstraksiBerjalan.get(jid);
    if (berjalan) await berjalan;
  }

  async function tungguSemuaEkstraksi() {
    await Promise.all([...ekstraksiBerjalan.values()]);
  }

  function jadwalkanEkstraksi(jid, teksUser, balasan, pesanSebelumnya) {
    if (!ekstraktor) return;
    const sebelumnya = ekstraksiBerjalan.get(jid) || Promise.resolve();
    const tugas = sebelumnya
      .then(() => ekstraktor.jalankan({ jid, teksUser, balasan, pesanSebelumnya }))
      .catch((err) => console.error(`⚠️ Ekstraksi profil gagal untuk ${jid}:`, err.message))
      .finally(() => {
        if (ekstraksiBerjalan.get(jid) === tugas) ekstraksiBerjalan.delete(jid);
      });
    ekstraksiBerjalan.set(jid, tugas);
  }

  /**
   * Jalankan percakapan dengan AI (termasuk eksekusi tool & pengaman anti-klaim palsu).
   * Mengembalikan { isi } jika ada balasan final, atau { gagal: string[] } berisi pesan maaf.
   */
  async function jalankanPercakapanAi({ jid, user, tahap, tier, tools, messages, konteks }) {
    const isOnboarding = tahap !== 'HARIAN';
    const toolSukses = new Set();
    let sudahTegurKlaim = false;

    for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
      let completion;
      try {
        completion = await llm.panggilChat({
          tier,
          messages,
          tools,
          temperature: isOnboarding ? 0.6 : 0.5,
          maxTokens: isOnboarding ? 2000 : 1200,
        });
      } catch (err) {
        console.error(`❌ Error LLM (${tier}):`, err.message);
        return { gagal: ['Maaf nih, koneksiku lagi agak bermasalah sebentar. Coba kirim ulang ya.'] };
      }

      const pesanAi = completion.choices?.[0]?.message;
      if (!pesanAi) {
        return { gagal: ['Maaf, pesan barusan agak kepotong di aku. Bisa diulangi sebentar?'] };
      }
      messages.push(pesanAi);

      if (!pesanAi.tool_calls || pesanAi.tool_calls.length === 0) {
        const isi = rapikanJawaban(pesanAi.content);
        if (!isi) {
          return { gagal: ['Maaf, balasanku barusan kosong. Bisa coba kirim lagi?'] };
        }
        const teguran = sudahTegurKlaim ? null : cekKlaimPalsu({ isi, tahap, toolSukses });
        if (teguran) {
          sudahTegurKlaim = true;
          messages.push({ role: 'user', content: teguran });
          continue;
        }
        return { isi };
      }

      for (const tc of pesanAi.tool_calls) {
        const hasil = await eksekusiToolCall(tc, konteks);
        if (hasil?.ok) toolSukses.add(tc.function?.name);
        messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(hasil) });
      }
    }

    console.error(`⚠️ Batas iterasi tool tercapai untuk ${jid} (${user.status})`);
    return { gagal: ['Maaf, prosesnya kepanjangan di aku. Coba ulangi pesanmu dengan lebih singkat ya.'] };
  }

  /**
   * Pengaman anti-klaim palsu: AI bilang "sudah dicatat/disimpan" padahal tool-nya belum berhasil dipanggil.
   * Mengembalikan pesan teguran (role user) atau null.
   */
  function cekKlaimPalsu({ isi, tahap, toolSukses }) {
    if (tahap === 'SUSUN_RENCANA' && !toolSukses.has('simpan_plan_user') && POLA_KLAIM_PLAN_TERSIMPAN.test(isi)) {
      return (
        '[PESAN SISTEM] Kamu barusan menyatakan rencana/jadwal sudah disimpan atau aktif, padahal tool `simpan_plan_user` BELUM berhasil dipanggil di giliran ini. ' +
        'Jika user sudah setuju dengan rencana & jadwalnya, PANGGIL tool `simpan_plan_user` SEKARANG (sertakan `kondisi_fisik_dan_cedera`, `detail_program`, dan `daftar_jadwal`). ' +
        'Jika user belum setuju atau screening fisik belum selesai, tulis ulang jawabanmu tanpa mengklaim rencana sudah disimpan. Jangan sebut pesan sistem ini.'
      );
    }
    if (tahap !== 'HARIAN') return null;
    const adaPencatatSukses = [...toolSukses].some((n) => TOOL_PENCATAT.has(n));
    const adaBacaData = [...toolSukses].some((n) => TOOL_BACA_DATA.has(n));
    if (adaPencatatSukses || adaBacaData || !POLA_KLAIM_TERCATAT.test(isi)) return null;
    return (
      '[PESAN SISTEM] Kamu barusan menyatakan data sudah dicatat/disimpan, padahal belum ada tool pencatat yang dipanggil di giliran ini. ' +
      'Jika user memang baru memberikan data baru yang jelas, panggil tool yang sesuai SEKARANG. ' +
      'Jika yang kamu maksud adalah data LAMA yang sudah ada di LOG/STATE, JANGAN panggil tool pencatat; tulis ulang jawabanmu dengan jelas bahwa itu catatan sebelumnya. ' +
      'Jika datanya belum jelas, tanyakan detailnya tanpa mengklaim sudah dicatat. Jangan sebut pesan sistem ini.'
    );
  }

  async function eksekusiToolCall(tc, konteks) {
    const namaTool = tc.function?.name;
    let args;
    try {
      const parsed = JSON.parse(tc.function?.arguments || '{}');
      args = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      // Jangan jalankan tool dengan argumen kosong (bisa menyimpan data sampah); minta AI mengulang
      return {
        ok: false,
        error: `ARGUMEN_TIDAK_VALID: argumen untuk ${namaTool} bukan JSON yang valid (mungkin terpotong). Panggil ulang tool ini dengan argumen JSON lengkap.`,
      };
    }
    const handler = eksekutorTools[namaTool];
    if (!handler) return { ok: false, error: `Tool ${namaTool} tidak tersedia di mode ini.` };
    try {
      return await handler(args, konteks);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  /**
   * Simpan penanda tahap onboarding setelah balasan berhasil, agar giliran berikutnya tidak mundur.
   */
  function simpanPenandaTahap(jid, user, tahap) {
    if (tahap === 'REFLEKSI') {
      store.updateUser(jid, { profil: { _sudah_refleksi: true } });
      return;
    }
    if (tahap === 'SUSUN_RENCANA' && user.profil?._tahap !== 'SUSUN_RENCANA') {
      const terkini = store.getUser(jid);
      if (terkini?.status === 'ONBOARDING') store.updateUser(jid, { profil: { _tahap: 'SUSUN_RENCANA' } });
    }
  }

  function balasanSupporterSaja(jid, teks) {
    if (store.getUser(jid)) return null;
    const didukung = store.getMemberYangDidukung(jid);
    if (didukung.length === 0 || POLA_PERINTAH_MULAI.test(normalisasiPerintah(teks))) return null;
    const namaMember = didukung.map((d) => `*${d.member_nama || 'temanmu'}*`).join(', ');
    return [
      `Siap, makasih ya udah jadi *Team Hore* yang nemenin ${namaMember} jaga pola hidup sehatnya!`,
      `Kalau kamu juga mau ikut didampingi buat dirimu sendiri, balas *mulai* aja ya.`,
    ];
  }

  /**
   * Proses satu pesan masuk (sudah digabung jika beruntun, sudah ditranskrip jika VN, sudah dibaca jika Foto).
   * Mengembalikan array pesan teks balasan: string[]
   */
  async function prosesPesan({ jid, teks, namaPengirim = null, sumber = 'teks' }) {
    // 1. Cek kode aktivasi / berhenti Team Hore terlebih dahulu
    const cekHore = await cekPerintahTeamHore(jid, teks, namaPengirim);
    if (cekHore.ditangani) return cekHore.balasan;

    // 2. Pengirim yang hanya supporter tidak dipaksa masuk onboarding kecuali mengetik "mulai"
    const balasanSupporter = balasanSupporterSaja(jid, teks);
    if (balasanSupporter) return balasanSupporter;

    await tungguEkstraksi(jid);
    const user = pastikanUserBaru(jid, namaPengirim);
    const history = store.getHistory(jid, config.chat.maxHistory);
    const isPesanPertama = history.length === 0;
    const isOnboarding = user.status === 'ONBOARDING';

    // Sapaan singkat pertama kali: langsung kirim sambutan hangat dari persona tanpa memanggil AI
    if (isOnboarding && isPesanPertama && POLA_SAPAAN_RINGKAS.test(String(teks || '').trim())) {
      const sambutan = buatSambutanPertama(user);
      store.tambahHistory(jid, 'user', teks);
      store.tambahHistory(jid, 'assistant', sambutan.join('\n\n'));
      store.sentuhInteraksi(jid);
      return sambutan;
    }

    const tier = isOnboarding ? 'smart' : 'cheap';
    const tahap = isOnboarding ? tentukanTahapOnboarding(user, history, teks) : 'HARIAN';
    const { tools, systemPrompt: promptDasar } = pilihPromptDanTools(user, tahap, isPesanPertama, history);
    // Tanda bahaya terdeteksi -> instruksi keselamatan ditaruh paling akhir agar diprioritaskan
    const blokBahaya = blokTandaBahaya(deteksiTandaBahaya(teks));
    const systemPrompt = blokBahaya ? `${promptDasar}\n\n${blokBahaya}` : promptDasar;

    const messages = [{ role: 'system', content: systemPrompt }, ...history, { role: 'user', content: teks }];
    const konteks = { jid, sumber, pesanTambahan: [], pesanSebelum: [] };
    const hasil = await jalankanPercakapanAi({ jid, user, tahap, tier, tools, messages, konteks });
    if (hasil.gagal) return hasil.gagal;

    if (isOnboarding) simpanPenandaTahap(jid, user, tahap);
    store.tambahHistory(jid, 'user', teks);
    store.tambahHistory(jid, 'assistant', hasil.isi);
    store.sentuhInteraksi(jid);

    const pesanSebelumnya = [...history].reverse().find((h) => h.role === 'assistant')?.content || '';
    jadwalkanEkstraksi(jid, teks, hasil.isi, pesanSebelumnya);

    return [...konteks.pesanSebelum, ...pecahBubble(hasil.isi), ...konteks.pesanTambahan];
  }

  return {
    prosesPesan,
    cekPerintahTeamHore,
    tungguSemuaEkstraksi,
  };
}

module.exports = {
  buatAgent,
  rapikanJawaban,
  pecahBubble,
  tentukanTahapOnboarding,
  bersihkanNamaWa,
  buatSambutanPertama,
  POLA_KODE_HORE,
};
