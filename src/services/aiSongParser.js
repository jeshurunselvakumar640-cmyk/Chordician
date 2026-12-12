import { convertChordexToChordician, validateChordexData } from './chordexConverter.js';
import { fetchWithRetry } from '../utils/apiClient.js';

export const DEMO_PRESETS = [
  {
    id: 'amazing_grace',
    name: 'Amazing Grace (Classic Hymn Chart)',
    description: 'Chords, lyrics, and piano lead melody in Key of C',
    chordexJson: {
      title: 'Amazing Grace',
      artist: 'John Newton',
      originalKey: 'C',
      overallConfidence: 0.98,
      sections: [
        {
          id: 'sec-1',
          name: 'Verse 1',
          type: 'verse',
          lines: [
            {
              id: 'l1',
              lyrics: 'Amazing grace, how sweet the sound',
              chords: [
                { chord: 'C', position: 0, confidence: 0.99 },
                { chord: 'F', position: 9, confidence: 0.96 },
                { chord: 'C', position: 20, confidence: 0.98 },
                { chord: 'G', position: 29, confidence: 0.95 }
              ],
              confidence: 0.98
            },
            {
              id: 'l2',
              lyrics: 'That saved a wretch like me',
              chords: [
                { chord: 'C', position: 0, confidence: 0.97 },
                { chord: 'G7', position: 18, confidence: 0.94 }
              ],
              confidence: 0.96
            },
            {
              id: 'l3',
              lyrics: 'I once was lost, but now am found',
              chords: [
                { chord: 'C', position: 0, confidence: 0.98 },
                { chord: 'C7', position: 9, confidence: 0.93 },
                { chord: 'F', position: 18, confidence: 0.97 },
                { chord: 'C', position: 27, confidence: 0.96 }
              ],
              confidence: 0.97
            },
            {
              id: 'l4',
              lyrics: 'Was blind, but now I see.',
              chords: [
                { chord: 'Am', position: 0, confidence: 0.95 },
                { chord: 'G7', position: 10, confidence: 0.94 },
                { chord: 'C', position: 20, confidence: 0.98 }
              ],
              confidence: 0.97
            }
          ]
        },
        {
          id: 'sec-2',
          name: 'Chorus',
          type: 'chorus',
          lines: [
            {
              id: 'l5',
              lyrics: "'Twas grace that taught my heart to fear",
              chords: [
                { chord: 'C', position: 0, confidence: 0.97 },
                { chord: 'F', position: 12, confidence: 0.95 },
                { chord: 'C', position: 24, confidence: 0.96 },
                { chord: 'G', position: 33, confidence: 0.94 }
              ],
              confidence: 0.96
            },
            {
              id: 'l6',
              lyrics: 'And grace my fears relieved',
              chords: [
                { chord: 'Am', position: 0, confidence: 0.94 },
                { chord: 'F', position: 10, confidence: 0.95 },
                { chord: 'C/E', position: 17, confidence: 0.92 },
                { chord: 'G7', position: 21, confidence: 0.93 },
                { chord: 'C', position: 25, confidence: 0.97 }
              ],
              confidence: 0.95
            }
          ]
        }
      ]
    }
  },
  {
    id: 'maravaamal',
    name: 'Maravaamal Ninaiththeeraiyaa (Worship Chart)',
    description: 'Attached chords and lyrics reconstructed into two-layer layout',
    chordexJson: {
      title: 'Maravaamal Ninaiththeeraiyaa',
      artist: 'Traditional Worship',
      originalKey: 'Dm',
      overallConfidence: 0.96,
      sections: [
        {
          id: 'sec-1',
          name: 'Verse 1',
          type: 'verse',
          lines: [
            {
              id: 'l1',
              lyrics: 'Maravaamal Ninaiththeeraiyaa',
              chords: [
                { chord: 'Dm', position: 0, confidence: 0.98 },
                { chord: 'Am', position: 24, confidence: 0.95 }
              ],
              confidence: 0.97
            },
            {
              id: 'l2',
              lyrics: 'Manathaara NanCRi Solvaen-2',
              chords: [
                { chord: 'A#', position: 0, confidence: 0.96 },
                { chord: 'C', position: 11, confidence: 0.94 },
                { chord: 'Dm', position: 20, confidence: 0.97 }
              ],
              confidence: 0.95
            },
            {
              id: 'l3',
              lyrics: 'Iravum Pakalum EGNai Ninainthu',
              chords: [
                { chord: 'A#', position: 0, confidence: 0.95 },
                { chord: 'G', position: 20, confidence: 0.94 }
              ],
              confidence: 0.95
            },
            {
              id: 'l4',
              lyrics: 'Ithuvarai Nadaththineerae-2',
              chords: [
                { chord: 'C', position: 0, confidence: 0.96 },
                { chord: 'F', position: 19, confidence: 0.94 },
                { chord: 'A7', position: 24, confidence: 0.93 }
              ],
              confidence: 0.94
            }
          ]
        },
        {
          id: 'sec-2',
          name: 'Chorus',
          type: 'chorus',
          lines: [
            {
              id: 'l5',
              lyrics: 'Nanti NanRi Aiyaa GAa...... Aa.......',
              chords: [
                { chord: 'A#', position: 0, confidence: 0.95 },
                { chord: 'C', position: 8, confidence: 0.94 },
                { chord: 'G', position: 18, confidence: 0.92 }
              ],
              confidence: 0.93
            },
            {
              id: 'l6',
              lyrics: 'Koti Koti Nanti Aiyaa-2- Maravaamal',
              chords: [
                { chord: 'A#', position: 0, confidence: 0.95 },
                { chord: 'C', position: 15, confidence: 0.94 },
                { chord: 'Dm', position: 25, confidence: 0.96 }
              ],
              confidence: 0.95
            }
          ]
        }
      ]
    }
  }
];

