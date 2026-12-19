const OpenAI = require('openai');
const config = require('./config');

function buatClientAi(aiConfig = config.ai) {
  const client = new OpenAI({
    apiKey: aiConfig.apiKey || 'missing-key',
    baseURL: aiConfig.baseURL,
    timeout: 90_000,
    maxRetries: 1,
  });

  function pilihModel(tier = 'cheap') {
    if (tier === 'smart') return aiConfig.modelSmart;
    if (tier === 'media') return aiConfig.modelMedia;
    return aiConfig.modelCheap;
  }

  async function panggilChat({ tier = 'cheap', messages, tools, temperature = 0.6, maxTokens = 1600 }) {
    const model = pilihModel(tier);
    const payload = {
      model,
      messages,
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

    const completion = await client.chat.completions.create(payload);
    return completion;
  }

  return {
    client,
    pilihModel,
    panggilChat,
  };
}

module.exports = { buatClientAi };
