'use strict';

// PaperSwap UI. Portfolio state lives in localStorage; all portfolio math is
// done by the shared module in portfolio.js (window.PaperPortfolio) — the same
// code the Node test suite exercises. Prices always come from the backend,
// which fetches live CoinGecko data and verifies mints on Solana.

const P = window.PaperPortfolio;
const LS_PORTFOLIO = 'paperswap.portfolio.v1';
const LS_CUSTOM = 'paperswap.customTokens.v1';

let state = loadPortfolio();
let customTokens = loadCustomTokens(); // [{ address, name, symbol, decimals }]
let tokens = []; // latest token entries from /api/prices
let priceMap = {}; // address -> priceUsd
let selectedAddress = null;
let side = 'buy'; // 'buy' | 'sell'
let lastUpdated = null;

const $ = (id) => document.getElementById(id);
const els = {
  statTotal: $('statTotal'), statCash: $('statCash'), statHoldings: $('statHoldings'),
  statPnl: $('statPnl'), resetBtn: $('resetBtn'),
  selectedLine: $('selectedLine'), buyTab: $('buyTab'), sellTab: $('sellTab'),
  amount: $('amount'), unit: $('unit'), maxBtn: $('maxBtn'), tradeBtn: $('tradeBtn'),
  preview: $('preview'), tradeMsg: $('tradeMsg'), tradeError: $('tradeError'),
  tokenGrid: $('tokenGrid'), refreshBtn: $('refreshBtn'), updatedAt: $('updatedAt'),
  pricesError: $('pricesError'),
  customAddress: $('customAddress'), addCustomBtn: $('addCustomBtn'),
  customMsg: $('customMsg'), customError: $('customError'),
  holdingsList: $('holdingsList'), historyList: $('historyList'),
};

// ---------- persistence ----------
function loadPortfolio() {
  try {
    const raw = localStorage.getItem(LS_PORTFOLIO);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.cash === 'number' && parsed.holdings && Array.isArray(parsed.history)) {
        return parsed;
      }
    }
  } catch (e) { /* fall through to a fresh portfolio */ }
  return P.createPortfolio();
}
function savePortfolio() {
  try { localStorage.setItem(LS_PORTFOLIO, JSON.stringify(state)); } catch (e) { /* storage full/blocked */ }
}
function loadCustomTokens() {
  try {
    const raw = localStorage.getItem(LS_CUSTOM);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((t) => t && t.address);
    }
  } catch (e) { /* ignore */ }
  return [];
}
function saveCustomTokens() {
  try { localStorage.setItem(LS_CUSTOM, JSON.stringify(customTokens)); } catch (e) { /* ignore */ }
}

// ---------- formatting ----------
function fmtUsd(n, dp) {
  if (n == null || Number.isNaN(n)) return '—';
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: dp != null ? dp : 2, maximumFractionDigits: dp != null ? dp : 2 });
}
function fmtPrice(n) {
  if (n == null) return 'no price yet';
  if (n >= 100) return fmtUsd(n, 2);
  if (n >= 1) return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return '$' + n.toPrecision(4);
}
function fmtAmount(amount, decimals) {
  if (amount == null) return '—';
  const dp = Math.min(typeof decimals === 'number' ? decimals : 6, 8);
  return amount.toLocaleString('en-US', { maximumFractionDigits: dp });
}
function fmtPct(n) {
  if (n == null || Number.isNaN(n)) return '';
  return (n >= 0 ? '+' : '') + n.toFixed(1) + '%';
}
function fmtTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ---------- data ----------
function selectedToken() {
  return tokens.find((t) => t.address === selectedAddress) || null;
}
function tokenMeta(entry) {
  return { address: entry.address, name: entry.name, symbol: entry.symbol, decimals: entry.decimals };
}

async function refreshPrices() {
  const csv = customTokens.map((t) => t.address).join(',');
  try {
    const res = await fetch('/api/prices' + (csv ? '?custom=' + encodeURIComponent(csv) : ''));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'price fetch failed');
    tokens = data.tokens || [];
    priceMap = {};
    for (const t of tokens) if (t.priceUsd != null) priceMap[t.address] = t.priceUsd;
    lastUpdated = new Date();
    els.pricesError.hidden = true;
    if (!selectedAddress && tokens.length) {
      const first = tokens.find((t) => t.priceUsd != null) || tokens[0];
      selectedAddress = first.address;
    }
  } catch (e) {
    els.pricesError.textContent = 'Live prices could not be loaded. Check your connection and tap Refresh prices.';
    els.pricesError.hidden = false;
  }
  renderTokens();
  renderPortfolio();
  renderTradePanel();
  if (lastUpdated) {
    els.updatedAt.textContent = 'Updated ' + lastUpdated.toLocaleTimeString('en-US');
  }
}

