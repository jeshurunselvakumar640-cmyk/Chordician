import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../../server/app.js';

function startTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`
      });
    });
  });
}

test('Backend API: /api/health reports status without leaking secrets', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(typeof body.hasApiKey, 'boolean');
    assert.equal(typeof body.hasTavilyKey, 'boolean');
    assert.equal(body.GEMINI_API_KEY, undefined);
    assert.equal(body.TAVILY_KEY, undefined);
  } finally {
    server.close();
  }
});

test('Backend API: /api/chordex/analyze rejects missing image and unsupported MIME types', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const resEmpty = await fetch(`${baseUrl}/api/chordex/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(resEmpty.status, 400);
    const emptyJson = await resEmpty.json();
    assert.equal(emptyJson.code, 'NO_IMAGE');

    const resBadMime = await fetch(`${baseUrl}/api/chordex/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })
    });
    assert.equal(resBadMime.status, 415);
    const badMimeJson = await resBadMime.json();
    assert.equal(badMimeJson.code, 'UNSUPPORTED_IMAGE');
  } finally {
    server.close();
  }
});

test('Backend API: /api/import-internet/search handles missing query cleanly (no ReferenceError)', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const resEmpty = await fetch(`${baseUrl}/api/import-internet/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(resEmpty.status, 400);
    const body = await resEmpty.json();
    assert.equal(body.success, false);
    assert.equal(body.code, 'EMPTY_QUERY');
  } finally {
    server.close();
  }
});

test('Backend API: /api/import-internet/extract blocks localhost & private SSRF URLs', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    for (const badUrl of ['http://127.0.0.1:8080/secret', 'http://localhost:3001/api/health', 'http://169.254.169.254/latest/meta-data/']) {
      const res = await fetch(`${baseUrl}/api/import-internet/extract`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: badUrl })
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.success, false);
      assert.equal(body.code, 'BLOCKED_URL');
    }
  } finally {
    server.close();
  }
});

test('Backend API: Removed Lyrical routes return non-200 (not registered)', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/api/lyrical/songs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'test' })
    });
    assert.ok(res.status === 404 || res.status === 405, `Expected 404/405 for removed lyrical route, got ${res.status}`);
  } finally {
    server.close();
  }
});
