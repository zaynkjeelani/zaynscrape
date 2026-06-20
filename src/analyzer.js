const Anthropic = require('@anthropic-ai/sdk');
const db = require('./db');

async function analyze(topic, sourceIds, apiKey, onChunk) {
  // Gather latest snapshots for selected sources
  const sources = sourceIds.map(id => db.getSource(id)).filter(Boolean);
  const dataBlocks = [];

  for (const src of sources) {
    const snap = db.getLatestSnapshot(src.id);
    if (!snap || !snap.raw_json) continue;
    let records;
    try { records = JSON.parse(snap.raw_json); } catch { continue; }

    const scraped = new Date(snap.scraped_at * 1000).toISOString();
    dataBlocks.push(`--- Source: ${src.name} (${src.url}) | Scraped: ${scraped} ---\n${JSON.stringify(records.slice(0, 100), null, 2)}`);
  }

  if (dataBlocks.length === 0) throw new Error('No data available — scrape your sources first.');

  const prompt = `You are an expert analyst and forecaster. You have been given structured data scraped from multiple web sources. Your job is to analyze this data in the context of the user's research topic and provide:

1. Key observations and trends in the data
2. Statistical patterns or anomalies worth noting
3. Your probability estimate for any prediction-market-relevant outcomes (express as percentages with confidence ranges)
4. What additional sources or data would strengthen the analysis
5. A bottom-line verdict: what does this data suggest?

Research topic: ${topic}

Scraped data:
${dataBlocks.join('\n\n')}

Be specific, cite data points, and flag if data is thin or potentially biased. Format your response with clear sections.`;

  const client = new Anthropic({ apiKey });

  const stream = await client.messages.stream({
    model: 'claude-sonnet-4-6',
    max_tokens: 4000,
    messages: [{ role: 'user', content: prompt }]
  });

  let fullText = '';
  for await (const chunk of stream) {
    if (chunk.type === 'content_block_delta' && chunk.delta?.text) {
      fullText += chunk.delta.text;
      onChunk?.(chunk.delta.text);
    }
  }

  db.saveAnalysis(topic, sourceIds, fullText);
  return fullText;
}

module.exports = { analyze };
