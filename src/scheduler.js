const cron = require('node-cron');
const config = require('./config');
const {
  ZONA_WAKTU,
  tanggalISO,
  jamMenitWIB,
  hariWIB,
  selisihHariISO,
  cocokHari,
} = require('./waktu');
const { buatPromptPengingat, buatPromptEvaluasiMingguan } = require('./prompts');
const { rapikanJawaban } = require('./agent');
const { sedangJeda } = require('./db');

function buatScheduler({ store, llm, kirimPesan }) {
  async function generatePesanPengingat(user, jadwal) {
    try {
      const res = await llm.panggilChat({
        tier: 'cheap',
        temperature: 0.6,
        maxTokens: 350,
        messages: [
          { role: 'system', content: buatPromptPengingat(user, jadwal) },
          { role: 'user', content: 'Buat pesan pengingat sekarang.' },
        ],
      });
      const teks = rapikanJawaban(res.choices?.[0]?.message?.content);
      if (teks) return teks;
    } catch (err) {
      console.error('Fallback pengingat (LLM gagal):', err.message);
    }

    const sapaan = user.nama ? `Halo ${user.nama}, ` : '';
    return `${sapaan}waktunya *${jadwal.nama_rutinitas}* (${jadwal.jam_wib} WIB). Balas singkat kalau sudah selesai atau ada kendala ya.`;
  }

  /**
   * 1. Cek semua jadwal user yang jatuh tempo di menit ini (WIB).
   */
  async function jalankanCekPengingat(sekarang = new Date()) {
    const tgl = tanggalISO(sekarang);
    const jam = jamMenitWIB(sekarang);
    const hari = hariWIB(sekarang);

    const kandidat = store.getJadwalJatuhTempo(jam, tgl);
    let terkirim = 0;

    for (const j of kandidat) {
      if (!cocokHari(j.hari_pola, hari)) continue;

      const user = store.getUser(j.user_jid);
      if (!user || user.status !== 'AKTIF' || sedangJeda(user, tgl)) continue;

      const pesan = await generatePesanPengingat(user, j);
      try {
        await kirimPesan(j.user_jid, pesan);
        store.tandaiJadwalTerkirim(j.id, tgl);
        store.tambahHistory(j.user_jid, 'assistant', pesan);
        terkirim++;
      } catch (err) {
        console.error(`❌ Gagal kirim pengingat ke ${j.user_jid}:`, err.message);
      }
    }

    return terkirim;
  }

  /**
   * 2. Deteksi member yang mulai kendor -> kabari Team Hore (dengan cooldown).
   */
  async function jalankanCekKendorTeamHore(sekarang = new Date()) {
    const tglHariIni = tanggalISO(sekarang);
    const relasiList = store.listRelasiTeamHoreAktif();
    let terkirim = 0;

    for (const rel of relasiList) {
      // Cek cooldown agar Team Hore tidak di-spam
      if (rel.terakhir_alert_kendor) {
        const jedaAlert = selisihHariISO(rel.terakhir_alert_kendor, tglHariIni);
        if (jedaAlert < config.teamHore.cooldownAlertHari) continue;
      }

      // Member yang sedang jeda tidak dianggap kendor; hitungan dimulai lagi setelah jeda berakhir
      if (sedangJeda({ jeda_sampai: rel.member_jeda_sampai }, tglHariIni)) continue;

      const tglLogTerakhir = store.getTanggalLogTerakhir(rel.member_jid);
      const tglAcuan = [tglLogTerakhir || tanggalISO(new Date(rel.member_dibuat_pada)), rel.member_jeda_sampai]
        .filter(Boolean)
        .sort()
        .pop();
      const hariKosong = selisihHariISO(tglAcuan, tglHariIni);
      const batas = rel.batas_hari_kendor || config.teamHore.batasHariKendor;

      if (hariKosong < batas) continue;

      const namaMember = rel.member_nama || 'temanmu';
      const namaSup = rel.nama_supporter || 'Team Hore';

      const pesan = [
        `Halo *${namaSup}*,`,
        `Kayaknya *${namaMember}* lagi mulai kendor nih, udah *${hariKosong} hari* belum ada kabar aktivitasnya.`,
        `Kalau lagi senggang, boleh tolong dijapri atau disemangatin lagi ya biar semangatnya balik!`,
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
   * 3. Evaluasi mingguan (Minggu malam):
   *    - Member mendapat evaluasi mendalam (pakai AI_MODEL_SMART).
   *    - Team Hore mendapat ringkasan konsistensi singkat (tanpa angka medis sensitif).
   */
  async function jalankanRekapMingguan(sekarang = new Date()) {
    const tglHariIni = tanggalISO(sekarang);
    let totalMember = 0;
    let totalHore = 0;

    const users = store.listUserAktif();
    for (const user of users) {
      if (user.terakhir_rekap_mingguan === tglHariIni || sedangJeda(user, tglHariIni)) continue;

      const ringkasan = store.hitungRingkasanKonsistensi(user.jid, 7, tglHariIni);
      const logs = store.getLogRentang(user.jid, 7, tglHariIni);

      let pesan;
      try {
        const res = await llm.panggilChat({
          tier: 'smart',
          temperature: 0.5,
          maxTokens: 1200,
          messages: [
            { role: 'system', content: buatPromptEvaluasiMingguan(user, ringkasan, logs) },
            { role: 'user', content: 'Susun evaluasi mingguan sekarang.' },
          ],
        });
        pesan = rapikanJawaban(res.choices?.[0]?.message?.content);
      } catch (err) {
        console.error(`Fallback rekap mingguan ${user.jid}:`, err.message);
      }

      if (!pesan) {
        pesan = `Rekap mingguan: kamu tercatat aktif *${ringkasan.hariTercatat} dari 7 hari* terakhir (${ringkasan.totalLog} catatan). Apakah jadwal & plan sekarang sudah pas atau perlu disesuaikan?`;
      }

      try {
        await kirimPesan(user.jid, pesan);
        store.updateUser(user.jid, { terakhir_rekap_mingguan: tglHariIni });
        store.tambahHistory(user.jid, 'assistant', pesan);
        totalMember++;
      } catch (err) {
        console.error(`❌ Gagal kirim rekap mingguan ke ${user.jid}:`, err.message);
      }
    }

    // Update singkat untuk Team Hore (privasi terjaga: hanya hari aktif, tanpa angka medis)
    const relasiList = store.listRelasiTeamHoreAktif();
    for (const rel of relasiList) {
      if (rel.terakhir_update_mingguan === tglHariIni) continue;
      if (sedangJeda({ jeda_sampai: rel.member_jeda_sampai }, tglHariIni)) continue;
      const ringkasan = store.hitungRingkasanKonsistensi(rel.member_jid, 7, tglHariIni);
      const namaMember = rel.member_nama || 'temanmu';
      const namaSup = rel.nama_supporter || 'Team Hore';

      const komentar =
        ringkasan.hariTercatat >= 5
          ? 'Mantap banget konsistensinya minggu ini! Boleh banget dikasih apresiasi.'
          : ringkasan.hariTercatat >= 3
            ? 'Lumayan berjalan, semangat sedikit lagi biar makin konsisten minggu depan.'
            : 'Minggu ini agak sepi nih, boleh dijapri buat kasih semangat lagi ya.';

      const pesan = [
        `Update mingguan *Team Hore* untuk *${namaSup}*:`,
        `Minggu ini *${namaMember}* tercatat aktif *${ringkasan.hariTercatat} dari 7 hari* di *${config.botName}*. ${komentar}`,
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

  function mulai() {
    const task = cron.schedule(
      '* * * * *',
      async () => {
        const sekarang = new Date();
        const jam = jamMenitWIB(sekarang);
        const hari = hariWIB(sekarang);

        try {
          await jalankanCekPengingat(sekarang);
        } catch (err) {
          console.error('❌ Error cron pengingat:', err.message);
        }

        if (jam === config.teamHore.jamCekKendorWib) {
          try {
            await jalankanCekKendorTeamHore(sekarang);
          } catch (err) {
            console.error('❌ Error cron cek kendor Team Hore:', err.message);
          }
        }

        if (hari === 'minggu' && jam === config.teamHore.jamRekapMingguanWib) {
          try {
            await jalankanRekapMingguan(sekarang);
          } catch (err) {
            console.error('❌ Error cron rekap mingguan:', err.message);
          }
        }
      },
      { timezone: ZONA_WAKTU },
    );

    console.log(`⏰ Scheduler aktif (WIB) | Cek kendor: ${config.teamHore.jamCekKendorWib} | Rekap Minggu: ${config.teamHore.jamRekapMingguanWib}`);
    return task;
  }

  return {
    mulai,
    jalankanCekPengingat,
    jalankanCekKendorTeamHore,
    jalankanRekapMingguan,
  };
}

module.exports = { buatScheduler };
