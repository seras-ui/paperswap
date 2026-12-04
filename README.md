# PaperSwap

Practice trading Solana tokens with $1,000 of fake money — at real, live prices.

**Live demo: https://paperswap-zhfc.netlify.app/**
**Demo video: https://youtu.be/oBroU_hCSTU**

PaperSwap is a paper-trading simulator built for people who are new to crypto. You start with $1,000 of pretend money and buy and sell real Solana tokens at their **live** market prices. Nothing is real except the prices: no wallet connection, no deposits, no risk. You learn how trading, average buy prices, and profit/loss actually feel — and if you blow up your account, the Reset button gives you a fresh $1,000.

Built for the **Trading & Financial Markets** track of the Long Tail hackathon (CoinGecko API × Superteam).

## What it does

- **$1,000 paper portfolio** — cash, holdings, and trade history are kept in your browser (localStorage), so your game survives a page refresh. Reset restores the starting state.
- **Curated token list** — SOL, BONK, JUP, WIF, JTO, and PYTH with live USD prices and 24h change, refreshed about once a minute.
- **Any Solana token** — paste any mint address and it is resolved (name, symbol, live price) and becomes tradable.
- **Buy & sell** — enter a USD amount or a token amount, see exactly how many tokens you get (or receive) at the current live price before you confirm. Average buy price is tracked per token. You can't spend cash you don't have or sell tokens you don't own — mistakes are explained in plain English.
- **Portfolio view** — cash, each holding's amount / average buy / current price / current value / unrealized P&L (USD and %), plus total portfolio value and total P&L (realized + unrealized). Everything re-values on every price refresh.
- **Plain-English, beginner-first UI** — dark theme, mobile-friendly, no jargon.

## Screenshots

The home screen: your $1,000 portfolio, the trade panel, and the curated tokens at live prices — each one marked "Verified on Solana".

![Home and token list](docs/screenshot-home.png)

A completed buy: $100 of JUP at the live price. Cash drops to $900, the holding appears with its average buy price, and the trade is recorded.

![Completed buy](docs/screenshot-buy.png)

The portfolio view: what you own, what it's worth now versus what you paid, and your trade history.

![Portfolio view](docs/screenshot-portfolio.png)

## Setup

You need Node.js 18 or newer. There are **no dependencies to install** — the server uses only Node built-in modules.

```bash
git clone <this-repo-url>
cd longtail-papertrade
cp .env.example .env
# Optional but recommended: edit .env and add your CoinGecko API key (see below)
node server.js
```

Then open http://localhost:8792 in your browser.

Environment variables (read from the process environment — `export` them or run like `COINGECKO_API_KEY=... node server.js`):

| Variable | Default | Meaning |
|---|---|---|
| `COINGECKO_API_KEY` | _(empty)_ | Your CoinGecko API key. Without it, the app runs in **basic mode**: live prices from the public API (one request per token — see below) and full Solana verification. Full mode adds batched price calls and CoinGecko onchain name/symbol resolution for custom tokens. |
| `COINGECKO_API_BASE` | `https://api.coingecko.com` | Use `https://pro-api.coingecko.com/api/v3` with a Pro/Analyst key. A bare host also works — the app appends `/api/v3` when missing (the bare Pro host answers 301 redirects that fetch clients don't follow with the key header, so the prefix matters). |
| `COINGECKO_KEY_HEADER` | `x-cg-pro-api-key` | Header used to send the key (`x-cg-demo-api-key` for demo keys on the public API). |
| `PORT` | `8792` | Port the server listens on. |

Never commit your real `.env` file — it is listed in `.gitignore`, and `.env.example` contains no real keys.

Deployment: the repo ships both a Netlify setup (`netlify.toml` + `netlify/functions/`, static `public/` publish) and Vercel-style handlers (`api/`). The frontend only calls `/api/prices` and `/api/token`, so all three runtimes behave identically.

## How CoinGecko API is used

CoinGecko provides **every price in the app** — no number is hard-coded or simulated. Exact endpoints:

1. **Token prices + 24h change**
   `GET {COINGECKO_API_BASE}/simple/token_price/solana?contract_addresses=<MINTS>&vs_currencies=usd&include_24hr_change=true`
   → live USD price and 24h percentage change for each token. With an API key, all mints go in **one batched call**. Without a key, the public API currently allows only one contract address per request (error 10012), so basic mode fires one request per token in parallel and merges the results.

2. **Onchain token info (key required)**
   `GET {COINGECKO_API_BASE}/onchain/networks/solana/tokens/<MINT>`
   → token `name`, `symbol`, `price_usd`, and `decimals`. This is how a pasted custom mint address becomes a named, tradable token, and it refreshes the curated tokens' metadata in full mode.

Backend responses are cached in memory for 60 seconds, and the page re-fetches about once a minute, so the app stays well inside rate limits while prices stay live. Market data is attributed in the page footer: "Market data from CoinGecko", linking to https://www.coingecko.com.

## How Solana is used

Every token — curated or pasted — is verified **directly on the Solana blockchain** before it can be traded:

- `POST https://api.mainnet-beta.solana.com` with method `getAccountInfo` and `encoding: "jsonParsed"` on the mint account.
- The app confirms the account really is an SPL token mint (a wallet address or a random account is rejected with a plain-English explanation) and reads the mint's **decimals from chain**.
- Those on-chain decimals drive the trading math: token quantities are rounded to the token's real smallest unit (e.g. 5 decimals for BONK, 9 for SOL), exactly like a real trade.
- Each token card shows a "✓ Verified on Solana" note. If the RPC is unreachable, the app degrades gracefully to CoinGecko's decimals and says the Solana check is unavailable — it never invents a verification.

No wallet is ever connected and nothing is signed; Solana is used read-only, as the source of truth for what a token is.

## Portfolio math

All trading math lives in one shared module, `public/portfolio.js` — a plain script that sets `window.PaperPortfolio` in the browser and also exports via `module.exports` in Node, so the test suite exercises the exact code the UI runs:

```bash
npm test   # node test/portfolio.test.js — 14 assertions: buy/sell, average
           # price, realized + unrealized P&L, validation, decimals rounding
```

State (cash, holdings with average buy price, trade history) is persisted by the UI in `localStorage`; the module itself is pure math with no DOM or storage.

## Tech notes

- Single Node.js server (`server.js`), built-in `http` and global `fetch` only — zero npm dependencies, runs anywhere Node 18+ runs.
- Core market logic in `lib/market.js`, shared unchanged by `server.js`, `api/` (Vercel), and `netlify/functions/` (Netlify).
- Price, onchain-info, and Solana mint lookups run in parallel per refresh; any single failure degrades that field (price "unknown", CoinGecko decimals, verification note) instead of breaking the page.
- Server-side cache: 60 seconds per request signature.

## Disclaimer

Practice trading with fake money. Prices are live market data but trades are simulated. Not financial advice.

Built during the Long Tail hackathon (December 2026).
