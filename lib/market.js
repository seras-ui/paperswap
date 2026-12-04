// PaperSwap — market data core: live CoinGecko prices + Solana mint verification.
// Zero dependencies: Node built-in fetch only. Shared by server.js, the Vercel
// handlers in api/, and the Netlify Functions in netlify/functions/.
'use strict';

const CG_KEY = process.env.COINGECKO_API_KEY || '';
const CG_BASE_RAW = (process.env.COINGECKO_API_BASE || 'https://api.coingecko.com').replace(/\/+$/, '');
// CoinGecko serves its API under /api/v3; the bare Pro host answers 301
// redirects that fetch does not follow with the API-key header, so normalize
// the base to the canonical /api/v3 form. (This exact bug cost the sibling
// project, BeforeYouSwap, a night of debugging — do not remove.)
const CG_BASE = CG_BASE_RAW.endsWith('/api/v3') ? CG_BASE_RAW : `${CG_BASE_RAW}/api/v3`;
const CG_KEY_HEADER = process.env.COINGECKO_KEY_HEADER || 'x-cg-pro-api-key';
const SOLANA_RPC = 'https://api.mainnet-beta.solana.com';

const CACHE = new Map(); // key -> { at, payload }
const CACHE_MS = 60 * 1000;

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function isValidAddress(addr) {
  return typeof addr === 'string' && BASE58_RE.test(addr);
}

