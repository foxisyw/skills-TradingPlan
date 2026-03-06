// ═══════════════════════════════════════════════════════════════
// OKX API Authentication — HMAC-SHA256 signing for REST requests
// Standalone module for OpenClaw skill tools
// Supports multi-account: demo (simulated) and live (sub-account)
//
// Credentials loaded from:
//   1. Environment variables (OKX_API_KEY, OKX_SECRET_KEY, etc.)
//   2. ~/.okx/config.toml (shared with okx-trade-mcp / okx-trade-cli)
// ═══════════════════════════════════════════════════════════════

import crypto from 'crypto';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { homedir } from 'os';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';

// Load .env from skill root
const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: join(__dirname, '..', '.env') });

function parseTomlProfiles() {
  const configPath = join(homedir(), '.okx', 'config.toml');
  if (!existsSync(configPath)) return null;
  try {
    const raw = readFileSync(configPath, 'utf-8');
    const profiles = {};
    let currentProfile = null;
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('#') || trimmed === '') continue;
      const profileMatch = trimmed.match(/^\[profiles\.(\w+)\]$/);
      if (profileMatch) {
        currentProfile = profileMatch[1];
        profiles[currentProfile] = {};
        continue;
      }
      if (currentProfile && trimmed.includes('=')) {
        const eqIdx = trimmed.indexOf('=');
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (val === 'true') val = true;
        else if (val === 'false') val = false;
        profiles[currentProfile][key] = val;
      }
    }
    return profiles;
  } catch (e) {
    console.warn('Failed to parse ~/.okx/config.toml:', e.message);
    return null;
  }
}

function loadAccounts() {
  const tomlProfiles = parseTomlProfiles();

  const demoToml = tomlProfiles?.demo || {};
  const liveToml = tomlProfiles?.live || {};

  return {
    demo: {
      apiKey:     process.env.OKX_API_KEY     || demoToml.api_key     || '',
      secretKey:  process.env.OKX_SECRET_KEY  || demoToml.secret_key  || '',
      passphrase: process.env.OKX_PASSPHRASE  || demoToml.passphrase  || '',
      simulated: true,
    },
    live: {
      apiKey:     process.env.OKX_LIVE_API_KEY     || liveToml.api_key     || '',
      secretKey:  process.env.OKX_LIVE_SECRET_KEY  || liveToml.secret_key  || '',
      passphrase: process.env.OKX_LIVE_PASSPHRASE  || liveToml.passphrase  || '',
      simulated: false,
    },
  };
}

const ACCOUNTS = loadAccounts();
const OKX_BASE_URL = 'https://www.okx.com';

export function getAccountInfo(accountId) {
  const id = ACCOUNTS[accountId] ? accountId : 'demo';
  return {
    id,
    label: id === 'demo' ? 'OKX Demo Account' : 'OKX Live Sub-Account',
    simulated: ACCOUNTS[id].simulated,
  };
}

function getAccount(accountId) {
  return ACCOUNTS[accountId] || ACCOUNTS.demo;
}

export function getTimestamp() {
  return new Date().toISOString();
}

export function sign(timestamp, method, requestPath, body = '', accountId) {
  const acct = getAccount(accountId);
  const prehash = timestamp + method.toUpperCase() + requestPath + body;
  return crypto.createHmac('sha256', acct.secretKey).update(prehash).digest('base64');
}

export function getHeaders(method, requestPath, body = '', accountId) {
  const acct = getAccount(accountId);
  const timestamp = getTimestamp();
  const signature = sign(timestamp, method, requestPath, body, accountId);
  const headers = {
    'Content-Type': 'application/json',
    'OK-ACCESS-KEY': acct.apiKey,
    'OK-ACCESS-SIGN': signature,
    'OK-ACCESS-TIMESTAMP': timestamp,
    'OK-ACCESS-PASSPHRASE': acct.passphrase,
  };
  if (acct.simulated) {
    headers['x-simulated-trading'] = '1';
  }
  return headers;
}

export async function okxRequest(method, path, body = null, accountId) {
  const bodyStr = body ? JSON.stringify(body) : '';
  const headers = getHeaders(method, path, bodyStr, accountId);
  const url = `${OKX_BASE_URL}${path}`;

  const options = { method, headers };
  if (body && method !== 'GET') {
    options.body = bodyStr;
  }

  const res = await fetch(url, options);
  const data = await res.json();

  if (data.code !== '0') {
    const subErr = data.data?.[0];
    const errMsg = subErr?.sMsg || data.msg || 'Unknown OKX error';
    const errCode = subErr?.sCode || data.code;
    throw new OKXError(errMsg, errCode, data);
  }

  return data;
}

export async function okxGet(path, accountId) {
  return okxRequest('GET', path, null, accountId);
}

export async function okxPost(path, body, accountId) {
  return okxRequest('POST', path, body, accountId);
}

export class OKXError extends Error {
  constructor(message, code, raw) {
    super(message);
    this.name = 'OKXError';
    this.code = code;
    this.raw = raw;
  }
}

export { OKX_BASE_URL };

// ─── CLI self-test ───────────────────────────────────────────
if (process.argv[1] && process.argv[1].endsWith('okx-auth.mjs')) {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('Usage: node okx-auth.mjs --test [--account demo|live]');
    console.log('  Tests OKX authentication by fetching account config.');
    process.exit(0);
  }
  if (args.includes('--test')) {
    const account = args.includes('--account') ? args[args.indexOf('--account') + 1] : 'demo';
    try {
      const info = getAccountInfo(account);
      console.log('Account info:', JSON.stringify(info, null, 2));
      const result = await okxGet('/api/v5/account/config', account);
      console.log('OKX config:', JSON.stringify(result.data?.[0], null, 2));
    } catch (e) {
      console.error('Auth test failed:', e.message);
      process.exit(1);
    }
  }
}
