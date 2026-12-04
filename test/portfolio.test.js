// PaperSwap — portfolio math test.
// Exercises the exact module the browser UI uses (public/portfolio.js).
// Run: node test/portfolio.test.js  (or `npm test`)
'use strict';

const assert = require('assert');
const P = require('../public/portfolio.js');

let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log('  ok -', name);
}

const TOKEN = { address: 'TestMint1111111111111111111111111111111111', name: 'Test Token', symbol: 'TST', decimals: 6 };

console.log('PaperSwap portfolio math');

// --- Scenario from the brief: buy $100 at a known price, sell half ---
const s = P.createPortfolio();
assert.strictEqual(s.cash, 1000);

ok('buy $100 at $2.00 gives 50 tokens and $900 cash', () => {
  const trade = P.buy(s, TOKEN, 100, 2.0, '2026-12-04T00:00:00.000Z');
  assert.strictEqual(trade.amount, 50);
  assert.strictEqual(trade.usdValue, 100);
  assert.strictEqual(s.cash, 900);
  const h = s.holdings[TOKEN.address];
  assert.strictEqual(h.amount, 50);
  assert.strictEqual(h.avgBuyPrice, 2.0);
});

ok('summary at $2.00: total $1,000, P&L $0', () => {
  const sum = P.summarize(s, { [TOKEN.address]: 2.0 });
  assert.strictEqual(sum.holdingsValue, 100);
  assert.strictEqual(sum.totalValue, 1000);
  assert.strictEqual(sum.totalPnl, 0);
});

ok('price rises to $3.00: unrealized P&L is +$50', () => {
  const sum = P.summarize(s, { [TOKEN.address]: 3.0 });
  assert.strictEqual(sum.holdingsValue, 150);
  assert.strictEqual(sum.unrealizedPnl, 50);
  assert.strictEqual(sum.rows[0].unrealizedPnlPct, 50);
});

ok('sell half (25) at $3.00: +$75 cash, realized P&L +$25, 25 left at avg $2', () => {
  const trade = P.sell(s, TOKEN.address, 25, 3.0, '2026-12-04T01:00:00.000Z');
  assert.strictEqual(trade.usdValue, 75);
  assert.strictEqual(trade.realizedPnl, 25);
  assert.strictEqual(s.cash, 975);
  const h = s.holdings[TOKEN.address];
  assert.strictEqual(h.amount, 25);
  assert.strictEqual(h.avgBuyPrice, 2.0);
});

ok('summary after sale at $3.00: total $1,050, total P&L +$50 (25 realized + 25 unrealized)', () => {
  const sum = P.summarize(s, { [TOKEN.address]: 3.0 });
  assert.strictEqual(sum.totalValue, 1050);
  assert.strictEqual(sum.realizedPnl, 25);
  assert.strictEqual(sum.unrealizedPnl, 25);
  assert.strictEqual(sum.totalPnl, 50);
  assert.strictEqual(sum.totalPnlPct, 5);
});

ok('second buy averages in: buy $75 at $3.00 → 50 tokens at avg $2.50', () => {
  P.buy(s, TOKEN, 75, 3.0, '2026-12-04T02:00:00.000Z');
  const h = s.holdings[TOKEN.address];
  assert.strictEqual(h.amount, 50);
  assert.strictEqual(h.avgBuyPrice, 2.5);
  assert.strictEqual(s.cash, 900);
});

ok('sell everything at $2.00: realized loss on remainder, holding removed', () => {
  const trade = P.sell(s, TOKEN.address, 50, 2.0, '2026-12-04T03:00:00.000Z');
  assert.strictEqual(trade.usdValue, 100);
  assert.strictEqual(trade.realizedPnl, -25); // (2.00 - 2.50) * 50
  assert.strictEqual(s.cash, 1000);
  assert.strictEqual(s.holdings[TOKEN.address], undefined);
  const sum = P.summarize(s, {});
  assert.strictEqual(sum.totalValue, 1000);
  assert.strictEqual(sum.realizedPnl, 0); // +25 earlier, -25 now
  assert.strictEqual(sum.totalPnl, 0);
});

ok('history recorded all 4 trades in order', () => {
  assert.strictEqual(s.history.length, 4);
  assert.deepStrictEqual(s.history.map((t) => t.type), ['buy', 'sell', 'buy', 'sell']);
});

// --- Validation ---
ok('cannot spend more cash than available', () => {
  const s2 = P.createPortfolio();
  assert.throws(() => P.buy(s2, TOKEN, 1000.01, 2.0), /only have \$1000\.00/);
  assert.strictEqual(s2.cash, 1000);
  assert.strictEqual(s2.history.length, 0);
});

ok('cannot sell more than held', () => {
  const s3 = P.createPortfolio();
  P.buy(s3, TOKEN, 100, 2.0);
  assert.throws(() => P.sell(s3, TOKEN.address, 51, 2.0), /only hold 50/);
});

ok('cannot sell a token you do not own', () => {
  const s4 = P.createPortfolio();
  assert.throws(() => P.sell(s4, TOKEN.address, 1, 2.0), /do not own/);
});

ok('zero/negative amounts and missing price are rejected', () => {
  const s5 = P.createPortfolio();
  assert.throws(() => P.buy(s5, TOKEN, 0, 2.0), /Type how many dollars/);
  assert.throws(() => P.buy(s5, TOKEN, -5, 2.0), /Type how many dollars/);
  assert.throws(() => P.buy(s5, TOKEN, 100, 0), /no live price/);
  assert.throws(() => P.buy(s5, TOKEN, 100, null), /no live price/);
});

ok('quantity rounds to the token on-chain decimals (BONK = 5)', () => {
  const s6 = P.createPortfolio();
  const BONK = { address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', name: 'Bonk', symbol: 'Bonk', decimals: 5 };
  const trade = P.buy(s6, BONK, 10, 0.00000207);
  // 10 / 0.00000207 = 4830917.874396... -> rounded to 5 dp
  assert.strictEqual(trade.amount, 4830917.8744);
  assert.strictEqual(s6.cash, 990);
});

ok('unpriced holdings are flagged and excluded from totals', () => {
  const s7 = P.createPortfolio();
  P.buy(s7, TOKEN, 100, 2.0);
  const sum = P.summarize(s7, {});
  assert.strictEqual(sum.rows[0].priced, false);
  assert.strictEqual(sum.holdingsValue, 0);
  assert.strictEqual(sum.totalValue, 900);
});

console.log(`\nAll ${passed} tests passed.`);
