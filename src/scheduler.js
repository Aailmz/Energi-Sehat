const cron = require('node-cron');
const config = require('./config');
const {
  ZONA_WAKTU,
  DAFTAR_ZONA,
  tanggalISO,
  jamMenitLokal,
  jamMenitWIB,
  hariLokal,
  hariWIB,
  zonaUser,
  selisihHariISO,
  cocokHari,
  geserMenit,
} = require('./waktu');
const {
  buatPromptPengingat,
  buatPromptEvaluasiMingguan,
  buatPromptSapaKendor,
  buatPromptSapaOnboarding,
  buatPromptIngatUndangan,
  buatPromptInisiatif,
} = require('./prompts');
const { bacaPromo, buatTeksPromoPenutup } = require('./promo');
const { pendekkanParagraf } = require('./format');
const { deteksiTandaBahaya } = require('./keselamatan');
const { buatTeksMemberResmi } = require('./komunitas');
const { rapikanJawaban } = require('./agent');
const { sedangJeda } = require('./db');

// Pengingat yang terlewat (bot restart, koneksi putus, tick sebelumnya kelamaan) masih disusulkan sampai 30 menit
const JENDELA_SUSUL_MENIT = 30;
// Tugas harian (cek kendor, rekap) hanya disusulkan sampai 2 jam setelah jadwalnya, supaya tidak kirim larut malam
const JENDELA_TUGAS_HARIAN_MENIT = 120;
// Onboarding yang terhenti disapa sekali, hanya kalau terhentinya 1 sampai 14 hari lalu
const SAPA_ONBOARDING_MIN_HARI = 1;
const SAPA_ONBOARDING_MAKS_HARI = 14;
// Rekap mingguan baru dikirim kalau rencana sudah berjalan minimal 4 hari
const MIN_HARI_RENCANA_UNTUK_REKAP = 4;
// Undangan Team Hore yang belum menghasilkan siapa pun diingatkan sekali, 3 sampai 14 hari setelah rencana disepakati
const INGAT_UNDANGAN_MIN_HARI = 3;
const INGAT_UNDANGAN_MAKS_HARI = 14;
// Obrolan dianggap selesai kalau user diam 10 menit; ajakan cek status tidak disusulkan kalau sudah lewat 40 menit
const PROMO_SETELAH_MENIT = 10;
const PROMO_MAKS_MENIT = 40;
const JAM_PROMO = ['08:00', '21:00'];
const POLA_LAGI_SUSAH = /\b(?:sakit|demam|meriang|pusing|nyeri|muntah|diare|rawat inap|opname|berduka|meninggal|sedih|nangis|depresi|stres+|putus asa)\b/i;
const POLA_GULA_DARAH = /diabet|kencing manis|gula darah/i;
// Vita baru mengajak ngobrol duluan kalau sudah 3 jam sepi, dan tidak berdekatan dengan pengingat berikutnya
const INISIATIF_MIN_SEPI_MS = 3 * 60 * 60 * 1000;
const INISIATIF_JARAK_PENGINGAT_MENIT = 120;
const TOKEN_LEWATI = 'SKIP';

function dalamJendela(jam, jamMulai, menit) {
  return jam >= jamMulai && jam <= geserMenit(jamMulai, menit);
}

/**
 * Tanggal acuan "terakhir ada kabar": yang paling baru di antara kandidat, mengabaikan tanggal setelah hari ini.
 */
function tanggalAcuanTerbaru(kandidat, tglHariIni) {
  return kandidat
    .map((t) => String(t || '').slice(0, 10))
    .filter((t) => t && t <= tglHariIni)
    .sort()
    .pop();
}

function bersihkanPesanLlm(res) {
  return pendekkanParagraf(rapikanJawaban(res?.choices?.[0]?.message?.content));
}

// "SKIP", "SKIP.", "*skip*" -> true
function mintaLewati(teks) {
  return String(teks || '').replaceAll(/[^a-z]/gi, '').toUpperCase() === TOKEN_LEWATI;
}

