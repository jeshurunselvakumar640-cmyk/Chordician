/**
 * Key-Aware Lead Note Auto-Accidental Helper (v4.3)
 *
 * Provides real-time diatonic accidental resolution for manual Lead note typing
 * based on the active song key family from keyChordFamilies.js.
 */

import { getKeyGuideData } from '../data/keyChordFamilies.js';

/**
 * Extracts a map of base letter notes (A-G) to their diatonic scale pitch in the selected key.
 *
 * @param {string} selectedKey - e.g. "D", "G", "F", "Fm", "Db", "C"
 * @returns {Record<string, string>|null} e.g. { 'F': 'F#', 'C': 'C#', 'D': 'D', ... }
 */
export function getScaleNoteMap(selectedKey) {
  if (!selectedKey || typeof selectedKey !== 'string') return null;
  const guide = getKeyGuideData(selectedKey);
  if (!guide || !Array.isArray(guide.scale)) return null;

  const map = {};
  guide.scale.forEach((note) => {
    if (typeof note === 'string' && note.length > 0) {
      const base = note.charAt(0).toUpperCase();
      map[base] = note;
    }
  });
  return map;
}

/**
 * Resolves a single note token according to the key's diatonic scale map.
 *
 * Rules:
 * - If token already has an accidental (#, b, ♯, ♭), preserve it verbatim (e.g. 'F#' -> 'F#', 'Bb4' -> 'Bb4').
 * - If token is a bare natural note letter A-G (with optional octave digit 0-8), map base letter to key scale.
 * - Non-note tokens or unrecognized characters are returned unchanged.
 *
 * @param {string} token - e.g. "f", "F4", "c", "F#", "Bb", "g#4"
 * @param {Record<string, string>} scaleMap - mapping from getScaleNoteMap
 * @returns {string}
 */
/**
 * Resolves a single typed note token against the song's key scale map.
 * - Preserves explicit accidentals (e.g. "F#", "Bb", "c#", "B4", "A'")
 * - Applies scale mapping to bare natural letters (e.g. "F" -> "F#" in D major)
 * - Cleans duplicate accidentals ("F##" -> "F#", "Bbb" -> "Bb") and duplicate apostrophes ("A''" -> "A'")
 * - Optionally marks the note as higher octave with a single trailing apostrophe ("A'")
 *
 * @param {string} token - The single note token (e.g. "f", "F", "f#", "G4", "A'")
 * @param {Object.<string, string>} scaleMap - Map returned by getScaleNoteMap
 * @param {{ highOctave?: boolean }} [options]
 * @returns {string} The resolved token
 */
