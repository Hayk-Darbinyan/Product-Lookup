// lib/tavilySearch.js
// Tavily is a search API built for AI agents - free tier: 1,000 credits/month,
// no credit card required, recurring monthly. Returns clean extracted content
// instead of raw SERP snippets, which works well as input to an LLM.
// Get a free key at https://tavily.com (dashboard shows it after signup).

const fetch = require('node-fetch');

const TAVILY_API_KEY = process.env.TAVILY_API_KEY;

async function searchSnippets(query, numResults = 5) {
  if (!TAVILY_API_KEY) {
    throw new Error('TAVILY_API_KEY not set in .env');
  }

  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TAVILY_API_KEY}`
    },
    body: JSON.stringify({
      query,
      max_results: numResults,
      search_depth: 'basic' // 1 credit per request; 'advanced' costs 2 credits
    })
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Tavily API error: ${res.status} ${text}`);
  }

  const json = await res.json();

  if (!json.results) return [];

  return json.results.map((item) => ({
    title: item.title,
    snippet: item.content,
    link: item.url
  }));
}

module.exports = { searchSnippets };