// ---------- rendering ----------
function renderTokens() {
  els.tokenGrid.innerHTML = '';
  if (!tokens.length) {
    els.tokenGrid.innerHTML = '<p class="loading">Loading live prices…</p>';
    return;
  }
  for (const t of tokens) {
    const card = document.createElement('button');
    card.className = 'token-card' + (t.address === selectedAddress ? ' selected' : '');
    card.type = 'button';

    const title = document.createElement('div');
    title.className = 'token-title';
    title.textContent = (t.name || 'Unknown token') + (t.symbol ? ' · ' + t.symbol : '');
    card.appendChild(title);

    const price = document.createElement('div');
    price.className = 'token-price';
    price.textContent = fmtPrice(t.priceUsd);
    if (t.change24h != null) {
      const chg = document.createElement('span');
      chg.className = 'chg ' + (t.change24h >= 0 ? 'up' : 'down');
      chg.textContent = ' ' + fmtPct(t.change24h) + ' today';
      price.appendChild(chg);
    }
    card.appendChild(price);

    const note = document.createElement('div');
    note.className = 'token-note';
    if (t.verifiedOnSolana) note.textContent = '✓ Verified on Solana';
    else if (t.mintLookupFailed) note.textContent = 'Solana check unavailable right now';
    card.appendChild(note);

    const held = state.holdings[t.address];
    if (held) {
      const heldEl = document.createElement('div');
      heldEl.className = 'token-held';
      heldEl.textContent = 'You hold ' + fmtAmount(held.amount, held.decimals) + ' ' + (held.symbol || '');
      card.appendChild(heldEl);
    }

    card.addEventListener('click', () => {
      selectedAddress = t.address;
      hideTradeFeedback();
      renderTokens();
      renderTradePanel();
    });
    els.tokenGrid.appendChild(card);
  }
}

