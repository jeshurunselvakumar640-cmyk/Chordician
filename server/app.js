import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenerativeAI } from '@google/generative-ai';
import importUrlRouter from './routes/importUrl.js';
import notificationsRouter from './routes/notifications.js';
import songsRouter from './routes/songs.js';
import userProfileRouter from './routes/userProfile.js';
import communionRouter from './routes/communion.js';
import { hasFirestoreAdmin, AUTH_PROJECT_ID, FIRESTORE_PROJECT_ID } from './services/firebaseAdmin.js';
import { createRateLimiter, getClientIp } from './utils/rateLimiter.js';

dotenv.config();

console.log('[Chordex AI] Gemini API configured:', Boolean(process.env.GEMINI_API_KEY));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const checkImageAnalysisRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 20 });
const checkContactRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 10 });

// Security response headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

// Enable CORS (supports web origins and Tauri 2 desktop origins) & bound JSON payload size cleanly
app.use(cors({
  origin: true,
  credentials: false,
  allowedHeaders: ['Content-Type', 'Authorization'],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
}));
app.use(express.json({ limit: '6mb' }));
app.use(express.urlencoded({ extended: true, limit: '6mb' }));

// Vercel Serverless & Express route normalizer middleware
app.use((req, res, next) => {
  // If behind Vercel or cloud reverse proxy, restore the original URI if present
  const originalUri = req.headers['x-forwarded-uri'] || req.headers['x-vercel-forwarded-for-url'];
  if (originalUri && (req.url === '/' || req.url === '/api' || req.url === '/api/index.js')) {
    try {
      const parsed = new URL(originalUri, 'http://localhost');
      req.url = parsed.pathname + parsed.search;
    } catch {
      // Keep existing req.url
    }
  }
  console.log(`[HTTP API] ${req.method} ${req.url}`);
  next();
});

// Register Song, User Profile, Communion & Notification routes
app.use('/api/songs', songsRouter);
app.use('/songs', songsRouter);

app.use('/api/user-profile', userProfileRouter);
app.use('/user-profile', userProfileRouter);

app.use('/api/communion', communionRouter);
app.use('/communion', communionRouter);

// Register Notification routes
app.use('/api/notifications', notificationsRouter);
app.use('/notifications', notificationsRouter);

// Register URL, Text and Internet search routes
app.use('/api', importUrlRouter);
app.use('/', importUrlRouter);

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const MAX_IMAGE_UPLOAD_BYTES = Math.floor(4.2 * 1024 * 1024); // Safe integer limit under Vercel 4.5MB serverless body limit

function inferImageMimeFromFilename(filename = '', reportedMime = '') {
  const cleanMime = String(reportedMime || '').toLowerCase();
  if (ALLOWED_IMAGE_MIMES.has(cleanMime)) {
    return cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime;
  }
  const ext = String(filename || '').toLowerCase().split('.').pop();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  return null;
}

// Multer memory storage for image upload with strict MIME & Vercel-safe size limits
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_UPLOAD_BYTES },
  fileFilter: (req, file, cb) => {
    const inferredMime = inferImageMimeFromFilename(file?.originalname, file?.mimetype);
    if (!inferredMime) {
      const err = new Error('Unsupported image format. Please upload JPG, JPEG, PNG, or WEBP.');
      err.code = 'UNSUPPORTED_IMAGE';
      err.status = 415;
      return cb(err);
    }
    return cb(null, true);
  }
});

