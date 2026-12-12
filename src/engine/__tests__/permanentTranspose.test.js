import assert from 'node:assert/strict';
import {
  transposeSongPermanently,
  transposeSong,
  formatKeyDisplayName,
  formatSemitoneIntervalLabel
} from '../../services/transposer.js';

function test(name, fn) {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (err) {
    console.error(`✗ ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

const sampleSongD = {
  id: 'song-test-d',
  title: 'Test Worship Song',
  artist: 'Test Artist',
  originalKey: 'D',
  category: 'English',
  style: { category: 'Ballad', name: 'SlowPiano', number: '045' },
  tempo: 72,
  timeSignature: '4/4',
  notes: 'Pad softly on Intro; build at Chorus.',
  favorite: true,
  createdByUid: 'uid-owner',
  sections: [
    {
      id: 'sec-1',
      name: 'Verse 1',
      rows: [
        { id: 'r1', type: 'chords', content: 'D       G     A      Bm' },
        { id: 'r2', type: 'lyrics', content: 'Praise the Lord in every place' },
        { id: 'r3', type: 'chords', content: 'Em      D/F#   Gmaj7   A7sus4   A7' },
        { id: 'r4', type: 'lyrics', content: 'Lift His name [Lead: D F# A d\']' },
        { id: 'r5', type: 'lead', content: "d  f#  a  d'  a2" },
        { id: 'r6', type: 'bass', content: 'D2   F#2   G2   A2' },
        { id: 'r7', type: 'notes', content: 'Repeat Verse softly without drums' }
      ]
    },
    {
      id: 'sec-2',
      name: 'Chorus',
      rows: [
        { id: 'r8', type: 'chords', content: 'D   Bm7   Gdim   Aaug   C#dim/G' },
        { id: 'r9', type: 'lyrics', content: 'Hallelujah to the King' }
      ]
    }
  ]
};

test('D Major -> F Major transposes chords, slash chords, 7th, extended, lead, and bass accurately', () => {
  const result = transposeSongPermanently(sampleSongD, 'F');
  assert.equal(result.originalKey, 'F');
  assert.equal(result.activeKey, undefined);
  assert.equal(result.semitoneDelta, undefined);

  const vRows = result.sections[0].rows;
  assert.equal(vRows[0].displayContent, undefined);
  assert.match(vRows[0].content, /^F\s+Bb\s+C\s+Dm$/);
  assert.equal(vRows[1].content, 'Praise the Lord in every place');
  assert.match(vRows[2].content, /^Gm\s+F\/A\s+Bbmaj7\s+C7sus4\s+C7$/);
  assert.match(vRows[3].content, /Lift His name \[Lead: F A C f'\]/);
  assert.equal(vRows[4].content, "f  a  c  f'  c2");
  assert.equal(vRows[5].content, 'F2   A2   Bb2   C2');
  // Non-musical performance notes untouched
  assert.equal(vRows[6].content, 'Repeat Verse softly without drums');

  const cRows = result.sections[1].rows;
  assert.match(cRows[0].content, /^F\s+Dm7\s+Bbdim\s+Caug\s+Edim\/Bb$/);
  assert.equal(cRows[1].content, 'Hallelujah to the King');

  // Metadata preserved verbatim
  assert.equal(result.title, sampleSongD.title);
  assert.equal(result.artist, sampleSongD.artist);
  assert.equal(result.category, sampleSongD.category);
  assert.deepEqual(result.style, sampleSongD.style);
  assert.equal(result.tempo, 72);
  assert.equal(result.notes, sampleSongD.notes);
  assert.equal(result.favorite, true);
  assert.equal(result.createdByUid, 'uid-owner');
  assert.equal(result.sections[0].name, 'Verse 1');
  assert.equal(result.sections[1].name, 'Chorus');
});

test('Does NOT double-transpose if input song had transient temporary displayContent', () => {
  // Simulate a view-transposed song object still carrying displayContent in G
  const viewTransposedToG = transposeSong(sampleSongD, 'G');
  // If accidentally passed in, permanent transposer must strip displayContent and transpose from originalKey D -> F
  const result = transposeSongPermanently(viewTransposedToG, 'F');
  assert.equal(result.originalKey, 'F');
  assert.match(result.sections[0].rows[0].content, /^F\s+Bb\s+C\s+Dm$/);
});

test('Round-trip transpositions restore original musical content cleanly', () => {
  const keysToRoundTrip = [
    ['D', 'F'],
    ['C', 'G'],
    ['G', 'Bb'],
    ['Eb', 'C'],
    ['F#', 'A']
  ];

  for (const [startKey, midKey] of keysToRoundTrip) {
    const startSong = transposeSongPermanently(sampleSongD, startKey);
    const midSong = transposeSongPermanently(startSong, midKey);
    assert.equal(midSong.originalKey, midKey);
    const backSong = transposeSongPermanently(midSong, startKey);
    assert.equal(backSong.originalKey, startKey);
    assert.equal(backSong.sections[0].rows[0].content.replace(/\s+/g, ' '), startSong.sections[0].rows[0].content.replace(/\s+/g, ' '));
    assert.equal(backSong.sections[0].rows[2].content.replace(/\s+/g, ' '), startSong.sections[0].rows[2].content.replace(/\s+/g, ' '));
    assert.equal(backSong.sections[0].rows[4].content.replace(/\s+/g, ' '), startSong.sections[0].rows[4].content.replace(/\s+/g, ' '));
    assert.equal(backSong.sections[0].rows[5].content.replace(/\s+/g, ' '), startSong.sections[0].rows[5].content.replace(/\s+/g, ' '));
  }
});

test('Enharmonic permanent key switch (C# -> Db) respells chords & notes accurately', () => {
  const sharpSong = transposeSongPermanently(sampleSongD, 'C#');
  assert.equal(sharpSong.originalKey, 'C#');
  const flatSong = transposeSongPermanently(sharpSong, 'Db');
  assert.equal(flatSong.originalKey, 'Db');
  assert.match(flatSong.sections[0].rows[0].content, /Db\s+Gb\s+Ab\s+Bbm/);
});

test('Helper labels format key display name and semitone interval cleanly', () => {
  assert.equal(formatKeyDisplayName('D'), 'D Major');
  assert.equal(formatKeyDisplayName('F#m'), 'F# Minor');
  assert.match(formatSemitoneIntervalLabel('D', 'F'), /\+3 semitones/);
  assert.match(formatSemitoneIntervalLabel('D', 'C'), /-2 semitones/);
});

console.log('\nAll permanent transpose tests finished.');
