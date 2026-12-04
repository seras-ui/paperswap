// PaperSwap — Netlify Function wrapper around lib/market.js.
// Netlify serves this at /.netlify/functions/prices; netlify.toml rewrites
// /api/prices to it so the frontend path matches the Node server.
'use strict';

const { getPrices } = require('../../lib/market');

exports.handler = async (event) => {
  const custom = (((event.queryStringParameters || {}).custom) || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  try {
    const payload = await getPrices(custom);
    return {
      statusCode: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    };
  } catch (err) {
    return {
      statusCode: 502,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ error: 'Prices are unavailable right now. Please try again in a moment.' }),
    };
  }
};
