require('dotenv').config();
const config = require('../src/config');
const { buatClientAi } = require('../src/llm');

async function main() {
  if (!config.ai.apiKey || config.ai.apiKey === 'sk-xxxx') {
    console.error('❌ AI_API_KEY belum diisi di .env');
    process.exit(1);
  }

  const llm = buatClientAi(config.ai);
  console.log(`Base URL: ${config.ai.baseURL}`);

  for (const tier of ['cheap', 'smart', 'media']) {
    const model = llm.pilihModel(tier);
    process.stdout.write(`Menguji [${tier}] ${model} ... `);
    try {
      const res = await llm.panggilChat({
        tier,
        maxTokens: 200,
        messages: [{ role: 'user', content: 'Balas satu kata saja: OK' }],
      });
      const isi = res.choices?.[0]?.message?.content?.trim() || '(kosong)';
      console.log(`✅ ${isi.slice(0, 60)}`);
    } catch (err) {
      console.log(`❌ ${err.message}`);
    }
  }
}

main();