function renderPortfolio() {
  const s = P.summarize(state, priceMap);
  els.statTotal.textContent = fmtUsd(s.totalValue);
  els.statCash.textContent = fmtUsd(s.cash);
  els.statHoldings.textContent = fmtUsd(s.holdingsValue);
  els.statPnl.textContent =
    (s.totalPnl >= 0 ? '+' : '−') + fmtUsd(Math.abs(s.totalPnl)).slice(0) + ' (' + fmtPct(s.totalPnlPct) + ')';
  els.statPnl.className = 'stat-num ' + (s.totalPnl > 0 ? 'up' : s.totalPnl < 0 ? 'down' : '');

  els.holdingsList.innerHTML = '';
  if (!s.rows.length) {
    els.holdingsList.innerHTML = '<p class="empty">You don’t own any tokens yet. Pick one above, choose Buy, and make your first practice trade.</p>';
  } else {
    for (const r of s.rows) {
      const row = document.createElement('div');
      row.className = 'holding-row';
      const left = document.createElement('div');
      const name = document.createElement('div');
      name.className = 'holding-name';
      name.textContent = (r.name || 'Unknown token') + (r.symbol ? ' · ' + r.symbol : '');
      const detail = document.createElement('div');
      detail.className = 'holding-detail';
      detail.textContent =
        fmtAmount(r.amount, r.decimals) + ' tokens · bought at avg ' + fmtPrice(r.avgBuyPrice) +
        (r.priced ? ' · now ' + fmtPrice(r.price) : ' · price unavailable right now');
      left.appendChild(name);
      left.appendChild(detail);
      const right = document.createElement('div');
      right.className = 'holding-right';
      if (r.priced) {
        const val = document.createElement('div');
        val.className = 'holding-value';
        val.textContent = fmtUsd(r.value);
        const pnl = document.createElement('div');
        pnl.className = 'holding-pnl ' + (r.unrealizedPnl >= 0 ? 'up' : 'down');
        pnl.textContent = (r.unrealizedPnl >= 0 ? '+' : '−') + fmtUsd(Math.abs(r.unrealizedPnl)).slice(0) + ' (' + fmtPct(r.unrealizedPnlPct) + ')';
        right.appendChild(val);
        right.appendChild(pnl);
      } else {
        right.textContent = '—';
      }
      row.appendChild(left);
      row.appendChild(right);
      row.addEventListener('click', () => {
        selectedAddress = r.address;
        hideTradeFeedback();
        renderTokens();
        renderTradePanel();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      els.holdingsList.appendChild(row);
    }
  }

  els.historyList.innerHTML = '';
  if (!state.history.length) {
    els.historyList.innerHTML = '<p class="empty">No trades yet. Your practice trades will show up here.</p>';
  } else {
    const items = state.history.slice().reverse();
    for (const t of items) {
      const row = document.createElement('div');
      row.className = 'history-row';
      const main = document.createElement('div');
      main.textContent =
        (t.type === 'buy' ? 'Bought ' : 'Sold ') +
        fmtAmount(t.amount, t.decimals) + ' ' + (t.symbol || '') +
        ' @ ' + fmtPrice(t.price) + ' — ' + fmtUsd(t.usdValue);
      const sub = document.createElement('div');
      sub.className = 'history-sub';
      let txt = fmtTime(t.at);
      if (t.type === 'sell' && typeof t.realizedPnl === 'number') {
        txt += ' · profit/loss on this sale: ' + (t.realizedPnl >= 0 ? '+' : '−') + fmtUsd(Math.abs(t.realizedPnl)).slice(0);
      }
      sub.textContent = txt;
      row.appendChild(main);
      row.appendChild(sub);
      els.historyList.appendChild(row);
    }
  }
}

function hideTradeFeedback() {
  els.tradeMsg.hidden = true;
  els.tradeError.hidden = true;
}

function renderTradePanel() {
  const t = selectedToken();
  els.buyTab.className = 'side-btn' + (side === 'buy' ? ' active-buy' : '');
  els.sellTab.className = 'side-btn' + (side === 'sell' ? ' active-sell' : '');
  els.tradeBtn.textContent = side === 'buy' ? 'Buy' : 'Sell';
  els.tradeBtn.className = 'trade-btn ' + side;
  els.maxBtn.hidden = side !== 'sell';

  if (!t) {
    els.selectedLine.textContent = 'Pick a token below to start trading.';
    els.preview.textContent = '';
    els.tradeBtn.disabled = true;
    return;
  }
  const held = state.holdings[t.address];
  els.selectedLine.textContent =
    (side === 'buy' ? 'Buying: ' : 'Selling: ') +
    (t.name || 'Unknown token') + (t.symbol ? ' (' + t.symbol + ')' : '') +
    ' — price now ' + fmtPrice(t.priceUsd) +
    (side === 'sell'
      ? held
        ? ' · you hold ' + fmtAmount(held.amount, held.decimals)
        : ' · you don’t own this token yet'
      : ' · you have ' + fmtUsd(state.cash) + ' paper cash');
  els.tradeBtn.disabled = t.priceUsd == null;
  updatePreview();
}

function parseAmount() {
  const v = parseFloat(String(els.amount.value).replace(',', '.'));
  return Number.isFinite(v) ? v : NaN;
}

function updatePreview() {
  const t = selectedToken();
  if (!t || t.priceUsd == null) {
    els.preview.textContent = t ? 'No live price for this token right now.' : '';
    return;
  }
  const amount = parseAmount();
  if (!(amount > 0)) {
    els.preview.textContent =
      side === 'buy'
        ? 'Type an amount to see how many tokens you would get.'
        : 'Type an amount to see what you would receive.';
    return;
  }
  const unit = els.unit.value;
  if (side === 'buy') {
    if (unit === 'usd') {
      const qty = amount / t.priceUsd;
      els.preview.textContent = 'You get ≈ ' + fmtAmount(qty, t.decimals) + ' ' + (t.symbol || 'tokens') + ' for ' + fmtUsd(amount) + '.';
    } else {
      els.preview.textContent = 'That costs ≈ ' + fmtUsd(amount * t.priceUsd) + ' of your ' + fmtUsd(state.cash) + ' paper cash.';
    }
  } else {
    if (unit === 'token') {
      els.preview.textContent = 'You receive ≈ ' + fmtUsd(amount * t.priceUsd) + ' paper cash.';
    } else {
      const qty = amount / t.priceUsd;
      els.preview.textContent = 'You sell ≈ ' + fmtAmount(qty, t.decimals) + ' ' + (t.symbol || 'tokens') + ' and receive ≈ ' + fmtUsd(amount) + '.';
    }
  }
}

// ---------- actions ----------
function doTrade() {
  hideTradeFeedback();
  const t = selectedToken();
  if (!t) return;
  const amount = parseAmount();
  const unit = els.unit.value;
  try {
    let trade;
    if (side === 'buy') {
      const usd = unit === 'usd' ? amount : amount * (t.priceUsd || 0);
      trade = P.buy(state, tokenMeta(t), usd, t.priceUsd);
      els.tradeMsg.textContent =
        '✓ Bought ' + fmtAmount(trade.amount, t.decimals) + ' ' + (t.symbol || '') + ' for ' + fmtUsd(trade.usdValue) + ' (fake money).';
    } else {
      const qty = unit === 'token' ? amount : amount / (t.priceUsd || 0);
      trade = P.sell(state, t.address, qty, t.priceUsd);
      els.tradeMsg.textContent =
        '✓ Sold ' + fmtAmount(trade.amount, t.decimals) + ' ' + (t.symbol || '') + ' for ' + fmtUsd(trade.usdValue) +
        ' (fake money). Profit/loss on this sale: ' + (trade.realizedPnl >= 0 ? '+' : '−') + fmtUsd(Math.abs(trade.realizedPnl)).slice(0) + '.';
    }
    savePortfolio();
    els.amount.value = '';
    els.tradeMsg.hidden = false;
    renderTokens();
    renderPortfolio();
    renderTradePanel();
  } catch (e) {
    els.tradeError.textContent = e.message || 'That trade could not be done.';
    els.tradeError.hidden = false;
  }
}

async function addCustomToken() {
  els.customMsg.hidden = true;
  els.customError.hidden = true;
  const address = els.customAddress.value.trim();
  if (!address) return;
  els.addCustomBtn.disabled = true;
  try {
    const res = await fetch('/api/token?address=' + encodeURIComponent(address));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'That token could not be added.');
    const tok = data.token;
    const known = tokens.find((x) => x.address === address);
    if (!known && !customTokens.some((x) => x.address === address)) {
      customTokens.push({ address: tok.address, name: tok.name, symbol: tok.symbol, decimals: tok.decimals });
      saveCustomTokens();
    }
    selectedAddress = address;
    els.customAddress.value = '';
    els.customMsg.textContent =
      '✓ Added ' + (tok.name || 'token') + (tok.symbol ? ' (' + tok.symbol + ')' : '') +
      (tok.verifiedOnSolana ? ' — verified on Solana.' : '.');
    els.customMsg.hidden = false;
    await refreshPrices();
  } catch (e) {
    els.customError.textContent = e.message || 'That token could not be added.';
    els.customError.hidden = false;
  } finally {
    els.addCustomBtn.disabled = false;
  }
}

// ---------- events ----------
els.buyTab.addEventListener('click', () => { side = 'buy'; hideTradeFeedback(); renderTradePanel(); });
els.sellTab.addEventListener('click', () => { side = 'sell'; hideTradeFeedback(); renderTradePanel(); });
els.amount.addEventListener('input', updatePreview);
els.unit.addEventListener('change', updatePreview);
els.tradeBtn.addEventListener('click', doTrade);
els.maxBtn.addEventListener('click', () => {
  const t = selectedToken();
  if (!t) return;
  const held = state.holdings[t.address];
  if (!held) return;
  if (els.unit.value === 'token') els.amount.value = String(held.amount);
  else if (t.priceUsd != null) els.amount.value = (held.amount * t.priceUsd).toFixed(2);
  updatePreview();
});
els.refreshBtn.addEventListener('click', refreshPrices);
els.addCustomBtn.addEventListener('click', addCustomToken);
els.customAddress.addEventListener('keydown', (e) => { if (e.key === 'Enter') addCustomToken(); });
els.resetBtn.addEventListener('click', () => {
  if (!window.confirm('Start over? This wipes your practice trades and gives you a fresh $1,000 of fake money.')) return;
  state = P.createPortfolio();
  savePortfolio();
  hideTradeFeedback();
  renderTokens();
  renderPortfolio();
  renderTradePanel();
});

// ---------- boot ----------
refreshPrices();
setInterval(refreshPrices, 60 * 1000);
