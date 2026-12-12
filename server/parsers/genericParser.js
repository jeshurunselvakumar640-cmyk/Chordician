import { extractSongFromHtml } from '../services/htmlExtractor.js';
import { normalizeSongData } from '../services/songNormalizer.js';
import { analyzeSongTextWithChordexAI } from '../services/chordexTextAnalyzer.js';
import { parseSmartPaste } from '../../src/engine/smartPaste/smartPasteParser.js';

function countSongChords(song) {
  return (song?.sections || []).reduce((acc, sec) => {
    return acc + (sec?.rows || []).filter((r) => r?.type === 'chords' && String(r?.content || '').trim().length > 0).length;
  }, 0);
}

/**
 * HTML Song Parser integrating conventional HTML + Smart Paster parsing first,
 * with Gemini / Chordex AI fallback when webpage structure is ambiguous or chord parsing needs help.
 * Never fabricates missing chords when a webpage contains only lyrics or plain text.
 */
export async function parseHtmlToSong(html, sourceUrl = '') {
  const extracted = extractSongFromHtml(html, sourceUrl);

  let song = null;
  const warnings = [];

  // 1. Primary: Deterministic HTML extraction + Smart Paster chord alignment engine
  const smartPasteResult = parseSmartPaste(extracted.rawText, {
    title: extracted.title,
    artist: extracted.artist,
    originalKey: extracted.originalKey,
    sourceUrl
  });

  let conventionalConfidence = 0;
  if (smartPasteResult.success && smartPasteResult.song) {
    song = smartPasteResult.song;
    conventionalConfidence = Number(smartPasteResult.confidence || 0);
    if (smartPasteResult.warnings) warnings.push(...smartPasteResult.warnings);
  } else {
    song = normalizeSongData(extracted, sourceUrl);
  }

  let totalChords = countSongChords(song);

  // 2. Intelligent Fallback: Use Gemini / Chordex AI when conventional parsing could not
  // reliably identify chords/sections (0 chord rows or low confidence < 0.5)
  const needsAiFallback = (totalChords === 0 || conventionalConfidence < 0.5) && Boolean(process.env.GEMINI_API_KEY);
  if (needsAiFallback) {
    try {
      console.log('[Chordex AI URL Fallback] Running intelligent chord sheet reconstruction with Gemini...');
      const aiSong = await analyzeSongTextWithChordexAI(extracted.rawText, {
        title: extracted.title,
        artist: extracted.artist,
        originalKey: extracted.originalKey,
        sourceUrl
      });

      if (aiSong && Array.isArray(aiSong.sections) && aiSong.sections.length > 0) {
        const aiChords = countSongChords(aiSong);
        if (aiChords > totalChords || (totalChords > 0 && conventionalConfidence < 0.45 && aiChords > 0)) {
          song = aiSong;
          totalChords = aiChords;
        }
      }
    } catch (aiErr) {
      console.warn('[Chordex AI URL Fallback] AI reconstruction skipped or failed:', aiErr.message);
    }
  }

  // 3. Reject lyric-only / non-chord webpages cleanly rather than inventing missing chords
  if (totalChords === 0) {
    const err = new Error(
      'This webpage appears to contain lyrics or text without musical chords. Please select another Tavily search result or paste chords manually in Smart Paste.'
    );
    err.code = 'NO_CHORDS_FOUND';
    throw err;
  }

  // 4. Preserve capo & sourceUrl metadata for preview/editor without polluting unrelated fields
  if (extracted.capo) {
    song.capo = extracted.capo;
    const existingNotes = String(song.notes || '').trim();
    if (!/\bcapo\b/i.test(existingNotes)) {
      song.notes = existingNotes ? `${existingNotes}\nCapo: ${extracted.capo}` : `Capo: ${extracted.capo}`;
    }
  }

  if (sourceUrl && !song.sourceUrl) {
    song.sourceUrl = sourceUrl;
  }

  return {
    song,
    warnings
  };
}
