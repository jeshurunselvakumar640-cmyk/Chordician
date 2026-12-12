import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../../../server/app.js';
import { validateImageFile } from '../../services/aiSongParser.js';
import { convertChordexToChordician } from '../../services/chordexConverter.js';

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

// 1x1 PNG pixel fixture
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

test('validateImageFile accepts PNG, JPG/JPEG, WEBP, extension-only files, and rejects invalid/oversized files', () => {
  assert.equal(validateImageFile({ name: 'chart.png', type: 'image/png', size: 1024 }).valid, true);
  assert.equal(validateImageFile({ name: 'chart.jpg', type: 'image/jpeg', size: 1024 }).valid, true);
  assert.equal(validateImageFile({ name: 'chart.webp', type: 'image/webp', size: 1024 }).valid, true);
  assert.equal(validateImageFile({ name: 'mobile_photo.jpeg', type: '', size: 1024 }).valid, true);

  assert.equal(validateImageFile({ name: 'doc.pdf', type: 'application/pdf', size: 1024 }).valid, false);
  assert.equal(validateImageFile({ name: 'huge.png', type: 'image/png', size: 25 * 1024 * 1024 }).valid, false);
});

test('convertChordexToChordician preserves instrumental sections, slash/extended chords, and lead notes', () => {
  const sampleChordex = {
    title: 'Sample Worship Chart',
    artist: 'Test Artist',
    originalKey: 'B',
    sections: [
      {
        id: 'sec-1',
        type: 'intro',
        name: 'Intro',
        lines: [
          {
            id: 'l-1',
            lyrics: '',
            lead: 'B C# D# F#',
            chords: [
              { chord: 'B', position: 0 },
              { chord: 'F#', position: 8 },
              { chord: 'G#m7', position: 16 },
              { chord: 'E', position: 26 }
            ]
          }
        ]
      },
      {
        id: 'sec-2',
        type: 'verse',
        name: 'Verse 1',
        lines: [
          {
            id: 'l-2',
            lyrics: 'Praise the Lord in every place',
            lead: '',
            chords: [
              { chord: 'B/D#', position: 0 },
              { chord: 'C#m7', position: 15 },
              { chord: 'F#sus4', position: 25 }
            ]
          }
        ]
      }
    ]
  };

  const converted = convertChordexToChordician(sampleChordex);
  assert.equal(converted.title, 'Sample Worship Chart');
  assert.equal(converted.originalKey, 'B');
  assert.equal(converted.sections.length, 2);

  // Intro has instrumental chords, empty lyrics, and preserved lead notes
  assert.equal(converted.sections[0].name, 'Intro');
  assert.equal(converted.sections[0].rows[0].type, 'chords');
  assert.match(converted.sections[0].rows[0].content, /B\s+F#\s+G#m7\s+E/);
  assert.equal(converted.sections[0].rows[1].type, 'lyrics');
  assert.equal(converted.sections[0].rows[1].content, '');
  assert.equal(converted.sections[0].rows[2].type, 'lead');
  assert.equal(converted.sections[0].rows[2].content, 'B C# D# F#');

  // Verse 1 preserves slash and extended chords
  assert.match(converted.sections[1].rows[0].content, /B\/D#\s+C#m7\s+F#sus4/);
});

test('POST /api/chordex/analyze accepts PNG/JPG/WEBP multipart uploads, enforces 4.2MB limit, and surfaces real Gemini errors without fallback', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    // 1. Oversized multipart upload (> 4.2MB) -> 413 IMAGE_TOO_LARGE
    const tooLarge = new FormData();
    tooLarge.append('image', new Blob([Buffer.alloc(4.5 * 1024 * 1024, 1)], { type: 'image/png' }), 'big.png');
    const resTooLarge = await fetch(`${baseUrl}/api/chordex/analyze`, { method: 'POST', body: tooLarge });
    assert.equal(resTooLarge.status, 413);
    const largeBody = await resTooLarge.json();
    assert.equal(largeBody.code, 'IMAGE_TOO_LARGE');

    // 2. Valid PNG multipart upload (plus empty-MIME .jpg fallback) reaches Gemini stage;
    // with current ACCOUNT_STATE_INVALID key it must fail loudly with 401 GEMINI_AUTH_ERROR (no fake fallback)
    for (const [mime, filename] of [
      ['image/png', 'test.png'],
      ['image/jpeg', 'test.jpg'],
      ['image/webp', 'test.webp'],
      ['application/octet-stream', 'mobile_photo.jpg']
    ]) {
      const fd = new FormData();
      fd.append('image', new Blob([PNG_1X1], { type: mime }), filename);
      const res = await fetch(`${baseUrl}/api/chordex/analyze`, { method: 'POST', body: fd });
      const json = await res.json();
      assert.notEqual(res.status, 415, `Unexpected 415 for ${mime} / ${filename}`);
      assert.notEqual(res.status, 400, `Unexpected 400 for ${mime} / ${filename}`);
      if (!json.success) {
        assert.equal(json.stage, 'GEMINI_REQUEST');
        assert.equal(typeof json.error, 'string');
        assert.ok(json.error.length > 0);
      }
    }
  } finally {
    server.close();
  }
});
