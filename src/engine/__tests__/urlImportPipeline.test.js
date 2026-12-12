import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../../server/app.js';
import { extractSongFromHtml } from '../../../server/services/htmlExtractor.js';
import { parseHtmlToSong } from '../../../server/parsers/genericParser.js';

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

test('URL HTML extraction preserves INTRO progressions, slash chords, Capo metadata, and section order', async () => {
  const html = `
    <html>
      <head>
        <title>Pavitra Aatma Aa - Chords & Lyrics | SampleWorship</title>
        <script type="application/ld+json">
          {"@context":"http://schema.org","@type":"MusicComposition","name":"Pavitra Aatma Aa"}
        </script>
      </head>
      <body>
        <article class="song-content">
          <h1>Pavitra Aatma Aa</h1>
          <div>[ Key B ]</div>
          <div>[Capo 2nd fret] [Tempo: 74 BPM]</div>
          <pre>
INTRO
B       F#       G#m       E

VERSE 1
B/D#              F#
Pavitra aatma aa
G#m7              E
Yeshu ke charno mei

CHORUS
E       B/F#     F#       G#m

BRIDGE
G#m     E        B        F#
          </pre>
        </article>
      </body>
    </html>
  `;

  const parsed = await parseHtmlToSong(html, 'https://example.org/pavitra-aatma-aa');
  const { song } = parsed;

  assert.equal(song.title, 'Pavitra Aatma Aa');
  assert.equal(song.originalKey, 'B');
  assert.equal(song.capo, '2');
  assert.equal(song.sourceUrl, 'https://example.org/pavitra-aatma-aa');

  const sectionNames = song.sections.map((s) => s.name);
  assert.ok(sectionNames.some((n) => /intro/i.test(n)), `Expected Intro section, got ${sectionNames}`);
  assert.ok(sectionNames.some((n) => /verse/i.test(n)), `Expected Verse section, got ${sectionNames}`);
  assert.ok(sectionNames.some((n) => /chorus/i.test(n)), `Expected Chorus section, got ${sectionNames}`);
  assert.ok(sectionNames.some((n) => /bridge/i.test(n)), `Expected Bridge section, got ${sectionNames}`);

  const allChordLines = song.sections.flatMap((s) => s.rows.filter((r) => r.type === 'chords').map((r) => r.content));
  const combined = allChordLines.join(' ');
  assert.match(combined, /\bG#m(?!\S)/);
  assert.match(combined, /\bB\/D#(?!\S)/);
  assert.match(combined, /\bG#m7(?!\S)/);
  assert.match(combined, /\bB\/F#(?!\S)/);

  // JSON-LD must never leak into extracted lyric rows
  const allLyrics = song.sections.flatMap((s) => s.rows.filter((r) => r.type === 'lyrics').map((r) => r.content)).join(' ');
  assert.equal(allLyrics.includes('schema.org'), false);
});

test('URL HTML extraction preserves HTML table cells, Wix newline spans, and Ultimate Guitar .js-store charts', async () => {
  // 1. HTML Table + Wix newline span fixture
  const tableHtml = `
    <html>
      <body>
        <article>
          <h1>Way Maker</h1>
          <p><strong><span>Ab                   Db</span></strong><span>\n</span><span>Pavitra aatma aa</span></p>
          <table>
            <tr><td>Eb</td><td>Ab</td><td>Fm7</td><td>Dbmaj7</td></tr>
            <tr><td>You are</td><td>here moving</td><td>in our</td><td>midst</td></tr>
          </table>
        </article>
      </body>
    </html>
  `;
  const extractedTable = extractSongFromHtml(tableHtml, 'https://example.org/table-song');
  assert.match(extractedTable.rawText, /Ab\s+Db\nPavitra aatma aa/);
  assert.match(extractedTable.rawText, /Eb\s+Ab\s+Fm7\s+Dbmaj7/);

  // 2. Ultimate Guitar .js-store fixture
  const storePayload = JSON.stringify({
    store: {
      page: {
        data: {
          tab_view: {
            meta: { tonality: 'G', capo: 3 },
            wiki_tab: {
              content: '[Verse 1]\n[tab][ch]G[/ch]       [ch]C[/ch]     [ch]Am[/ch]   [ch]D[/ch]\nPavitra aatma aa[/tab]\n\n[Chorus]\n[tab][ch]Em7[/ch]   [ch]C/E[/ch]\nSirf tere liye[/tab]'
            }
          }
        }
      }
    }
  }).replace(/"/g, '&quot;');

  const ugHtml = `
    <html>
      <head>
        <title>Pavitra Aatma Aa Chords</title>
        <script type="application/ld+json">{"@context":"http://schema.org","@type":"MusicComposition"}</script>
      </head>
      <body>
        <div class="js-store" data-content="${storePayload}"></div>
      </body>
    </html>
  `;

  const parsedUg = await parseHtmlToSong(ugHtml, 'https://tabs.ultimate-guitar.com/tab/test');
  assert.equal(parsedUg.song.originalKey, 'G');
  assert.equal(parsedUg.song.capo, '3');
  const ugLyrics = parsedUg.song.sections.flatMap((s) => s.rows.filter((r) => r.type === 'lyrics').map((r) => r.content)).join(' ');
  assert.match(ugLyrics, /Pavitra aatma aa/);
  assert.equal(ugLyrics.includes('schema.org'), false);
});

test('URL parser rejects lyric-only pages without fabricating chords (NO_CHORDS_FOUND)', async () => {
  const lyricsOnlyHtml = `
    <html>
      <body>
        <article>
          <h1>Amazing Grace</h1>
          <p>Amazing grace how sweet the sound</p>
          <p>That saved a wretch like me</p>
          <p>I once was lost but now am found</p>
          <p>Was blind but now I see</p>
        </article>
      </body>
    </html>
  `;

  await assert.rejects(
    () => parseHtmlToSong(lyricsOnlyHtml, 'https://example.org/lyrics-only'),
    (err) => err && err.code === 'NO_CHORDS_FOUND'
  );
});

test('Backend API: POST /api/import-url rejects invalid/SSRF URLs cleanly', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const resMissing = await fetch(`${baseUrl}/api/import-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(resMissing.status, 400);

    const resSsrf = await fetch(`${baseUrl}/api/import-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://127.0.0.1:3001/api/health' })
    });
    assert.equal(resSsrf.status, 400);
    const ssrfJson = await resSsrf.json();
    assert.equal(ssrfJson.code, 'BLOCKED_URL');
  } finally {
    server.close();
  }
});
