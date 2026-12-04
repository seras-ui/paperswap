// PaperSwap — paper-trading simulator for Solana tokens with live CoinGecko prices.
// Zero dependencies: Node built-in http + fetch only. Run: node server.js
// Market-data logic lives in lib/market.js (shared with api/ and netlify/functions/).
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const { getPrices, getToken, isValidAddress } = require('./lib/market');

const PORT = process.env.PORT || 8792;
const CG_KEY = process.env.COINGECKO_API_KEY || '';
const PUBLIC_DIR = path.join(__dirname, 'public');

function sendJson(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/api/prices') {
    const custom = (url.searchParams.get('custom') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      const payload = await getPrices(custom);
      sendJson(res, 200, payload);
    } catch (err) {
      sendJson(res, 502, { error: 'Prices are unavailable right now. Please try again in a moment.' });
    }
    return;
  }

  if (url.pathname === '/api/token') {
    const address = (url.searchParams.get('address') || '').trim();
    if (!isValidAddress(address)) {
      sendJson(res, 400, {
        error:
          'That does not look like a Solana token address. It should be 32–44 letters and numbers, with no spaces.',
      });
      return;
    }
    try {
      const payload = await getToken(address);
      sendJson(res, 200, payload);
    } catch (err) {
      sendJson(res, err.httpStatus || 502, {
        error: err.message || 'Something went wrong while looking up this token.',
      });
    }
    return;
  }

  // Static files: try public/ first, then the project root (flat layout)
  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
  };
  const rel = url.pathname === '/' ? '/index.html' : url.pathname;
  const candidates = [
    path.normalize(path.join(PUBLIC_DIR, rel)),
    path.normalize(path.join(__dirname, rel)),
  ];
  const safe = candidates.filter(
    (p) => p.startsWith(PUBLIC_DIR) || p.startsWith(__dirname + path.sep)
  );
  if (!safe.length) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  const tryRead = (i) => {
    if (i >= safe.length) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
      return;
    }
    fs.readFile(safe[i], (err, data) => {
      if (err) return tryRead(i + 1);
      res.writeHead(200, { 'content-type': MIME[path.extname(safe[i])] || 'application/octet-stream' });
      res.end(data);
    });
  };
  tryRead(0);
});

server.listen(PORT, () => {
  console.log(
    `PaperSwap running at http://localhost:${PORT} (mode: ${CG_KEY ? 'full' : 'basic, no CoinGecko key'})`
  );
});
