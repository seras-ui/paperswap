// PaperSwap — Netlify Function wrapper around lib/market.js.
// Netlify serves this at /.netlify/functions/token; netlify.toml rewrites
// /api/token to it so the frontend path matches the Node server.
'use strict';

const { getToken, isValidAddress } = require('../../lib/market');

exports.handler = async (event) => {
  const address = ((event.queryStringParameters || {}).address || '').trim();

  if (!isValidAddress(address)) {
    return {
      statusCode: 400,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        error:
          'That does not look like a Solana token address. It should be 32–44 letters and numbers, with no spaces.',
      }),
    };
  }

  try {
    const payload = await getToken(address);
    return {
      statusCode: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    };
  } catch (err) {
    return {
      statusCode: err.httpStatus || 500,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ error: err.message || 'token lookup failed' }),
    };
  }
};
