require('dotenv').config();
const readline = require('readline');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { buatDb } = require('./db');
const { buatClientAi } = require('./llm');
const { buatMediaHandler } = require('./media');
const { buatAgent } = require('./agent');
const { buatEkstraktorProfil } = require('./ekstraktor');

const DB_SIM = path.join(config.dirData, 'sim.db');

function teksPesan(pesan) {
  if (typeof pesan === 'string') return pesan;
  return pesan.videoNote ? `[Video note: ${pesan.videoNote}]` : `[Kartu kontak: ${pesan.kontak.nama} (+${pesan.kontak.nomor})]`;
}

async function main() {
  if (!config.ai.apiKey || config.ai.apiKey === 'sk-xxxx') {
    console.error('❌ Isi AI_API_KEY di .env terlebih dahulu (salin dari .env.example).');
    process.exit(1);
  }

  const store = buatDb(DB_SIM);
  const llm = buatClientAi(config.ai);
  const media = buatMediaHandler(llm);

  let currentUser = { jid: '6281110001@s.whatsapp.net', nama: null };

  const agent = buatAgent({
    store,
    llm,
    kirimNotifKeJid: async (targetJid, pesan) => {
      console.log(`\n🔔 [NOTIF KE ${targetJid}]\n${pesan}\n`);
    },
    ekstraktor: buatEkstraktorProfil({ llm, store }),
  });

  console.log('===============================================');
  console.log(`  SIMULATOR TERMINAL - ${config.botName}`);
  console.log(`  SMART : ${config.ai.modelSmart}`);
  console.log(`  CHEAP : ${config.ai.modelCheap}`);
  console.log(`  MEDIA : ${config.ai.modelMedia}`);
  console.log('===============================================');
  console.log('Perintah simulator:');
  console.log('  /as <nama>       Ganti user aktif (untuk tes Team Hore)');
  console.log('  /status          Lihat profil & plan user aktif');
  console.log('  /jadwal          Lihat jadwal pengingat user aktif');
  console.log('  /log             Lihat log 7 hari terakhir');
  console.log('  /foto <path>     Simulasi kirim foto (makanan/tensi/timbangan)');
  console.log('  /reset           Hapus total data user aktif (ulang onboarding dari nol)');
  console.log('  /exit            Keluar\n');

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  const promptUser = () => {
    const label = currentUser.nama || 'User';
    rl.question(`[${label}] > `, async (input) => {
      const teks = input.trim();
      if (!teks) return promptUser();

      if (teks === '/exit') {
        await agent.tungguSemuaEkstraksi();
        store.close();
        rl.close();
        return;
      }

      if (teks.startsWith('/as ')) {
        const namaBaru = teks.slice(4).trim();
        if (namaBaru === '-' || namaBaru.toLowerCase() === 'anon') {
          currentUser = { jid: `sim_anon_${Date.now()}@s.whatsapp.net`, nama: null };
          console.log(`👤 Beralih ke user tanpa nama (${currentUser.jid})\n`);
        } else {
          const slug = namaBaru.toLowerCase().replace(/[^a-z0-9]/g, '') || 'user';
          currentUser = { jid: `sim_${slug}@s.whatsapp.net`, nama: namaBaru };
          console.log(`👤 Beralih ke user: ${currentUser.nama} (${currentUser.jid})\n`);
        }
        return promptUser();
      }

      if (teks === '/status') {
        await agent.tungguSemuaEkstraksi();
        console.log('\n📋 STATUS USER:', JSON.stringify(store.getUser(currentUser.jid), null, 2), '\n');
        return promptUser();
      }

      if (teks === '/jadwal') {
        console.log('\n⏰ JADWAL:', JSON.stringify(store.getJadwalUser(currentUser.jid), null, 2), '\n');
        return promptUser();
      }

      if (teks === '/log') {
        console.log('\n📝 LOG 7 HARI:', JSON.stringify(store.getLogRentang(currentUser.jid, 7), null, 2), '\n');
        return promptUser();
      }

      if (teks === '/reset') {
        await agent.tungguSemuaEkstraksi();
        store.hapusUser(currentUser.jid);
        console.log('🧹 Data user (profil, plan, jadwal, log, & riwayat chat) direset total.\n');
        return promptUser();
      }

      let pesanKirim = teks;
      let sumber = 'teks';

      if (teks.startsWith('/foto ')) {
        const filePath = teks.slice(6).trim().replace(/^["']|["']$/g, '');
        if (!fs.existsSync(filePath)) {
          console.log(`❌ File tidak ditemukan: ${filePath}\n`);
          return promptUser();
        }
        console.log('📷 Membaca foto dengan model media...');
        try {
          const buf = fs.readFileSync(filePath);
          const hasilFoto = await media.bacaFotoKesehatan(buf, 'image/jpeg', '');
          console.log(`🔎 Hasil baca foto:\n${hasilFoto}\n`);
          pesanKirim = `[User mengirim foto]\nHasil analisis foto:\n${hasilFoto}`;
          sumber = 'foto';
        } catch (err) {
          console.log(`❌ Gagal baca foto: ${err.message}\n`);
          return promptUser();
        }
      }

      process.stdout.write('🤖 ...');
      const balasan = await agent.prosesPesan({
        jid: currentUser.jid,
        teks: pesanKirim,
        namaPengirim: currentUser.nama,
        sumber,
      });
      readline.clearLine(process.stdout, 0);
      readline.cursorTo(process.stdout, 0);

      for (let i = 0; i < balasan.length; i++) {
        const tag = balasan.length > 1 ? ` [${i + 1}/${balasan.length}]` : '';
        const isi = teksPesan(balasan[i]);
        console.log(`\n💬 [${config.botName}${tag}]\n${isi}`);
      }
      console.log('');

      promptUser();
    });
  };

  promptUser();
}

main();