const keMenit = (jam) => Number(jam.slice(0, 2)) * 60 + Number(jam.slice(3));

/**
 * Jam sapaan inisiatif yang tetap untuk satu user di satu tanggal, tapi tersebar antar user dan antar hari
 * supaya tidak terasa seperti robot dan tidak terkirim serentak ke semua orang.
 */
function jamInisiatifUser(jid, tgl, [mulai, selesai]) {
  let acak = 0;
  for (const huruf of `${tgl}|${jid}`) acak = (acak * 31 + huruf.codePointAt(0)) % 1000003;
  const rentang = Math.max(1, keMenit(selesai) - keMenit(mulai) - JENDELA_SUSUL_MENIT);
  return geserMenit(mulai, acak % rentang);
}

function sapaanNama(user) {
  return user?.profil?.panggilan || user?.nama || '';
}

function buatScheduler({ store, llm, kirimPesan: kirimLangsung, jedaKirimMs = [0, 0] }) {
  let terakhirKirim = 0;

  /**
   * Beri jeda acak antar pesan otomatis: kiriman beruntun dengan isi mirip ke banyak nomor terbaca sebagai spam oleh WhatsApp.
   */
  async function kirimPesan(jid, pesan) {
    const [min, maks] = jedaKirimMs;
    const sisa = terakhirKirim + min + Math.random() * (maks - min) - Date.now();
    if (sisa > 0) await new Promise((r) => setTimeout(r, sisa));
    await kirimLangsung(jid, pesan);
    terakhirKirim = Date.now();
  }

  /**
   * Tanggal terakhir ada kabar dari member (log, chat, akhir jeda, atau mulai rencana).
   */
  function acuanKabarUser(user, tglHariIni) {
    return tanggalAcuanTerbaru(
      [
        store.getTanggalLogTerakhir(user.jid),
        user.terakhir_interaksi,
        user.jeda_sampai,
        user.plan?.disetujui_pada,
        user.dibuat_pada ? tanggalISO(new Date(user.dibuat_pada)) : null,
      ],
      tglHariIni,
    );
  }

  // Lebih dari batas hari tanpa balasan sama sekali: berhenti mengirim sampai dia muncul lagi
  function terlaluLamaDiam(user, tglHariIni) {
    const acuan = acuanKabarUser(user, tglHariIni);
    return Boolean(acuan) && selisihHariISO(acuan, tglHariIni) > config.chat.batasHariDiam;
  }

  async function tulisPesan({ tier = 'cheap', temperature = 0.6, maxTokens = 350, system, perintah }) {
    const res = await llm.panggilChat({
      tier,
      temperature,
      maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: perintah },
      ],
    });
    return bersihkanPesanLlm(res);
  }

  async function kirimKeUser(jid, pesan) {
    await kirimPesan(jid, pesan);
    store.tambahHistory(jid, 'assistant', pesan);
  }

  async function generatePesanPengingat(user, jadwal, konteks) {
    try {
      const teks = await tulisPesan({ system: buatPromptPengingat(user, jadwal, konteks), perintah: 'Buat pesan pengingat sekarang.' });
      if (teks) return teks;
    } catch (err) {
      console.error('Fallback pengingat (LLM gagal):', err.message);
    }
    const nama = sapaanNama(user);
    return `${nama ? `Halo ${nama}, ` : ''}waktunya *${jadwal.nama_rutinitas}* (${jadwal.jam_wib} ${konteks.zona}). Balas singkat kalau sudah selesai atau ada kendala ya.`;
  }

  /**
   * Satu jadwal jatuh tempo: lewati kalau user izin hari ini, kalau tidak minta AI menulis pesan yang sadar konteks.
   * Mengembalikan true kalau pesan benar-benar terkirim.
   */
  async function prosesSatuPengingat(j, { tgl, jam, zona }) {
    const user = store.getUser(j.user_jid);
    if (user?.status !== 'AKTIF' || sedangJeda(user, tgl)) return false;

    if (terlaluLamaDiam(user, tgl)) {
      store.tandaiJadwalTerkirim(j.id, tgl);
      const acuan = acuanKabarUser(user, tgl);
      if (user.profil?._pengingat_istirahat >= acuan) return false;
      const nama = sapaanNama(user);
      await kirimKeUser(
        user.jid,
        `Halo${nama ? ` ${nama}` : ''}, pengingatnya aku istirahatkan dulu ya biar nggak ganggu 😊 Rencanamu tetap aku simpan.\n\nBegitu siap, balas *lanjut* aja. Kita mulai dari yang paling ringan 💪`,
      );
      store.updateUser(user.jid, { profil: { _pengingat_istirahat: tgl } });
      return true;
    }

    const logsHariIni = store.getLogRentang(j.user_jid, 1, tgl);
    // User sudah izin (sakit/berhalangan) hari ini: jangan ditagih
    if (logsHariIni.some((l) => l.kategori === 'izin')) {
      store.tandaiJadwalTerkirim(j.id, tgl);
      return false;
    }

    const konteks = { logsHariIni, historyTerakhir: store.getHistory(j.user_jid, 4), jamSekarang: jam, zona };
    const pesan = await generatePesanPengingat(user, j, konteks);
    if (mintaLewati(pesan)) {
      store.tandaiJadwalTerkirim(j.id, tgl);
      return false;
    }
    await kirimKeUser(j.user_jid, pesan);
    store.tandaiJadwalTerkirim(j.id, tgl);
    return true;
  }

  /**
   * 1. Kirim pengingat yang jatuh tempo, per zona waktu user (WIB/WITA/WIT), termasuk yang terlewat <= 30 menit.
   */
  async function jalankanCekPengingat(sekarang = new Date()) {
    let terkirim = 0;
    for (const zona of DAFTAR_ZONA) {
      const tgl = tanggalISO(sekarang, zona);
      const jam = jamMenitLokal(sekarang, zona);
      const hari = hariLokal(sekarang, zona);
      const kandidat = store.getJadwalJatuhTempo(jam, tgl, { jamAwal: geserMenit(jam, -JENDELA_SUSUL_MENIT), zona });

      for (const j of kandidat) {
        if (!cocokHari(j.hari_pola, hari)) continue;
        try {
          if (await prosesSatuPengingat(j, { tgl, jam, zona })) terkirim++;
        } catch (err) {
          console.error(`❌ Gagal kirim pengingat ke ${j.user_jid}:`, err.message);
        }
      }
    }
    return terkirim;
  }

  /**
   * 2a. Sapa lembut member yang mulai sepi (sehari sebelum Team Hore dikabari), sekali per masa sepi.
   */
  async function jalankanSapaKendor(sekarang = new Date()) {
    const tglHariIni = tanggalISO(sekarang);
    const batasSapa = Math.max(1, config.teamHore.batasHariKendor - 1);
    let terkirim = 0;

    for (const user of store.listUserAktif()) {
      if (sedangJeda(user, tglHariIni)) continue;
      const acuan = acuanKabarUser(user, tglHariIni);
      if (!acuan) continue;
      const hariKosong = selisihHariISO(acuan, tglHariIni);
      if (hariKosong < batasSapa) continue;
      if (user.terakhir_sapa_kendor && user.terakhir_sapa_kendor >= acuan) continue;

      let pesan = null;
      try {
        pesan = await tulisPesan({ system: buatPromptSapaKendor(user, hariKosong), perintah: 'Tulis sapaannya sekarang.' });
      } catch (err) {
        console.error(`Fallback sapa kendor ${user.jid}:`, err.message);
      }
      const nama = sapaanNama(user);
      pesan ||= `Halo${nama ? ` ${nama}` : ''}, beberapa hari ini sepi nih 👋 Nggak apa-apa kok, kita bisa mulai lagi dari yang paling ringan 😊\n\n1. Mulai lagi\n2. Jeda dulu`;

      try {
        await kirimKeUser(user.jid, pesan);
        store.updateUser(user.jid, { terakhir_sapa_kendor: tglHariIni });
        terkirim++;
      } catch (err) {
        console.error(`❌ Gagal kirim sapa kendor ke ${user.jid}:`, err.message);
      }
    }
    return terkirim;
  }

  /**
   * 2b. Deteksi member yang mulai kendor -> kabari Team Hore (dengan cooldown).
   */
  async function jalankanCekKendorTeamHore(sekarang = new Date()) {
    const tglHariIni = tanggalISO(sekarang);
    let terkirim = 0;

    for (const rel of store.listRelasiTeamHoreAktif()) {
      // Cooldown agar Team Hore tidak di-spam
      if (rel.terakhir_alert_kendor && selisihHariISO(rel.terakhir_alert_kendor, tglHariIni) < config.teamHore.cooldownAlertHari) continue;
      // Member yang sedang jeda tidak dianggap kendor; hitungan dimulai lagi setelah jeda berakhir
      if (sedangJeda({ jeda_sampai: rel.member_jeda_sampai, jeda_mulai: rel.member_jeda_mulai }, tglHariIni)) continue;

      const acuan = tanggalAcuanTerbaru(
        [store.getTanggalLogTerakhir(rel.member_jid), rel.member_terakhir_interaksi, rel.member_jeda_sampai, tanggalISO(new Date(rel.member_dibuat_pada))],
        tglHariIni,
      );
      if (!acuan) continue;
      const hariKosong = selisihHariISO(acuan, tglHariIni);
      if (hariKosong < (rel.batas_hari_kendor || config.teamHore.batasHariKendor)) continue;

      // Maksimal sekian kabar per masa sepi; hitungannya mulai lagi begitu member muncul
      const sudahDikabari = rel.terakhir_alert_kendor > acuan ? rel.jumlah_alert_kendor : 0;
      if (sudahDikabari >= config.teamHore.maksAlertKendor) continue;

      const namaMember = rel.member_nama || 'temanmu';
      const pesan = [
        `Halo${rel.nama_supporter ? ` *${rel.nama_supporter}*` : ''}, *${namaMember}* lagi butuh kamu nih 🥺 Udah *${hariKosong} hari* belum ada kabar.`,
        'Japri sekarang yuk, yang ringan aja, misalnya: "Lagi sibuk ya? Jalan santai 10 menit bareng yuk" 💬',
        '_Mau berhenti dikabari? Balas *stop*._',
      ].join('\n\n');

      try {
        await kirimKeUser(rel.supporter_jid, pesan);
        store.tandaiAlertKendorTerkirim(rel.id, tglHariIni, sudahDikabari + 1);
        terkirim++;
      } catch (err) {
        console.error(`❌ Gagal kirim alert kendor ke ${rel.supporter_jid}:`, err.message);
      }
    }
    return terkirim;
  }

  /**
   * 2c. Sapa sekali user yang berhenti di tengah kenalan (onboarding), tanpa memaksa.
   */
  async function jalankanSapaOnboarding(sekarang = new Date()) {
    const tglHariIni = tanggalISO(sekarang);
    let terkirim = 0;

    for (const user of store.listUserOnboardingBelumDisapa()) {
      const terakhir = String(user.terakhir_interaksi || '').slice(0, 10);
      if (!terakhir) continue;
      const lama = selisihHariISO(terakhir, tglHariIni);
      if (lama < SAPA_ONBOARDING_MIN_HARI || lama > SAPA_ONBOARDING_MAKS_HARI) continue;
      const history = store.getHistory(user.jid, 6);
      if (history.length === 0) continue;

      let pesan = null;
      try {
        pesan = await tulisPesan({ system: buatPromptSapaOnboarding(user, history), perintah: 'Tulis sapaannya sekarang.' });
      } catch (err) {
        console.error(`Fallback sapa onboarding ${user.jid}:`, err.message);
      }
      // Tandai dulu supaya user tidak pernah disapa dua kali, apa pun hasilnya
      store.updateUser(user.jid, { terakhir_sapa_onboarding: tglHariIni });
      if (mintaLewati(pesan)) continue;
      const nama = sapaanNama(user);
      pesan ||= `Halo${nama ? ` ${nama}` : ''}, obrolan kita kemarin sempat kepotong ya 😊 Mau lanjut? Balas aja kapan pun, santai kok.`;

      try {
        await kirimKeUser(user.jid, pesan);
        terkirim++;
      } catch (err) {
        console.error(`❌ Gagal kirim sapa onboarding ke ${user.jid}:`, err.message);
      }
    }
    return terkirim;
  }

  /**
   * 2d. Tawarkan sekali lagi ke member yang belum punya satu pun Team Hore. Undangannya baru dikirim kalau dia mau.
   */
  async function jalankanIngatUndangan(sekarang = new Date()) {
    const tglHariIni = tanggalISO(sekarang);
    let terkirim = 0;

    for (const user of store.listUserAktif()) {
      const mulai = user.plan?.disetujui_pada;
      if (!mulai || user.profil?._ingat_undangan || sedangJeda(user, tglHariIni)) continue;
      const lama = selisihHariISO(mulai, tglHariIni);
      if (lama < INGAT_UNDANGAN_MIN_HARI || lama > INGAT_UNDANGAN_MAKS_HARI) continue;
      if (store.getTeamHoreMember(user.jid).length > 0) continue;
      // Yang sedang sepi disapa dulu lewat sapa kendor, jangan ditambah permintaan
      if (selisihHariISO(acuanKabarUser(user, tglHariIni), tglHariIni) > 1) continue;

      let pesan = null;
      try {
        pesan = await tulisPesan({ system: buatPromptIngatUndangan(user, store.getHistory(user.jid, 8)), perintah: 'Tulis pesannya sekarang.' });
      } catch (err) {
        console.error(`Fallback ingat undangan ${user.jid}:`, err.message);
      }
      store.updateUser(user.jid, { profil: { _ingat_undangan: tglHariIni } });
      if (mintaLewati(pesan)) continue;
      pesan ||= 'Rencanamu udah mulai jalan, keren! 🎉\n\nMau aku buatin undangan *Team Hore* buat orang terdekatmu, biar ada yang nyemangatin? 📣\n1. Mau\n2. Nggak dulu';

      try {
        await kirimKeUser(user.jid, pesan);
        terkirim++;
      } catch (err) {
        console.error(`❌ Gagal kirim ingat undangan ke ${user.jid}:`, err.message);
      }
    }
    return terkirim;
  }

  /**
   * 2e. Obrolan baru saja selesai dan sedang ada promo: ajak cek status WhatsApp, maksimal sekali sehari per orang.
   */
  async function jalankanPromoPenutup(sekarang = new Date()) {
    const menitLalu = (menit) => new Date(sekarang.getTime() - menit * 60 * 1000).toISOString();
    let terkirim = 0;
    for (const jid of store.listObrolanBaruSelesai(menitLalu(PROMO_MAKS_MENIT), menitLalu(PROMO_SETELAH_MENIT))) {
      const user = store.getUser(jid);
      if (!user || user.status === 'ADMIN') continue;
      const zona = zonaUser(user);
      const tgl = tanggalISO(sekarang, zona);
      const jam = jamMenitLokal(sekarang, zona);
      const promo = bacaPromo(tgl);
      const p = user.profil || {};
      if (!promo || p._tanpa_promo || p._promo_terakhir === tgl || jam < JAM_PROMO[0] || jam > JAM_PROMO[1] || sedangJeda(user, tgl)) continue;
      // Yang baru menyapa sekali belum kenal; jangan langsung disodori promo
      if (user.status === 'ONBOARDING' && !p._kontak_terkirim) continue;
      if (store.getLogRentang(jid, 1, tgl).some((l) => l.kategori === 'izin')) continue;
      const pesanUser = store.getHistory(jid, 8).filter((h) => h.role === 'user').map((h) => h.content).join('\n');
      if (POLA_LAGI_SUSAH.test(pesanUser) || deteksiTandaBahaya(pesanUser).length > 0) continue;

      const perluJagaGula = POLA_GULA_DARAH.test(`${p.kondisi_fisik_dan_cedera || ''} ${p.catatan_tambahan || ''}`);
      try {
        await kirimKeUser(jid, buatTeksPromoPenutup(promo, { hariIni: tgl, perluJagaGula }));
        store.updateUser(jid, { profil: { _promo_terakhir: tgl } });
        terkirim++;
      } catch (err) {
        console.error(`❌ Gagal kirim info promo ke ${jid}:`, err.message);
      }
    }
    return terkirim;
  }

  /**
   * Boleh mengajak ngobrol duluan? Tidak kalau user minta tidak, sedang rehat, baru saja ngobrol, sapaan sebelumnya
   * belum dibalas, atau pengingatnya sebentar lagi datang.
   */
  function bolehInisiatif(user, { tgl, jam, zona, sekarang }) {
    const p = user.profil || {};
    if (p._tanpa_inisiatif || sedangJeda(user, tgl) || terlaluLamaDiam(user, tgl)) return false;
    if (!user.plan?.disetujui_pada || user.plan.disetujui_pada >= tgl) return false;
    const target = jamInisiatifUser(user.jid, tgl, config.chat.jamInisiatif);
    if (!dalamJendela(jam, target, JENDELA_SUSUL_MENIT)) return false;

    const terakhirUser = store.getWaktuPesanTerakhir(user.jid, 'user');
    if (p._inisiatif_terakhir && !(terakhirUser > p._inisiatif_terakhir)) return false;
    const terakhir = store.getWaktuPesanTerakhir(user.jid);
    if (terakhir && sekarang.getTime() - new Date(terakhir).getTime() < INISIATIF_MIN_SEPI_MS) return false;
    if (store.getLogRentang(user.jid, 1, tgl).some((l) => l.kategori === 'izin')) return false;
    const hari = hariLokal(sekarang, zona);
    return !store.getJadwalUser(user.jid).some((j) => cocokHari(j.hari_pola, hari) && dalamJendela(j.jam_wib, jam, INISIATIF_JARAK_PENGINGAT_MENIT));
  }

  /**
   * 2f. Vita mengajak ngobrol duluan saat user sepi, maksimal sekali sehari dan tidak diulang sebelum dibalas.
   */
  async function jalankanInisiatif(sekarang = new Date()) {
    if (!config.chat.jamInisiatif) return 0;
    let terkirim = 0;
    for (const user of store.listUserAktif()) {
      const zona = zonaUser(user);
      const tgl = tanggalISO(sekarang, zona);
      if (!bolehInisiatif(user, { tgl, jam: jamMenitLokal(sekarang, zona), zona, sekarang })) continue;

      // Tandai dulu: apa pun hasilnya (gagal, SKIP), jangan dicoba lagi tiap menit di hari yang sama
      store.updateUser(user.jid, { profil: { _inisiatif_terakhir: sekarang.toISOString() } });
      try {
        const konteks = { history: store.getHistory(user.jid, 10), logs: store.getLogRentang(user.jid, 3, tgl), zona, sekarang };
        const pesan = await tulisPesan({ temperature: 0.8, system: buatPromptInisiatif(user, konteks), perintah: 'Tulis pesannya sekarang.' });
        if (!pesan || mintaLewati(pesan)) continue;
        await kirimKeUser(user.jid, pesan);
        terkirim++;
      } catch (err) {
        console.error(`❌ Gagal kirim sapaan inisiatif ke ${user.jid}:`, err.message);
      }
    }
    return terkirim;
  }

  function rencanaCukupLamaUntukRekap(user, tglHariIni) {
    const mulai = user?.plan?.disetujui_pada;
    return !mulai || selisihHariISO(mulai, tglHariIni) >= MIN_HARI_RENCANA_UNTUK_REKAP;
  }

  async function kirimRekapMember(user, tglHariIni) {
    const ringkasan = store.hitungRingkasanKonsistensi(user.jid, 7, tglHariIni);
    const logs = store.getLogRentang(user.jid, 7, tglHariIni);

    let pesan = null;
    try {
      pesan = await tulisPesan({
        tier: 'smart',
        temperature: 0.5,
        maxTokens: 1200,
        system: buatPromptEvaluasiMingguan(user, ringkasan, logs),
        perintah: 'Susun evaluasi mingguan sekarang.',
      });
    } catch (err) {
      console.error(`Fallback rekap mingguan ${user.jid}:`, err.message);
    }
    pesan ||= `Rekap mingguan: kamu tercatat aktif *${ringkasan.hariTercatat} dari 7 hari* terakhir (${ringkasan.totalLog} catatan) 📊\n\nMinggu depan rencananya mau gimana?\n1. Tetap\n2. Ringanin\n3. Naikin`;

    await kirimKeUser(user.jid, pesan);
    store.updateUser(user.jid, { terakhir_rekap_mingguan: tglHariIni });

    // Ajak pantau status sekali, setelah evaluasi pertama. Nama penandanya warisan versi lama, supaya yang sudah dikirimi tidak dapat dua kali
    if (!user.profil?._channel_terkirim) {
      await kirimKeUser(user.jid, buatTeksMemberResmi());
      store.updateUser(user.jid, { profil: { _channel_terkirim: true } });
    }
  }

  function komentarKonsistensi(hariTercatat) {
    if (hariTercatat >= 5) return 'Konsisten banget! 🔥 Kirim pujian singkat sekarang ya.';
    if (hariTercatat >= 3) return 'Tinggal sedikit lagi! 💪 Satu chat semangat dari kamu bakal kerasa banget.';
    return 'Agak sepi nih. Coba japri dia hari ini, tanya kabarnya dulu 💬';
  }

  /**
   * 3. Evaluasi mingguan (Minggu malam):
   *    - Member mendapat evaluasi mendalam (pakai AI_MODEL_SMART).
   *    - Team Hore mendapat ringkasan konsistensi singkat (tanpa angka medis sensitif).
   *    - Dilewati untuk user yang sedang jeda atau rencananya baru berjalan < 4 hari.
   */
  async function jalankanRekapMingguan(sekarang = new Date()) {
    const tglHariIni = tanggalISO(sekarang);
    let totalMember = 0;
    let totalHore = 0;

    for (const user of store.listUserAktif()) {
      if (user.terakhir_rekap_mingguan === tglHariIni || sedangJeda(user, tglHariIni)) continue;
      if (!rencanaCukupLamaUntukRekap(user, tglHariIni) || terlaluLamaDiam(user, tglHariIni)) continue;
      try {
        await kirimRekapMember(user, tglHariIni);
        totalMember++;
      } catch (err) {
        console.error(`❌ Gagal kirim rekap mingguan ke ${user.jid}:`, err.message);
      }
    }

    // Update singkat untuk Team Hore (privasi terjaga: hanya hari aktif, tanpa angka medis)
    for (const rel of store.listRelasiTeamHoreAktif()) {
      if (rel.terakhir_update_mingguan === tglHariIni) continue;
      if (sedangJeda({ jeda_sampai: rel.member_jeda_sampai, jeda_mulai: rel.member_jeda_mulai }, tglHariIni)) continue;
      const member = store.getUser(rel.member_jid);
      if (!rencanaCukupLamaUntukRekap(member, tglHariIni) || terlaluLamaDiam(member, tglHariIni)) continue;

      const ringkasan = store.hitungRingkasanKonsistensi(rel.member_jid, 7, tglHariIni);
      const pesan = [
        `Halo${rel.nama_supporter ? ` *${rel.nama_supporter}*` : ''}, ini kabar mingguan dari timmu 📣`,
        `Minggu ini *${rel.member_nama || 'temanmu'}* aktif *${ringkasan.hariTercatat} dari 7 hari*. ${komentarKonsistensi(ringkasan.hariTercatat)}`,
        // Ajakan ikut program hanya sekali, di kabar mingguan pertama, untuk yang belum jadi member
        !rel.terakhir_update_mingguan && store.getUser(rel.supporter_jid)?.status === 'SUPPORTER'
          ? 'Kamu sendiri kapan mulai? Biar saling jaga, balas *mulai* sekarang 😊'
          : '',
        '_Mau berhenti dikabari? Balas *stop*._',
      ]
        .filter(Boolean)
        .join('\n\n');

      try {
        await kirimKeUser(rel.supporter_jid, pesan);
        store.tandaiUpdateMingguanHoreTerkirim(rel.id, tglHariIni);
        totalHore++;
      } catch (err) {
        console.error(`❌ Gagal kirim update mingguan ke Team Hore ${rel.supporter_jid}:`, err.message);
      }
    }

    return { totalMember, totalHore };
  }

  // Penanda tugas harian yang sudah dijalankan hari ini (DB tetap jadi pengaman utama anti-dobel)
  const sudahJalan = { kendor: null, rekap: null };

  async function jalankanAman(nama, fn) {
    try {
      await fn();
    } catch (err) {
      console.error(`❌ Error cron ${nama}:`, err.message);
    }
  }

  /**
   * Satu putaran scheduler: pengingat tiap menit, tugas harian sekali sehari setelah jamnya (disusulkan maks 2 jam).
   */
  async function jalankanPutaran(sekarang = new Date()) {
    await jalankanAman('pengingat', () => jalankanCekPengingat(sekarang));
    await jalankanAman('promo penutup', () => jalankanPromoPenutup(sekarang));
    await jalankanAman('inisiatif ngobrol', () => jalankanInisiatif(sekarang));

    const tgl = tanggalISO(sekarang);
    const jam = jamMenitWIB(sekarang);

    if (sudahJalan.kendor !== tgl && dalamJendela(jam, config.teamHore.jamCekKendorWib, JENDELA_TUGAS_HARIAN_MENIT)) {
      sudahJalan.kendor = tgl;
      await jalankanAman('sapa kendor', () => jalankanSapaKendor(sekarang));
      await jalankanAman('cek kendor Team Hore', () => jalankanCekKendorTeamHore(sekarang));
      await jalankanAman('sapa onboarding', () => jalankanSapaOnboarding(sekarang));
      await jalankanAman('ingat undangan Team Hore', () => jalankanIngatUndangan(sekarang));
    }

    if (
      hariWIB(sekarang) === 'minggu' &&
      sudahJalan.rekap !== tgl &&
      dalamJendela(jam, config.teamHore.jamRekapMingguanWib, JENDELA_TUGAS_HARIAN_MENIT)
    ) {
      sudahJalan.rekap = tgl;
      await jalankanAman('rekap mingguan', () => jalankanRekapMingguan(sekarang));
    }
  }

  function mulai() {
    let sedangJalan = false;
    const task = cron.schedule(
      '* * * * *',
      async () => {
        // Jangan jalan paralel: putaran yang kelamaan (banyak panggilan AI) bisa bikin pengingat terkirim dobel.
        // Menit yang terlewat tetap tersusul lewat jendela susulan.
        if (sedangJalan) return;
        sedangJalan = true;
        try {
          await jalankanPutaran(new Date());
        } finally {
          sedangJalan = false;
        }
      },
      { timezone: ZONA_WAKTU },
    );

    console.log(
      `⏰ Scheduler aktif (WIB/WITA/WIT) | Cek kendor: ${config.teamHore.jamCekKendorWib} WIB | Rekap Minggu: ${config.teamHore.jamRekapMingguanWib} WIB`,
    );
    return task;
  }

  return {
    mulai,
    jalankanPutaran,
    jalankanCekPengingat,
    jalankanSapaKendor,
    jalankanCekKendorTeamHore,
    jalankanSapaOnboarding,
    jalankanIngatUndangan,
    jalankanPromoPenutup,
    jalankanInisiatif,
    jalankanRekapMingguan,
  };
}

module.exports = { buatScheduler };
