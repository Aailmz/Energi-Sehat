const fs = require('fs');
const config = require('./config');
const { bacaPromo } = require('./promo');
const { buatDb } = require('./db');
const { buatClientAi } = require('./llm');
const { buatMediaHandler } = require('./media');
const { buatAgent } = require('./agent');
const { buatEkstraktorProfil } = require('./ekstraktor');
const { buatScheduler } = require('./scheduler');
const { buatKoneksiWa } = require('./wa');

async function main() {
  if (!config.ai.apiKey || config.ai.apiKey === 'sk-xxxx') {
    console.error('❌ AI_API_KEY belum diisi. Salin .env.example menjadi .env lalu isi konfigurasi.');
    process.exit(1);
  }

  const store = buatDb(config.dbPath);
  const llm = buatClientAi(config.ai);
  const mediaHandler = buatMediaHandler(llm);

  let wa = null;
  const kirimPesan = async (jid, teks) => {
    if (!wa) throw new Error('WA belum siap');
    await wa.kirimPesan(jid, teks);
  };

  const agent = buatAgent({
    store,
    llm,
    kirimNotifKeJid: kirimPesan,
    simpanKontak: (jid, nama) => wa.simpanKontak(jid, nama),
    ekstraktor: buatEkstraktorProfil({ llm, store }),
  });

  wa = buatKoneksiWa({
    mediaHandler,
    onPesanSiap: (payload) => agent.prosesPesan(payload),
  });

  const scheduler = buatScheduler({
    store,
    llm,
    kirimPesan,
    jedaKirimMs: config.chat.jedaKirimOtomatisMs,
  });

  console.log(`🚀 Menjalankan ${config.botName}`);
  console.log(`   SMART : ${config.ai.modelSmart}`);
  console.log(`   CHEAP : ${config.ai.modelCheap}`);
  console.log(`   MEDIA : ${config.ai.modelMedia}`);
  console.log(`   Promo : ${bacaPromo() || '(tidak ada)'}`);
  console.log(`   Admin : ${config.adminJids.length ? `${config.adminJids.length} nomor` : '(belum diatur)'}`);
  console.log(`   Video sambutan: ${fs.existsSync(config.videoSambutan) ? 'aktif' : '(belum ada file)'}`);

  await wa.hubungkan();
  const cronTask = scheduler.mulai();

  const shutdown = () => {
    console.log('\n🛑 Menghentikan bot...');
    cronTask.stop();
    wa.tutup();
    store.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('❌ Fatal error:', err);
  process.exit(1);
});