export function resolveLeadToken(token, scaleMap, options = {}) {
  if (!token || typeof token !== 'string' || !scaleMap) return token;

  // Clean duplicate accidentals and duplicate apostrophes
  const cleanToken = token
    .replace(/##+|♯♯+/g, '#')
    .replace(/bb+|♭♭+/g, 'b')
    .replace(/''+/g, "'");

  const match = cleanToken.match(/^([A-Ga-g])([#b♯♭]?)(['0-8]?)$/);
  if (!match) return cleanToken;

  const base = match[1].toUpperCase();
  const accidental = match[2];
  let octave = match[3] || '';

  if (options.highOctave && !/^[0-8]$/.test(octave)) {
    octave = "'";
  }

  // 1. Explicit accidental already present -> preserve verbatim
  if (accidental) {
    const cleanAcc = accidental === '♯' ? '#' : accidental === '♭' ? 'b' : accidental;
    return `${base}${cleanAcc}${octave}`;
  }

  // 2. Bare natural letter -> apply scale mapping
  const scaleNote = scaleMap[base];
  if (scaleNote) {
    return `${scaleNote}${octave}`;
  }

  return `${base}${octave}`;
}

/**
 * Helper to check if a token is a valid musical note token (A-G with optional accidental & octave marker ' or 0-8).
 */
function isLeadNoteToken(token) {
  if (!token || typeof token !== 'string') return false;
  const clean = token
    .replace(/##+|♯♯+/g, '#')
    .replace(/bb+|♭♭+/g, 'b')
    .replace(/''+/g, "'");
  return /^([A-Ga-g])([#b♯♭]?)(['0-8]?)$/.test(clean);
}

/**
 * Transforms only the active note token at the cursor position during manual typing.
 *
 * Invariants:
 * - Only operates on manual keyboard entry (never on paste, undo/redo, or import).
 * - Only modifies the active token at the cursor without reprocessing earlier/later notes.
 * - Deletion/Backspace leaves notes as-is without re-sharpening/re-flattening.
 * - Automatically appends exactly one trailing space after each normalized note when followed by no space.
 * - Manually typed spaces are preserved verbatim.
 * - Supports automatic higher-octave apostrophe notation (Shift+A-G on desktop, uppercase A-G on mobile).
 *
 * @param {string} newValue - The new raw string from input onChange
 * @param {string} prevValue - The previous string before onChange
 * @param {number} cursorPosition - The current selectionStart in input
 * @param {string} selectedKey - The active song key (e.g. "D", "Fm")
 * @param {boolean} [isPaste=false] - Whether this change was caused by a paste
 * @param {Object} [options] - Optional input metadata for octave & undo/selection handling
 * @param {boolean} [options.highOctave=false] - Explicit higher-octave trigger (e.g. Desktop Shift+A-G)
 * @param {boolean} [options.mobileUpperToHighOctave=false] - Mobile keyboard rule: lowercase=normal, uppercase=higher octave
 * @param {string} [options.inputType=''] - Native InputEvent.inputType
 * @param {string} [options.insertedData=''] - Newly inserted character(s) from InputEvent.data
 * @param {boolean} [options.selectionReplaced=false] - Whether typing replaced a non-empty text selection
 * @returns {{ content: string, cursorOffset: number }}
 */
export function handleLeadInputChange(newValue, prevValue, cursorPosition, selectedKey, isPaste = false, options = {}) {
  if (!selectedKey || isPaste || typeof newValue !== 'string') {
    return { content: newValue, cursorOffset: 0 };
  }

  const inputType = options.inputType || '';
  if (inputType === 'historyUndo' || inputType === 'historyRedo' || inputType.startsWith('delete')) {
    return { content: newValue, cursorOffset: 0 };
  }

  // If deletion occurred (length decreased and not replacing a selection), do not auto-expand
  if (!options.selectionReplaced && prevValue && newValue.length < prevValue.length) {
    return { content: newValue, cursorOffset: 0 };
  }

  const scaleMap = getScaleNoteMap(selectedKey);
  if (!scaleMap) {
    return { content: newValue, cursorOffset: 0 };
  }

  const pos = typeof cursorPosition === 'number' ? cursorPosition : newValue.length;

  // Find token boundaries around cursor
  const textBefore = newValue.slice(0, pos);
  const textAfter = newValue.slice(pos);

  const wordBeforeMatch = textBefore.match(/(\S+)$/);
  if (!wordBeforeMatch) {
    return { content: newValue, cursorOffset: 0 };
  }

  const tokenPrefix = wordBeforeMatch[1];
  const wordStart = pos - tokenPrefix.length;

  const wordAfterMatch = textAfter.match(/^(\S*)/);
  const tokenSuffix = wordAfterMatch ? wordAfterMatch[1] : '';
  const wordEnd = pos + tokenSuffix.length;

  const fullToken = newValue.slice(wordStart, wordEnd);

  if (!isLeadNoteToken(fullToken)) {
    return { content: newValue, cursorOffset: 0 };
  }

  // Determine whether this manual entry should produce a higher-octave apostrophe (')
  const typedChar = typeof options.insertedData === 'string' && options.insertedData.length > 0
    ? options.insertedData
    : (pos > 0 ? newValue[pos - 1] : '');
  const effectiveHighOctave = Boolean(options.highOctave) || (
    Boolean(options.mobileUpperToHighOctave) && /^[A-G]$/.test(typedChar)
  );

  const resolvedToken = resolveLeadToken(fullToken, scaleMap, { highOctave: effectiveHighOctave });

  // Check if text after wordEnd already has a space separator
  const restOfText = newValue.slice(wordEnd);
  const alreadyHasSpace = restOfText.startsWith(' ');

  // If already followed by a space, we only need the resolved token itself
  if (alreadyHasSpace) {
    if (resolvedToken === fullToken) {
      return { content: newValue, cursorOffset: 0 };
    }
    const updatedContent = newValue.slice(0, wordStart) + resolvedToken + restOfText;
    const lengthDiff = resolvedToken.length - fullToken.length;
    return { content: updatedContent, cursorOffset: lengthDiff };
  }

  // Otherwise, append exactly one space after the normalized note
  const resolvedWithSpace = `${resolvedToken} `;
  const updatedContent = newValue.slice(0, wordStart) + resolvedWithSpace + restOfText;
  const lengthDiff = resolvedWithSpace.length - fullToken.length;

  return {
    content: updatedContent,
    cursorOffset: lengthDiff
  };
}
