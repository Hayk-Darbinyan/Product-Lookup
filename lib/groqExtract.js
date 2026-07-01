// lib/groqExtract.js
// Uses Groq's free-tier API (OpenAI-compatible) to read search result snippets
// and extract a single clean value for a requested product feature.
// Get a free API key at https://console.groq.com

const fetch = require('node-fetch');

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_MODEL = process.env.GROQ_MODEL || 'llama-3.1-8b-instant';

const MAX_SNIPPET_CHARS = 250; // keep prompts small to stay under the free-tier TPM limit

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function extractFeatureValue(productName, featureLabel, snippets, retries = 2) {
  if (!GROQ_API_KEY) {
    throw new Error('GROQ_API_KEY not set in .env');
  }

  if (!snippets || snippets.length === 0) {
    return 'Not found';
  }

  // Trim to keep the prompt small - only need enough text to find one spec value.
  const trimmedSnippets = snippets.slice(0, 3).map((s) => ({
    ...s,
    snippet: (s.snippet || '').slice(0, MAX_SNIPPET_CHARS)
  }));

  const context = trimmedSnippets
    .map((s, i) => `[${i + 1}] ${s.title}\n${s.snippet}`)
    .join('\n\n');

  const prompt = `Product: ${productName}
Requested specification: ${featureLabel}

Search results:
${context}

Output ONLY the value of "${featureLabel}" for this product, nothing else.
If not clearly found in the results above, output exactly: Not found`;

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${GROQ_API_KEY}`
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0,
      max_tokens: 30
    })
  });

  if (res.status === 429) {
    if (retries > 0) {
      // Back off and retry - free tier TPM limit resets quickly.
      await sleep(3000);
      return extractFeatureValue(productName, featureLabel, snippets, retries - 1);
    }
    return 'Rate limited, try again in a moment';
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Groq API error: ${res.status} ${text}`);
  }

  const json = await res.json();
  const value = json.choices?.[0]?.message?.content?.trim();
  return value || 'Not found';
}

module.exports = { extractFeatureValue };