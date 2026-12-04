// PaperSwap — portfolio math (shared module).
// Plain script: in the browser it sets window.PaperPortfolio; in Node it also
// works via module.exports, so test/portfolio.test.js exercises the exact same
// code the UI uses. No DOM, no storage, no network — pure math on a state
// object. The UI (public/app.js) owns localStorage persistence.
//
// State shape:
//   {
//     cash: number,                                  // paper USD available
//     holdings: { [mintAddress]: { address, symbol, name, decimals,
//                                  amount, avgBuyPrice } },
//     history: [ { type: 'buy'|'sell', address, symbol, amount, price,
//                  usdValue, at, realizedPnl? } ]     // newest last
//   }
// Token amounts are rounded to the token's on-chain decimals (the smallest
// real unit of that token); cash and USD values are rounded to cents.
(function (global) {
  'use strict';

  var STARTING_CASH = 1000;
  var EPS = 1e-9;

  function roundTo(n, dp) {
    var f = Math.pow(10, dp);
    return Math.round((n + Number.EPSILON) * f) / f;
  }
  function roundMoney(n) {
    return roundTo(n, 2);
  }

  function createPortfolio() {
    return { cash: STARTING_CASH, holdings: {}, history: [] };
  }

  function fail(message) {
    var err = new Error(message);
    err.plain = true;
    throw err;
  }

  // Buy `usdAmount` worth of `token` at `price` (USD per token).
  // token: { address, symbol, name, decimals }
  // Mutates state, appends to history, returns the trade record.
  function buy(state, token, usdAmount, price, at) {
    if (!token || !token.address) fail('Pick a token first.');
    if (!(price > 0)) fail('There is no live price for this token right now. Try refreshing.');
    if (!(usdAmount > 0)) fail('Type how many dollars you want to spend.');
    usdAmount = roundMoney(usdAmount);
    if (usdAmount > state.cash + EPS) {
      fail(
        'You only have $' + state.cash.toFixed(2) + ' of paper cash left. Lower the amount or sell something first.'
      );
    }
    var decimals = typeof token.decimals === 'number' ? token.decimals : 6;
    var qty = roundTo(usdAmount / price, decimals);
    if (!(qty > 0)) {
      fail('That amount buys less than the smallest unit of this token. Try a bigger amount.');
    }

    var existing = state.holdings[token.address];
    if (existing) {
      var totalAmount = existing.amount + qty;
      existing.avgBuyPrice = (existing.amount * existing.avgBuyPrice + qty * price) / totalAmount;
      existing.amount = roundTo(totalAmount, decimals);
      if (token.symbol) existing.symbol = token.symbol;
      if (token.name) existing.name = token.name;
      existing.decimals = decimals;
    } else {
      state.holdings[token.address] = {
        address: token.address,
        symbol: token.symbol || null,
        name: token.name || null,
        decimals: decimals,
        amount: qty,
        avgBuyPrice: price,
      };
    }
    state.cash = roundMoney(state.cash - usdAmount);

    var trade = {
      type: 'buy',
      address: token.address,
      symbol: token.symbol || null,
      decimals: decimals,
      amount: qty,
      price: price,
      usdValue: usdAmount,
      at: at || new Date().toISOString(),
    };
    state.history.push(trade);
    return trade;
  }

  // Sell `tokenAmount` of the holding at `address` at `price`.
  // Mutates state, appends to history (with realizedPnl), returns the trade.
  function sell(state, address, tokenAmount, price, at) {
    var holding = state.holdings[address];
    if (!holding) fail('You do not own any of this token yet.');
    if (!(price > 0)) fail('There is no live price for this token right now. Try refreshing.');
    if (!(tokenAmount > 0)) fail('Type how much you want to sell.');
    tokenAmount = roundTo(tokenAmount, holding.decimals);
    if (tokenAmount > holding.amount + EPS) {
      fail(
        'You only hold ' + holding.amount + ' ' + (holding.symbol || 'tokens') + '. Lower the amount or sell all of it.'
      );
    }
    if (tokenAmount > holding.amount) tokenAmount = holding.amount; // epsilon dust

    var proceeds = roundMoney(tokenAmount * price);
    var realizedPnl = roundMoney((price - holding.avgBuyPrice) * tokenAmount);
    state.cash = roundMoney(state.cash + proceeds);

    var remaining = roundTo(holding.amount - tokenAmount, holding.decimals);
    if (remaining <= 0) delete state.holdings[address];
    else holding.amount = remaining;

    var trade = {
      type: 'sell',
      address: address,
      symbol: holding.symbol || null,
      decimals: holding.decimals,
      amount: tokenAmount,
      price: price,
      usdValue: proceeds,
      realizedPnl: realizedPnl,
      at: at || new Date().toISOString(),
    };
    state.history.push(trade);
    return trade;
  }

  // Value the portfolio against a price map: { address: priceUsd }.
  // Holdings without a live price are listed with null value fields and are
  // left out of the totals (flagged via `priced: false`).
  function summarize(state, prices) {
    prices = prices || {};
    var rows = [];
    var holdingsValue = 0;
    var unrealizedPnl = 0;
    var addresses = Object.keys(state.holdings);
    for (var i = 0; i < addresses.length; i++) {
      var h = state.holdings[addresses[i]];
      var price = typeof prices[h.address] === 'number' ? prices[h.address] : null;
      if (price == null) {
        rows.push({
          address: h.address, symbol: h.symbol, name: h.name, decimals: h.decimals,
          amount: h.amount, avgBuyPrice: h.avgBuyPrice, price: null,
          value: null, unrealizedPnl: null, unrealizedPnlPct: null, priced: false,
        });
        continue;
      }
      var value = h.amount * price;
      var pnl = (price - h.avgBuyPrice) * h.amount;
      holdingsValue += value;
      unrealizedPnl += pnl;
      rows.push({
        address: h.address, symbol: h.symbol, name: h.name, decimals: h.decimals,
        amount: h.amount, avgBuyPrice: h.avgBuyPrice, price: price,
        value: roundMoney(value),
        unrealizedPnl: roundMoney(pnl),
        unrealizedPnlPct: h.avgBuyPrice > 0 ? ((price - h.avgBuyPrice) / h.avgBuyPrice) * 100 : null,
        priced: true,
      });
    }
    var realizedPnl = 0;
    for (var j = 0; j < state.history.length; j++) {
      var t = state.history[j];
      if (t.type === 'sell' && typeof t.realizedPnl === 'number') realizedPnl += t.realizedPnl;
    }
    var totalPnl = roundMoney(realizedPnl + unrealizedPnl);
    return {
      cash: state.cash,
      holdingsValue: roundMoney(holdingsValue),
      totalValue: roundMoney(state.cash + holdingsValue),
      realizedPnl: roundMoney(realizedPnl),
      unrealizedPnl: roundMoney(unrealizedPnl),
      totalPnl: totalPnl,
      // No deposits or withdrawals exist in PaperSwap, so total P&L against
      // the fixed $1,000 start is a meaningful percentage for beginners.
      totalPnlPct: (totalPnl / STARTING_CASH) * 100,
      rows: rows,
    };
  }

  var api = {
    STARTING_CASH: STARTING_CASH,
    createPortfolio: createPortfolio,
    buy: buy,
    sell: sell,
    summarize: summarize,
    roundTo: roundTo,
    roundMoney: roundMoney,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PaperPortfolio = api;
})(typeof window !== 'undefined' ? window : globalThis);