// Curated Solana tokens. Every mint address, name, symbol and decimals value
// below was verified against live CoinGecko onchain token data on 2026-12-04.
// These are display fallbacks only — prices are always fetched live, and in
// full mode the name/symbol/decimals are refreshed from CoinGecko and Solana.
const CURATED = [
  { address: 'So11111111111111111111111111111111111111112', name: 'Wrapped SOL', symbol: 'SOL', decimals: 9 },
  { address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', name: 'Bonk', symbol: 'Bonk', decimals: 5 },
  { address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', name: 'Jupiter', symbol: 'JUP', decimals: 6 },
  { address: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', name: 'dogwifhat', symbol: '$WIF', decimals: 6 },
  { address: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', name: 'JITO', symbol: 'JTO', decimals: 9 },
  { address: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', name: 'Pyth Network', symbol: 'PYTH', decimals: 6 },
];
const CURATED_BY_ADDR = new Map(CURATED.map((t) => [t.address, t]));

async function fetchJson(url, options = {}, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    if (res.status === 429) {
      const err = new Error('rate limited');
      err.code = 429;
      throw err;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

function cgHeaders() {
  return CG_KEY ? { [CG_KEY_HEADER]: CG_KEY, accept: 'application/json' } : { accept: 'application/json' };
}

// --- CoinGecko: prices + 24h change for many mints ---
// With an API key this is ONE batched call. Without a key, the public API
// currently allows only 1 contract address per request (error_code 10012),
// so basic mode falls back to one request per address, fired in parallel.
async function fetchOnePrice(address) {
  const url =
    `${CG_BASE}/simple/token_price/solana` +
    `?contract_addresses=${encodeURIComponent(address)}` +
    '&vs_currencies=usd&include_24hr_change=true';
  const data = await fetchJson(url, { headers: cgHeaders() });
  const entry = data && data[address];
  if (!entry) return null;
  return {
    usd: typeof entry.usd === 'number' ? entry.usd : null,
    change24h: typeof entry.usd_24h_change === 'number' ? entry.usd_24h_change : null,
  };
}

async function fetchPricesBatch(addresses) {
  const out = new Map();
  if (CG_KEY) {
    const url =
      `${CG_BASE}/simple/token_price/solana` +
      `?contract_addresses=${encodeURIComponent(addresses.join(','))}` +
      '&vs_currencies=usd&include_24hr_change=true';
    const data = await fetchJson(url, { headers: cgHeaders() });
    for (const addr of addresses) {
      const entry = data && data[addr];
      if (entry) {
        out.set(addr, {
          usd: typeof entry.usd === 'number' ? entry.usd : null,
          change24h: typeof entry.usd_24h_change === 'number' ? entry.usd_24h_change : null,
        });
      }
    }
    return out;
  }
  const results = await Promise.allSettled(addresses.map((a) => fetchOnePrice(a)));
  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value) out.set(addresses[i], r.value);
  });
  return out;
}

// --- CoinGecko onchain token info (key required): name, symbol, price, decimals ---
async function fetchOnchainToken(address) {
  const url = `${CG_BASE}/onchain/networks/solana/tokens/${encodeURIComponent(address)}`;
  const data = await fetchJson(url, { headers: cgHeaders() });
  const attrs = data && data.data && data.data.attributes;
  if (!attrs) return null;
  return {
    name: attrs.name || null,
    symbol: attrs.symbol || null,
    priceUsd: attrs.price_usd != null ? Number(attrs.price_usd) : null,
    decimals: typeof attrs.decimals === 'number' ? attrs.decimals : null,
  };
}

// --- Solana RPC: confirm the address is a real SPL mint, read its decimals ---
async function fetchMintInfo(address) {
  const body = {
    jsonrpc: '2.0',
    id: 1,
    method: 'getAccountInfo',
    params: [address, { encoding: 'jsonParsed' }],
  };
  const data = await fetchJson(SOLANA_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const value = data && data.result && data.result.value;
  if (!value) {
    const err = new Error('account not found on Solana');
    err.notFound = true;
    throw err;
  }
  const parsed = value.data && value.data.parsed;
  if (!parsed || parsed.type !== 'mint' || !parsed.info) {
    const err = new Error('account is not a token mint');
    err.notMint = true;
    throw err;
  }
  return parsed.info; // { mintAuthority, freezeAuthority, supply, decimals, isInitialized }
}

// Merge the three sources into one token entry. Priority:
//   price:    batched price endpoint -> onchain price
//   name/symbol: onchain -> curated fallback
//   decimals: Solana mint (source of truth) -> onchain -> curated fallback
function buildEntry(address, { price, onchain, mint, mintError }) {
  const fallback = CURATED_BY_ADDR.get(address) || null;
  const priceUsd = price && price.usd != null ? price.usd : onchain ? onchain.priceUsd : null;
  let decimals = null;
  let decimalsSource = null;
  if (mint && typeof mint.decimals === 'number') {
    decimals = mint.decimals;
    decimalsSource = 'solana';
  } else if (onchain && onchain.decimals != null) {
    decimals = onchain.decimals;
    decimalsSource = 'coingecko';
  } else if (fallback) {
    decimals = fallback.decimals;
    decimalsSource = 'coingecko';
  }
  return {
    address,
    name: (onchain && onchain.name) || (fallback && fallback.name) || null,
    symbol: (onchain && onchain.symbol) || (fallback && fallback.symbol) || null,
    priceUsd,
    change24h: price ? price.change24h : null,
    decimals,
    decimalsSource,
    verifiedOnSolana: !!mint,
    mintLookupFailed: !mint && !!mintError && !mintError.notFound && !mintError.notMint,
    curated: !!fallback,
  };
}

async function fetchEntries(addresses) {
  const [priceRes, ...rest] = await Promise.allSettled([
    fetchPricesBatch(addresses),
    ...addresses.map((a) => (CG_KEY ? fetchOnchainToken(a) : Promise.resolve(null))),
    ...addresses.map((a) => fetchMintInfo(a)),
  ]);
  const priceMap = priceRes.status === 'fulfilled' ? priceRes.value : new Map();
  const n = addresses.length;
  return addresses.map((address, i) => {
    const onchainRes = rest[i];
    const mintRes = rest[n + i];
    return buildEntry(address, {
      price: priceMap.get(address) || null,
      onchain: onchainRes.status === 'fulfilled' ? onchainRes.value : null,
      mint: mintRes.status === 'fulfilled' ? mintRes.value : null,
      mintError: mintRes.status === 'rejected' ? mintRes.reason : null,
    });
  });
}

async function getPrices(extraAddresses = []) {
  const extras = [...new Set((extraAddresses || []).filter(isValidAddress))].filter(
    (a) => !CURATED_BY_ADDR.has(a)
  );
  const addresses = [...CURATED.map((t) => t.address), ...extras];
  const cacheKey = 'prices:' + addresses.join(',');
  const hit = CACHE.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return { ...hit.payload, cached: true };

  const tokens = await fetchEntries(addresses);
  const payload = {
    tokens,
    mode: CG_KEY ? 'full' : 'basic',
    updatedAt: new Date().toISOString(),
    cached: false,
  };
  CACHE.set(cacheKey, { at: Date.now(), payload });
  return payload;
}

async function getToken(address) {
  if (!isValidAddress(address)) {
    const err = new Error(
      'That does not look like a Solana token address. It should be 32–44 letters and numbers, with no spaces.'
    );
    err.httpStatus = 400;
    throw err;
  }
  const cacheKey = 'token:' + address;
  const hit = CACHE.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return { ...hit.payload, cached: true };

  // Solana verification first: a non-mint address is a hard error.
  let mint = null;
  let mintError = null;
  try {
    mint = await fetchMintInfo(address);
  } catch (e) {
    mintError = e;
    if (e.notFound || e.notMint) {
      const err = new Error(
        e.notMint
          ? 'That address is a Solana account, but it is not a token. Paste a token mint address.'
          : 'That address was not found on the Solana blockchain. Check for typos.'
      );
      err.httpStatus = 404;
      throw err;
    }
    // RPC hiccup: continue and degrade gracefully (CoinGecko decimals).
  }

  const [entry] = await fetchEntries([address]).catch(() => [null]);
  // fetchEntries re-does the RPC call; if it also failed but our first call
  // succeeded, patch verification back in.
  const token = entry || buildEntry(address, { price: null, onchain: null, mint, mintError });
  if (mint && !token.verifiedOnSolana) {
    token.verifiedOnSolana = true;
    token.decimals = mint.decimals;
    token.decimalsSource = 'solana';
    token.mintLookupFailed = false;
  }
  if (token.priceUsd == null) {
    const err = new Error(
      'CoinGecko has no price for this token yet, so it cannot be traded here. It may be too new or not traded anywhere.'
    );
    err.httpStatus = 404;
    throw err;
  }

  const payload = { token, mode: CG_KEY ? 'full' : 'basic', cached: false };
  CACHE.set(cacheKey, { at: Date.now(), payload });
  return payload;
}

module.exports = { getPrices, getToken, isValidAddress, CURATED };