const SUPPORTED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp'
]);

const MAX_RAW_FILE_BYTES = 20 * 1024 * 1024; // Reject corrupt/massive files pre-compression
const MAX_UPLOAD_BYTES = 3.5 * 1024 * 1024; // Stay well under Vercel 4.5MB serverless limit
const MAX_IMAGE_DIMENSION = 1800;

/**
 * Validates an uploaded chord sheet image file before preview/compression.
 */
export function validateImageFile(file) {
  if (!file) {
    return { valid: false, error: 'No image selected. Please choose a JPG, PNG, or WEBP file.' };
  }
  const mime = (file.type || '').toLowerCase();
  const extMatch = typeof file.name === 'string' && /\.(jpe?g|png|webp)$/i.test(file.name);

  if (!SUPPORTED_IMAGE_TYPES.has(mime) && !extMatch) {
    return {
      valid: false,
      error: 'Unsupported image format. Please upload a PNG, JPG, JPEG, or WEBP screenshot.'
    };
  }
  if (typeof file.size === 'number' && file.size > MAX_RAW_FILE_BYTES) {
    return {
      valid: false,
      error: 'Image file exceeds 20 MB. Please choose a smaller screenshot or photo.'
    };
  }
  return { valid: true };
}

/**
 * Resizes/compresses large mobile camera photos to fit safely under Vercel payload limits
 * while preserving readable chords & lyrics for Gemini Vision.
 */
