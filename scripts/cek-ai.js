require('dotenv').config();
const config = require('../src/config');
const { buatClientAi } = require('../src/llm');
const { parseJsonDariTeks } = require('../src/ekstraktor');

// Tool sederhana untuk memastikan model & gateway mendukung function calling (dipakai di onboarding & harian)
const TOOL_UJI = {
  type: 'function',
  function: {
    name: 'catat_log_harian',
    description: 'Catat laporan aktivitas user ke database.',
    parameters: {
      type: 'object',
      properties: {
        kategori: { type: 'string', enum: ['olahraga', 'makanan', 'lainnya'] },
        ringkasan: { type: 'string' },
      },
      required: ['kategori', 'ringkasan'],
    },
  },
};

async function uji(label, fn) {
  process.stdout.write(`${label} ... `);
  try {
    console.log(await fn());
    return true;
  } catch (err) {
    console.log(`❌ ${err.message}`);
    return false;
  }
}

async function ujiBalasanSingkat(llm, tier) {
  const res = await llm.panggilChat({ tier, maxTokens: 200, messages: [{ role: 'user', content: 'Balas satu kata saja: OK' }] });
  const isi = res.choices?.[0]?.message?.content?.trim();
  if (!isi) throw new Error('balasan kosong');
  return `✅ ${isi.slice(0, 60)}`;
}

async function ujiToolCall(llm, tier) {
  const res = await llm.panggilChat({
    tier,
    maxTokens: 400,
    tools: [TOOL_UJI],
    messages: [
      { role: 'system', content: 'Kamu pencatat. Setiap user melapor aktivitas, WAJIB panggil tool catat_log_harian.' },
      { role: 'user', content: 'Tadi pagi aku jalan kaki 20 menit.' },
    ],
  });
  const panggilan = res.choices?.[0]?.message?.tool_calls?.[0];
  if (!panggilan) throw new Error('model tidak memanggil tool (cek dukungan function calling di gateway/model ini)');
  const args = JSON.parse(panggilan.function?.arguments || '{}');
  return `✅ ${panggilan.function.name}(${JSON.stringify(args).slice(0, 80)})`;
}

async function ujiJson(llm) {
  const res = await llm.panggilChat({
    tier: 'cheap',
    temperature: 0.1,
    maxTokens: 300,
    messages: [
      { role: 'system', content: 'Jawab HANYA dengan satu objek JSON tanpa teks lain.' },
      { role: 'user', content: 'User bilang: "aku Rina, 32 tahun, tinggal di Makassar". Keluarkan {"nama","umur","domisili"}.' },
    ],
  });
  const obj = parseJsonDariTeks(res.choices?.[0]?.message?.content);
  if (!obj) throw new Error('output bukan JSON yang bisa dibaca (ekstraktor profil akan gagal)');
  return `✅ ${JSON.stringify(obj).slice(0, 80)}`;
}

async function main() {
  if (!config.ai.apiKey || config.ai.apiKey === 'sk-xxxx') {
    console.error('❌ AI_API_KEY belum diisi di .env');
    process.exit(1);
  }

  const llm = buatClientAi(config.ai);
  console.log(`Base URL: ${config.ai.baseURL}\n`);

  const hasil = [];
  for (const tier of ['cheap', 'smart', 'media']) {
    hasil.push(await uji(`[${tier}] ${llm.pilihModel(tier)} balasan`, () => ujiBalasanSingkat(llm, tier)));
  }
  // Onboarding (smart) dan harian (cheap) bergantung pada tool calling
  for (const tier of ['smart', 'cheap']) {
    hasil.push(await uji(`[${tier}] ${llm.pilihModel(tier)} tool calling`, () => ujiToolCall(llm, tier)));
  }
  // Ekstraktor profil di belakang layar memakai tier cheap dengan output JSON
  hasil.push(await uji(`[cheap] ${llm.pilihModel('cheap')} output JSON`, () => ujiJson(llm)));

  const gagal = hasil.filter((ok) => !ok).length;
  console.log(gagal ? `\n⚠️ ${gagal} uji gagal. Bot bisa jalan tapi fitur terkait akan bermasalah.` : '\n🎉 Semua uji lolos.');
  process.exitCode = gagal ? 1 : 0;
}

main();
