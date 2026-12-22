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
  selisihHariISO,
  cocokHari,
  geserMenit,
} = require('./waktu');
const {
  buatPromptPengingat,
  buatPromptEvaluasiMingguan,
  buatPromptSapaKendor,
  buatPromptSapaOnboarding,
} = require('./prompts');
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
  return rapikanJawaban(res?.choices?.[0]?.message?.content);
}

// "SKIP", "SKIP.", "*skip*" -> true
function mintaLewati(teks) {
  return String(teks || '').replaceAll(/[^a-z]/gi, '').toUpperCase() === TOKEN_LEWATI;
}

function sapaanNama(user) {
  return user?.profil?.panggilan || user?.nama || '';
}

function buatScheduler({ store, llm, kirimPesan }) {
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
      const acuan = tanggalAcuanTerbaru(
        [
          store.getTanggalLogTerakhir(user.jid),
          user.terakhir_interaksi,
          user.jeda_sampai,
          user.plan?.disetujui_pada,
          user.dibuat_pada ? tanggalISO(new Date(user.dibuat_pada)) : null,
        ],
        tglHariIni,
      );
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
      pesan ||= `Halo${nama ? ` ${nama}` : ''}, beberapa hari ini sepi nih. Nggak apa-apa kok, kalau mau kita mulai lagi dari versi paling ringan, atau kalau lagi butuh rehat bilang aja *jeda dulu* ya.`;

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

      const namaMember = rel.member_nama || 'temanmu';
      const pesan = [
        `Halo *${rel.nama_supporter || 'Team Hore'}*,`,
        `Kayaknya *${namaMember}* lagi mulai kendor nih, udah *${hariKosong} hari* belum ada kabar aktivitasnya.`,
        'Kalau lagi senggang, boleh tolong dijapri atau disemangatin lagi ya biar semangatnya balik!',
      ].join('\n\n');

      try {
        await kirimPesan(rel.supporter_jid, pesan);
        store.tandaiAlertKendorTerkirim(rel.id, tglHariIni);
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
      pesan ||= `Halo${nama ? ` ${nama}` : ''}, obrolan kita kemarin sempat kepotong ya. Kalau mau lanjut, balas aja kapan pun, santai kok.`;

      try {
        await kirimKeUser(user.jid, pesan);
        terkirim++;
      } catch (err) {
        console.error(`❌ Gagal kirim sapa onboarding ke ${user.jid}:`, err.message);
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
    pesan ||= `Rekap mingguan: kamu tercatat aktif *${ringkasan.hariTercatat} dari 7 hari* terakhir (${ringkasan.totalLog} catatan). Rencana dan jadwal sekarang sudah pas, atau mau disesuaikan?`;

    await kirimKeUser(user.jid, pesan);
    store.updateUser(user.jid, { terakhir_rekap_mingguan: tglHariIni });
  }

  function komentarKonsistensi(hariTercatat) {
    if (hariTercatat >= 5) return 'Mantap banget konsistensinya minggu ini! Boleh banget dikasih apresiasi.';
    if (hariTercatat >= 3) return 'Lumayan berjalan, semangat sedikit lagi biar makin konsisten minggu depan.';
    return 'Minggu ini agak sepi nih, boleh dijapri buat kasih semangat lagi ya.';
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
      if (!rencanaCukupLamaUntukRekap(user, tglHariIni)) continue;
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
      if (!rencanaCukupLamaUntukRekap(store.getUser(rel.member_jid), tglHariIni)) continue;

      const ringkasan = store.hitungRingkasanKonsistensi(rel.member_jid, 7, tglHariIni);
      const pesan = [
        `Update mingguan *Team Hore* untuk *${rel.nama_supporter || 'Team Hore'}*:`,
        `Minggu ini *${rel.member_nama || 'temanmu'}* tercatat aktif *${ringkasan.hariTercatat} dari 7 hari* di *${config.botName}*. ${komentarKonsistensi(ringkasan.hariTercatat)}`,
      ].join('\n\n');

      try {
        await kirimPesan(rel.supporter_jid, pesan);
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

    const tgl = tanggalISO(sekarang);
    const jam = jamMenitWIB(sekarang);

    if (sudahJalan.kendor !== tgl && dalamJendela(jam, config.teamHore.jamCekKendorWib, JENDELA_TUGAS_HARIAN_MENIT)) {
      sudahJalan.kendor = tgl;
      await jalankanAman('sapa kendor', () => jalankanSapaKendor(sekarang));
      await jalankanAman('cek kendor Team Hore', () => jalankanCekKendorTeamHore(sekarang));
      await jalankanAman('sapa onboarding', () => jalankanSapaOnboarding(sekarang));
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
    jalankanRekapMingguan,
  };
}

module.exports = { buatScheduler };