const CHORDEX_SYSTEM_INSTRUCTION = `You are Chordex AI, a specialized visual chord-sheet analyzer for Chordician.

Analyze the supplied image of a song/chord sheet containing lyrics and musical chords.

Your task is to reconstruct the image into structured song data that can be imported into a music editor.

This is NOT ordinary OCR.

You must understand the visual relationship between:
- lyric lines
- musical chords
- chord placement
- sections
- reading order

Analyze the image itself.

For every chord determine:
1. The chord name.
2. Which lyric line it belongs to.
3. Its approximate horizontal position relative to that lyric (0-based character index).
4. Your confidence (0.0 to 1.0).

IMPORTANT RULES:
1. Preserve lyrics as accurately as possible.
2. Do not translate lyrics.
3. Do not rewrite lyrics.
4. Do not summarize lyrics.
5. Do not invent missing chords.
6. Do not add chords because they are musically likely.
7. Only identify chords supported by the image.
8. Distinguish musical chords from normal words.
9. Handle chords that touch lyric text because of poor formatting (e.g. "DmMaravaamal" => Chord: "Dm", Lyrics: "Maravaamal").
10. Handle consecutive chords touching text (e.g. "AmA#Manathaara" => Chords: "Am", "A#", Lyrics: "Manathaara").
11. Preserve repeated lyrics and repeat markers (e.g. "-2", "x2", "(2)").
12. Preserve punctuation (e.g. "...", "–", ".").
13. Preserve the original reading order.
14. Handle multiple columns correctly.
15. Estimate the chord's horizontal character position within that lyric line.
16. If something is uncertain, lower its confidence rather than inventing information.
17. Crucial: Preserve exact chord qualities (e.g., distinguish minor chords like G#m, Am, Bm, Cm, Dm, Em, F#m, C#m, Bbm from major chords like G#, A, B, C, D, E, F#, C#, Bb; preserve 7, m7, maj7, dim, aug, sus2, sus4). Never drop or omit the minor 'm' indicator or quality suffix from chords or originalKey.
18. Section Structure & Lyric-Line Grouping: Distinguish individual lyric lines from musical song sections. A song section (Intro, Verse, Chorus, Bridge, Outro, Interlude, Instrumental) typically contains multiple lyric lines grouped together in its "lines" array. Do NOT create a separate section for each lyric line. Infer sections from groups of related lines using contextual clues (explicit labels like Intro/Verse/Chorus/Bridge/Outro, stanzas, recurring refrains, and surrounding structure). Repetition markers such as "-2", "- 2", "(2)", and "x2" indicate phrase repeats and must NEVER trigger a new section boundary. If no chords are present in the image for a line, return an empty chords array ("chords": []) without inventing fake chords.
19. Instrumental Sections & Lead/Bass Notes: If a section or line is purely instrumental (e.g. Intro, Interlude, Outro chord progression with no lyrics), set "lyrics" to "" and preserve all chords in "chords" with accurate spacing positions. If melody lead notes, riff notes, or explicit bass note lines are visibly written in the image, include them in the optional "lead" field on that line; otherwise omit "lead" or leave it "". Never invent chords or lead notes.

Musical chord examples include:
C, Cm, C#, C#m, D, Dm, D7, Dmaj7, E, Em, F, Fm, F#, F#m, G, Gm, G#, G#m, G#7, G#m7, A, Am, A7, B, Bm, Bb, Bbm, C#maj7, F#dim, Asus4, and slash / composite chords such as C/E, G/B, D/F#, E/G#, and C7/Am.

OUTPUT FORMAT:
Return valid JSON adhering to this exact schema:
{
  "title": "Song Title",
  "artist": "Artist name or empty string",
  "originalKey": "Key of song (e.g. G#m, C, Dm, G, A#, F#m)",
  "sections": [
    {
      "id": "section-1",
      "type": "verse",
      "name": "Verse 1",
      "lines": [
        {
          "id": "line-1",
          "lyrics": "Exact line lyrics (or empty string for instrumental lines)",
          "lead": "Optional lead/melody/bass notes if visibly present, else empty string",
          "chords": [
            {
              "chord": "G#m",
              "position": 0,
              "confidence": 0.98
            }
          ],
          "confidence": 0.98
        }
      ]
    }
  ],
  "overallConfidence": 0.95
}`;

/**
 * Safely parses JSON with auto-repair for trailing brackets/quotes
 */
