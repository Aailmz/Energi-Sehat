const OpenAI = require('openai');
const config = require('./config');

// Kalau model reasoning kehabisan token sebelum sempat menulis jawaban, ulang sekali dengan batas lebih besar
const KELIPATAN_ULANG_TOKEN = 3;
const MAKS_TOKEN_ULANG = 4000;

function jawabanKosongKarenaBatas(completion) {
  const pilihan = completion?.choices?.[0];
  return pilihan?.finish_reason === 'length' && !pilihan.message?.content && !pilihan.message?.tool_calls?.length;
}

function buatClientAi(aiConfig = config.ai, { client: clientKustom = null } = {}) {
  const client =
    clientKustom ||
    new OpenAI({
      apiKey: aiConfig.apiKey || 'missing-key',
      baseURL: aiConfig.baseURL,
      timeout: 90_000,
      maxRetries: 1,
    });
  // Model yang terbukti menolak parameter reasoning_effort: jangan dikirimi lagi
  const modelTolakReasoning = new Set();

  function pilihModel(tier = 'cheap') {
    if (tier === 'smart') return aiConfig.modelSmart;
    if (tier === 'media') return aiConfig.modelMedia;
    return aiConfig.modelCheap;
  }

  function reasoningUntuk(tier) {
    const daftar = aiConfig.reasoning || {};
    return String(daftar[tier] || '').trim();
  }

  async function kirim(payload) {
    if (!payload.reasoning_effort) return client.chat.completions.create(payload);
    try {
      return await client.chat.completions.create(payload);
    } catch (err) {
      if (err?.status !== 400) throw err;
      // Mungkin model/gateway ini tidak kenal reasoning_effort: coba sekali tanpa parameter itu
      const { reasoning_effort: _abaikan, ...tanpaReasoning } = payload;
      const hasil = await client.chat.completions.create(tanpaReasoning);
      modelTolakReasoning.add(payload.model);
      console.warn(`⚠️ Model ${payload.model} menolak reasoning_effort; parameter itu tidak dikirim lagi.`);
      return hasil;
    }
  }

  // Emoji terdiri dari dua kode; kalau teks terpotong tepat di tengahnya, gateway menolak seluruh permintaan (400)
  function tanpaEmojiTerpotong(pesan) {
    return typeof pesan?.content === 'string' ? { ...pesan, content: pesan.content.replace(/\p{Surrogate}/gu, '') } : pesan;
  }

  async function panggilChat({ tier = 'cheap', messages, tools, temperature = 0.6, maxTokens = 1600 }) {
    const model = pilihModel(tier);
    const payload = {
      model,
      messages: messages.map(tanpaEmojiTerpotong),
      max_tokens: maxTokens,
    };

    // Beberapa model reasoning tidak menerima temperature custom tertentu; tetap aman untuk kebanyakan gateway.
    if (temperature !== undefined) {
      payload.temperature = temperature;
    }
    if (tools && tools.length > 0) {
      payload.tools = tools;
      payload.tool_choice = 'auto';
    }
    // Kendali "berpikir" model reasoning per tier (misal "none" supaya obrolan cepat & token tidak habis untuk reasoning)
    const effort = reasoningUntuk(tier);
    if (effort && !modelTolakReasoning.has(model)) {
      payload.reasoning_effort = effort;
    }

    let completion = await kirim(payload);
    if (jawabanKosongKarenaBatas(completion) && maxTokens < MAKS_TOKEN_ULANG) {
      const batasBaru = Math.min(MAKS_TOKEN_ULANG, maxTokens * KELIPATAN_ULANG_TOKEN);
      console.warn(`⚠️ ${model} kehabisan token sebelum menjawab (${maxTokens}); diulang dengan ${batasBaru}.`);
      completion = await kirim({ ...payload, max_tokens: batasBaru });
    }
    return completion;
  }

  return {
    client,
    pilihModel,
    panggilChat,
  };
}

module.exports = { buatClientAi };
