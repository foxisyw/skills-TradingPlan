#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// tools/web-search.mjs — Brave Search API wrapper
// Source: api/chat.js webSearch()
//
// Usage:
//   node web-search.mjs --query "BTC latest news today"
//   node web-search.mjs --query "Ethereum merge update" --count 10
//   node web-search.mjs --help
//
// Requires: BRAVE_API_KEY in .env or environment
// ═══════════════════════════════════════════════════════════════

import { parseArgs } from 'node:util';
import { config } from 'dotenv';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: join(__dirname, '..', '.env') });

const BRAVE_SEARCH_KEY = process.env.BRAVE_API_KEY || '';

export async function webSearch(query, count = 5) {
  if (!BRAVE_SEARCH_KEY) {
    throw new Error('BRAVE_API_KEY not configured. Set it in .env or environment.');
  }

  const res = await fetch(
    `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${count}&freshness=pw`,
    {
      headers: {
        'X-Subscription-Token': BRAVE_SEARCH_KEY,
        'Accept': 'application/json',
      },
    }
  );

  const data = await res.json();

  if (data.web?.results && data.web.results.length > 0) {
    return {
      query,
      resultCount: data.web.results.length,
      results: data.web.results.map(r => ({
        title: r.title,
        description: r.description,
        url: r.url,
      })),
    };
  }

  return { query, resultCount: 0, results: [] };
}

// ─── CLI ─────────────────────────────────────────────────────

const HELP = `
web-search.mjs — Search the web via Brave Search API

Usage:
  node web-search.mjs --query "BTC latest news"
  node web-search.mjs --query "crypto market sentiment" --count 10

Options:
  --query, -q    Search query (required)
  --count, -c    Number of results (default: 5, max: 20)
  --format, -f   Output format: json (default) or text
  --help, -h     Show this help

Requires:
  BRAVE_API_KEY in .env or environment variable
`.trim();

if (process.argv[1]?.endsWith('web-search.mjs')) {
  let args;
  try {
    args = parseArgs({
      options: {
        query:  { type: 'string', short: 'q' },
        count:  { type: 'string', short: 'c', default: '5' },
        format: { type: 'string', short: 'f', default: 'json' },
        help:   { type: 'boolean', short: 'h', default: false },
      },
      strict: true,
    });
  } catch (err) {
    console.error(`Error: ${err.message}`);
    console.log(HELP);
    process.exit(1);
  }

  if (args.values.help) { console.log(HELP); process.exit(0); }

  if (!args.values.query) {
    console.error('Error: --query is required.');
    process.exit(1);
  }

  try {
    const result = await webSearch(args.values.query, parseInt(args.values.count) || 5);

    if (args.values.format === 'text') {
      if (result.results.length === 0) {
        console.log(`No results found for "${result.query}".`);
      } else {
        for (const r of result.results) {
          console.log(`[${r.title}]`);
          console.log(r.description);
          console.log(`Source: ${r.url}\n`);
        }
      }
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
  } catch (err) {
    console.error(`Failed: ${err.message}`);
    process.exit(1);
  }
}