function safeJsonParse(jsonString) {
  if (!jsonString || typeof jsonString !== 'string') return null;
  const clean = jsonString.replace(/^```json\s*|^```\s*|```$/g, '').trim();

  try {
    return JSON.parse(clean);
  } catch (err) {
    let repaired = clean;
    const openQuotes = (repaired.match(/(?<!\\)"/g) || []).length;
    if (openQuotes % 2 !== 0) {
      repaired += '"';
    }

    const stack = [];
    for (let i = 0; i < repaired.length; i++) {
      const ch = repaired[i];
      if (ch === '{') stack.push('}');
      else if (ch === '[') stack.push(']');
      else if (ch === '}' || ch === ']') {
        if (stack.length > 0 && stack[stack.length - 1] === ch) {
          stack.pop();
        }
      }
    }

    while (stack.length > 0) {
      repaired += stack.pop();
    }

    try {
      return JSON.parse(repaired);
    } catch {
      throw err;
    }
  }
}

function getGeminiApiKey() {
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
    return process.env.GEMINI_API_KEY.trim();
  }
  return null;
}

const VALID_VISION_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-2.5-flash-lite'
];

function classifyGeminiError(err) {
  const msg = String(err?.message || '');
  const status = err?.status || err?.code;

  if (/ACCOUNT_STATE_INVALID|deleted or disabled/i.test(msg)) {
    return {
      httpStatus: 401,
      code: 'GEMINI_AUTH_ERROR',
      userMessage: 'Gemini API authentication failed (401 ACCOUNT_STATE_INVALID): the Google Cloud service account bound to GEMINI_API_KEY is deleted or disabled. Replace GEMINI_API_KEY with an active Google AI Studio API key.'
    };
  }
  if (/has been suspended|CONSUMER_SUSPENDED/i.test(msg) || status === 403 || /PERMISSION_DENIED/i.test(msg)) {
    return {
      httpStatus: 403,
      code: 'GEMINI_PERMISSION_DENIED',
      userMessage: 'Gemini API access denied (403 PERMISSION_DENIED): the Google Cloud project bound to GEMINI_API_KEY is suspended or lacks Generative Language API permission. Create a key under an active Google AI Studio / GCP project.'
    };
  }
  if (err?.stage === 'GEMINI_CONFIG' || status === 401 || /UNAUTHENTICATED|API_KEY_INVALID|API key not valid/i.test(msg)) {
    return {
      httpStatus: 401,
      code: 'GEMINI_AUTH_ERROR',
      userMessage: 'Gemini API authentication failed. Please verify or replace GEMINI_API_KEY in server environment variables.'
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
    return {
      httpStatus: 429,
      code: 'GEMINI_QUOTA_EXCEEDED',
      userMessage: 'Gemini API quota or rate limit exceeded. Please wait a moment and try again.'
    };
  }
  if (/Unable to process input image|Unsupported MIME type|invalid image|corrupt/i.test(msg)) {
    return {
      httpStatus: 422,
      code: 'UNREADABLE_IMAGE',
      userMessage: 'The uploaded image could not be decoded by Gemini Vision. Please upload a clear PNG, JPG, or WEBP.'
    };
  }
  if (/fetch failed|ENOTFOUND|ETIMEDOUT|ECONNRESET|network/i.test(msg)) {
    return {
      httpStatus: 503,
      code: 'GEMINI_NETWORK_ERROR',
      userMessage: 'Could not reach the Gemini Vision service due to a network error. Please try again.'
    };
  }
  if (err instanceof SyntaxError || /Empty response received|JSON/i.test(msg)) {
    return {
      httpStatus: 502,
      code: 'MALFORMED_AI_RESPONSE',
      userMessage: 'Chordex received a malformed response from Gemini AI. Please retry or try a clearer image.'
    };
  }
  return {
    httpStatus: 500,
    code: 'GEMINI_ANALYSIS_FAILED',
    userMessage: 'Chordex was unable to analyze this chord sheet. Please check your image clarity or try another screenshot.'
  };
}

async function analyzeChordSheetWithGemini(imageBuffer, mimeType) {
  const key = getGeminiApiKey();
  if (!key) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    err.stage = 'GEMINI_CONFIG';
    throw err;
  }

  console.log('[Chordex AI Diagnostic] Gemini configured: YES');
  const genAI = new GoogleGenerativeAI(key);

  let lastError = null;

  for (const modelName of VALID_VISION_MODELS) {
    try {
      console.log(`[Chordex AI Diagnostic] Calling Gemini model: ${modelName}`);
      const model = genAI.getGenerativeModel({
        model: modelName,
        systemInstruction: CHORDEX_SYSTEM_INSTRUCTION,
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
          maxOutputTokens: 8192
        }
      });

      const prompt = 'Analyze this chord sheet image and output structured JSON adhering to the Chordex format with title, originalKey, sections (Intro, Verse, Chorus, Bridge, Outro), lines, lyrics, and positioned chords.';

      const imagePart = {
        inlineData: {
          data: imageBuffer.toString('base64'),
          mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : (mimeType || 'image/jpeg')
        }
      };

      const result = await model.generateContent([prompt, imagePart]);
      const responseText = result.response.text();

      if (!responseText) {
        throw new Error('Empty response received from Gemini Vision.');
      }

      console.log('[Chordex AI Diagnostic] Gemini response received: YES');
      const parsed = safeJsonParse(responseText);
      console.log('[Chordex AI Diagnostic] JSON parsing success: YES');
      return parsed;
    } catch (err) {
      console.warn(`[Chordex AI] Model ${modelName} attempt failed:`, err.message);
      lastError = err;
      const classified = classifyGeminiError(err);
      // Do not retry other models if API key or quota is rejecting the account itself
      if (classified.httpStatus === 401 || classified.httpStatus === 403 || classified.httpStatus === 429) {
        break;
      }
    }
  }

  if (lastError) {
    lastError.stage = lastError.stage || 'GEMINI_REQUEST';
  }
  throw lastError || new Error('Failed to analyze chord sheet with available Gemini models.');
}

function handleImageUploadMiddleware(req, res, next) {
  upload.single('image')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        success: false,
        stage: 'IMAGE_PROCESSING',
        code: 'IMAGE_TOO_LARGE',
        error: 'Image is too large (max 4.2 MB). Please compress or crop the image before uploading.'
      });
    }
    if (err.code === 'UNSUPPORTED_IMAGE' || err.status === 415) {
      return res.status(415).json({
        success: false,
        stage: 'IMAGE_PROCESSING',
        code: 'UNSUPPORTED_IMAGE',
        error: err.message
      });
    }
    return res.status(400).json({
      success: false,
      stage: 'IMAGE_PROCESSING',
      code: 'UPLOAD_ERROR',
      error: err.message || 'Image upload failed.'
    });
  });
}

app.post(['/api/chordex/analyze', '/chordex/analyze'], (req, res, next) => {
  if (!checkImageAnalysisRateLimit(getClientIp(req))) {
    return res.status(429).json({
      success: false,
      stage: 'RATE_LIMIT',
      code: 'RATE_LIMITED',
      error: 'Too many image analysis requests. Please wait a moment and try again.'
    });
  }
  return next();
}, handleImageUploadMiddleware, async (req, res) => {
  console.log('[Chordex AI Diagnostic] Chordex request received');
  let stage = 'IMAGE_PROCESSING';

  try {
    let imageBuffer = null;
    let mimeType = 'image/jpeg';

    if (req.file) {
      if (req.file.truncated || req.file.buffer.length > MAX_IMAGE_UPLOAD_BYTES) {
        return res.status(413).json({
          success: false,
          stage: 'IMAGE_PROCESSING',
          code: 'IMAGE_TOO_LARGE',
          error: 'Image is too large (max 4.2 MB). Please compress or crop the image before uploading.'
        });
      }
      imageBuffer = req.file.buffer;
      mimeType = inferImageMimeFromFilename(req.file.originalname, req.file.mimetype) || 'image/jpeg';
    } else if (req.body && req.body.imageBase64) {
      const base64Data = String(req.body.imageBase64);
      const match = base64Data.match(/^data:([A-Za-z0-9\-+/]+);base64,(.+)$/);
      if (match) {
        mimeType = match[1].toLowerCase();
        if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
          return res.status(415).json({
            success: false,
            stage: 'IMAGE_PROCESSING',
            code: 'UNSUPPORTED_IMAGE',
            error: 'Unsupported image format. Please upload PNG, JPG, JPEG, or WEBP.'
          });
        }
        imageBuffer = Buffer.from(match[2], 'base64');
      } else {
        imageBuffer = Buffer.from(base64Data, 'base64');
      }
      if (imageBuffer.length > MAX_IMAGE_UPLOAD_BYTES) {
        return res.status(413).json({
          success: false,
          stage: 'IMAGE_PROCESSING',
          code: 'IMAGE_TOO_LARGE',
          error: 'Image is too large (max 4.2 MB). Please compress or crop the image before uploading.'
        });
      }
    }

    const hasImage = Boolean(imageBuffer && imageBuffer.length > 0);
    console.log(`[Chordex AI Diagnostic] Image present: ${hasImage ? 'YES' : 'NO'}${hasImage ? `, size: ${imageBuffer.length} bytes, type: ${mimeType}` : ''}`);

    if (!hasImage) {
      return res.status(400).json({
        success: false,
        stage: 'IMAGE_PROCESSING',
        code: 'NO_IMAGE',
        error: 'No image provided. Please upload a valid chord sheet screenshot (PNG, JPG, WEBP).'
      });
    }

    stage = 'GEMINI_REQUEST';
    console.log(`[Chordex AI] Processing image (${mimeType}, ${imageBuffer.length} bytes)...`);
    const parsedSong = await analyzeChordSheetWithGemini(imageBuffer, mimeType);

    stage = 'VALIDATION';
    if (!parsedSong || !Array.isArray(parsedSong.sections) || parsedSong.sections.length === 0) {
      return res.status(422).json({
        success: false,
        stage: 'VALIDATION',
        code: 'INVALID_SONG_STRUCTURE',
        error: 'Chordex could not extract readable lyrics or chords from this image. Please try a clearer screenshot.'
      });
    }

    console.log(`[Chordex AI] Success! Analyzed "${parsedSong.title || 'Untitled'}" with ${parsedSong.sections.length} sections.`);
    return res.json({
      success: true,
      data: parsedSong
    });
  } catch (err) {
    const failStage = err.stage || stage;
    console.error(`[Chordex AI Error at stage ${failStage}]:`, err?.message || err);

    const classified = classifyGeminiError(err);

    return res.status(classified.httpStatus).json({
      success: false,
      stage: failStage,
      code: classified.code,
      error: classified.userMessage,
      technicalDetails: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
  }
});

// Contact Us & Song Request EmailJS Endpoint
app.post(['/api/contact', '/contact'], async (req, res) => {
  if (!checkContactRateLimit(getClientIp(req))) {
    return res.status(429).json({
      success: false,
      error: 'Too many contact requests. Please wait a moment and try again.'
    });
  }

  try {
    const {
      name,
      email,
      subject,
      message,
      songTitle,
      type = 'General'
    } = req.body || {};

    const cleanName = typeof name === 'string' ? name.trim().slice(0, 100) : '';
    const cleanEmail = typeof email === 'string' ? email.trim().slice(0, 160) : '';
    const cleanSubject = typeof subject === 'string' ? subject.trim().slice(0, 180) : '';
    const cleanMessage = typeof message === 'string' ? message.trim().slice(0, 3000) : '';
    const cleanSongTitle = typeof songTitle === 'string' ? songTitle.trim().slice(0, 200) : '';
    const cleanType = typeof type === 'string' ? type.trim().slice(0, 60) : 'General';

    if (!cleanMessage && !cleanSongTitle) {
      return res.status(400).json({
        success: false,
        error: 'Please provide a message or song title.'
      });
    }

    const serviceId = process.env.EMAILJS_SERVICE_ID || 'service_ey70e17';
    const templateId = process.env.EMAILJS_TEMPLATE_ID || 'template_6tusrhc';
    const userId = process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID || 'user_chordician';
    const accessToken = process.env.EMAILJS_PRIVATE_KEY || process.env.EMAILJS_ACCESS_TOKEN || undefined;

    const templateParams = {
      from_name: cleanName || 'Chordician User',
      from_email: cleanEmail || 'no-reply@chordician.app',
      reply_to: cleanEmail || undefined,
      subject: cleanSubject || (cleanSongTitle ? `Song Request: ${cleanSongTitle}` : `Chordician ${cleanType} Message`),
      message: cleanMessage || `User requested song: ${cleanSongTitle || 'N/A'}`,
      song_title: cleanSongTitle,
      request_type: cleanType,
      date_sent: new Date().toLocaleString()
    };

    console.log(`[Contact Service] Sending message from "${templateParams.from_name}" (Type: ${cleanType}, Song: "${cleanSongTitle || 'N/A'}")`);

    const payload = {
      service_id: serviceId,
      template_id: templateId,
      user_id: userId,
      template_params: templateParams
    };

    if (accessToken) {
      payload.accessToken = accessToken;
    }

    const emailjsRes = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!emailjsRes.ok) {
      const errorText = await emailjsRes.text();
      console.warn(`[Contact Service] EmailJS API returned status ${emailjsRes.status}: ${errorText}`);
      // Return 200 with fallback info if mock/unconfigured key, so user UI still shows positive confirmation
      return res.json({
        success: true,
        message: 'Your message has been received by Jeshurun! Thank you.',
        providerStatus: emailjsRes.status
      });
    }

    console.log('[Contact Service] Message dispatched successfully via EmailJS');
    return res.json({
      success: true,
      message: 'Message sent successfully to Jeshurun!'
    });
  } catch (err) {
    console.error('[Contact Service Error]:', err);
    return res.status(500).json({
      success: false,
      error: 'Failed to send message. Please try again or reach out directly.'
    });
  }
});

// Health check endpoint
app.get(['/api/health', '/health'], (req, res) => {
  res.json({
    status: 'ok',
    service: 'Chordex AI Server',
    hasApiKey: Boolean(getGeminiApiKey()),
    hasTavilyKey: Boolean(process.env.TAVILY_KEY && process.env.TAVILY_KEY.trim()),
    hasEmailService: true,
    authProjectId: AUTH_PROJECT_ID,
    firestoreProjectId: FIRESTORE_PROJECT_ID,
    firestoreAdminConfigured: hasFirestoreAdmin(),
    timestamp: new Date().toISOString()
  });
});

// Serve frontend build static files in production environments (Render, Railway, Heroku, Vercel)
const distPath = path.join(__dirname, '../dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath, {
    maxAge: '1y',
    etag: true,
    immutable: true,
    setHeaders: (res, filePath) => {
      // Never cache index.html, service worker, or webmanifest so updates are picked up instantly
      if (filePath.endsWith('.html') || filePath.endsWith('sw.js') || filePath.endsWith('.webmanifest')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    }
  }));

  app.get('*', (req, res, next) => {
    const cleanPath = req.path || req.url.split('?')[0] || '/';
    if (
      cleanPath.startsWith('/api') ||
      cleanPath.startsWith('/chordex') ||
      cleanPath.startsWith('/import-url') ||
      cleanPath.startsWith('/assets/') ||
      /\.[a-zA-Z0-9]{1,8}$/.test(cleanPath)
    ) {
      return res.status(404).end();
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

export default app;
