// PaperSwap — Vercel serverless function: GET /api/prices?custom=<mint,mint>
// Logic lives in lib/market.js (shared with the standalone server.js).
'use strict';

const { getPrices } = require('../lib/market');

module.exports = async (req, res) => {
  const q = (req.query && req.query.custom) || '';
  const custom = (Array.isArray(q) ? q.join(',') : String(q))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  try {
    const payload = await getPrices(custom);
    res.status(200).json(payload);
  } catch (err) {
    res.status(502).json({ error: 'Prices are unavailable right now. Please try again in a moment.' });
  }
};