export async function compressImageForUpload(file) {
  if (!(file instanceof File || file instanceof Blob)) return file;
  const mime = (file.type || 'image/jpeg').toLowerCase();

  // Small PNG/WEBP/JPG screenshots can be sent as-is without losing sharp text pixels
  if (file.size <= 1.8 * 1024 * 1024 && SUPPORTED_IMAGE_TYPES.has(mime)) {
    return file;
  }

  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return file;
  }

  let bitmap = null;
  try {
    bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    // Try JPEG at high clarity first, step down quality only if still > 3.5 MB
    for (const quality of [0.88, 0.76, 0.64]) {
      const blob = await new Promise((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
      );
      if (blob && (blob.size <= MAX_UPLOAD_BYTES || quality === 0.64)) {
        const baseName = (file.name || 'chord-sheet').replace(/\.[^.]+$/, '');
        return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
      }
    }
    return file;
  } catch (err) {
    console.warn('[Chordex AI] Client image compression skipped:', err?.message || err);
    return file;
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
  }
}

/**
 * Sends image to the backend /api/chordex/analyze endpoint (server-only Gemini API key)
 */
export async function analyzeImageWithChordexAI(imageFile, imageBase64 = null) {
  const formData = new FormData();
  if (imageFile) {
    const check = validateImageFile(imageFile);
    if (!check.valid) {
      throw new Error(check.error);
    }
    const preparedFile = await compressImageForUpload(imageFile);
    if (preparedFile.size > 4.1 * 1024 * 1024) {
      throw new Error('Image is still too large after compression (max 4 MB). Please crop or resize the screenshot.');
    }
    formData.append('image', preparedFile);
  } else if (imageBase64) {
    if (imageBase64.length > 5.5 * 1024 * 1024) {
      throw new Error('Image payload is too large (max 4 MB). Please upload a smaller screenshot.');
    }
    formData.append('imageBase64', imageBase64);
  } else {
    throw new Error('No image provided. Please select a PNG, JPG, or WEBP screenshot.');
  }

  let response;
  try {
    response = await fetchWithRetry('/api/chordex/analyze', {
      method: 'POST',
      body: formData
    }, 1, 1000);
  } catch (networkErr) {
    if (networkErr?.name === 'AbortError') {
      throw new Error('Image analysis timed out. Please try a clearer or smaller image.');
    }
    throw new Error('Network error reaching the analysis server. Please check your connection and try again.');
  }

  let result = null;
  try {
    result = await response.json();
  } catch {
    if (response.status === 413) {
      throw new Error('Image is too large for upload (limit ~4 MB). Please compress or crop it first.');
    }
    throw new Error(`Server returned an unexpected response (HTTP ${response.status}).`);
  }

  if (!response.ok || !result?.success) {
    const errMsg = result?.error || 'Failed to analyze chord sheet on server.';
    throw new Error(errMsg);
  }

  const validation = validateChordexData(result.data);
  if (!validation.valid) {
    throw new Error(validation.error || 'Extracted song data is incomplete.');
  }

  const convertedSong = convertChordexToChordician(result.data);
  return {
    success: true,
    chordexData: result.data,
    convertedSong
  };
}

/**
 * High-level parser that supports both backend Gemini Vision and demo presets
 */
export async function parseSongFromImage(imageFileOrUrl, selectedPresetId = null) {
  if (selectedPresetId) {
    const preset = DEMO_PRESETS.find(p => p.id === selectedPresetId);
    if (preset) {
      await new Promise(r => setTimeout(r, 900));
      const convertedSong = convertChordexToChordician(preset.chordexJson);
      return {
        success: true,
        chordexData: preset.chordexJson,
        song: convertedSong
      };
    }
  }

  try {
    let fileToSend = null;
    let base64ToSend = null;

    if (imageFileOrUrl instanceof File || imageFileOrUrl instanceof Blob) {
      fileToSend = imageFileOrUrl;
    } else if (typeof imageFileOrUrl === 'string') {
      base64ToSend = imageFileOrUrl;
    }

    const res = await analyzeImageWithChordexAI(fileToSend, base64ToSend);
    return {
      success: true,
      chordexData: res.chordexData,
      song: res.convertedSong
    };
  } catch (err) {
    console.error('Chordex AI analysis error:', err);
    return {
      success: false,
      error: err.message || 'Unable to analyze image. Please try again with a clearer screenshot.'
    };
  }
}
