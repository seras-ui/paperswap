// PaperSwap — Vercel serverless function: GET /api/token?address=<mint>
// Logic lives in lib/market.js (shared with the standalone server.js).
'use strict';

const { getToken, isValidAddress } = require('../lib/market');

module.exports = async (req, res) => {
  const q = (req.query && req.query.address) || '';
  const address = (Array.isArray(q) ? q[0] : String(q)).trim();

  if (!isValidAddress(address)) {
    res.status(400).json({
      error:
        'That does not look like a Solana token address. It should be 32–44 letters and numbers, with no spaces.',
    });
    return;
  }

  try {
    const payload = await getToken(address);
    res.status(200).json(payload);
  } catch (err) {
    res.status(err.httpStatus || 500).json({ error: err.message || 'token lookup failed' });
  }
};
