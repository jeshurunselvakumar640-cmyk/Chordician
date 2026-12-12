import { Router } from 'express';
import { validateUrl } from '../services/urlValidator.js';
import { safeFetchHtml } from '../services/urlFetcher.js';
import { parseHtmlToSong } from '../parsers/genericParser.js';
import { analyzeSongTextWithChordexAI } from '../services/chordexTextAnalyzer.js';
import { normalizeSongData } from '../services/songNormalizer.js';
import { searchInternetSongsWithTavily } from '../services/tavilySearchService.js';
import { sanitizeInternetSongContent, isValidChordSheetContent } from '../services/internetSanitizer.js';

const router = Router();

// Rate limiter helper (in-memory sliding counter per IP with automatic eviction)
const requestCounts = new Map();
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const MAX_REQUESTS_PER_WINDOW = 45;

// URL import response cache (LRU memory cache with 15-minute TTL)
const urlResponseCache = new Map();
const URL_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_URL_CACHE_SIZE = 500;

function pruneExpiredRateLimits() {
  const now = Date.now();
  for (const [ip, record] of requestCounts.entries()) {
    if (now > record.resetTime) {
      requestCounts.delete(ip);
    }
  }
}

// Prune rate limit map every 2 minutes
setInterval(pruneExpiredRateLimits, 2 * 60 * 1000).unref();

function checkRateLimit(ip) {
  const now = Date.now();
  const record = requestCounts.get(ip) || { count: 0, resetTime: now + RATE_LIMIT_WINDOW_MS };

  if (now > record.resetTime) {
    record.count = 1;
    record.resetTime = now + RATE_LIMIT_WINDOW_MS;
  } else {
    record.count++;
  }

  requestCounts.set(ip, record);
  return record.count <= MAX_REQUESTS_PER_WINDOW;
}

/**
 * Endpoint for URL extraction + Chordex AI reconstruction
 */
router.post(['/import-url', '/api/import-url'], async (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || 'unknown';

  if (!checkRateLimit(clientIp)) {
    return res.status(429).json({
      success: false,
      error: 'Too many import requests. Please wait a moment and try again.',
      code: 'RATE_LIMITED'
    });
  }

  const { url } = req.body || {};

  if (!url || typeof url !== 'string' || !url.trim()) {
    return res.status(400).json({
      success: false,
      error: 'Please enter a valid webpage URL.',
      code: 'INVALID_URL'
    });
  }

  const trimmedUrl = url.trim();
  console.log(`[Import URL] Request received for: ${trimmedUrl}`);

  // Check fast response cache
  if (urlResponseCache.has(trimmedUrl)) {
    const cached = urlResponseCache.get(trimmedUrl);
    if (Date.now() - cached.timestamp < URL_CACHE_TTL_MS) {
      console.log(`[Import URL] Cache hit for: ${trimmedUrl} (0ms response)`);
      return res.json({
        success: true,
        sourceUrl: cached.sourceUrl,
        song: cached.song,
        warnings: cached.warnings || [],
        cached: true
      });
    }
  }

  try {
    // 1. Validate URL & SSRF
    console.log('[Import URL] Validating URL & SSRF security...');
    const validation = await validateUrl(trimmedUrl);
    if (!validation.valid) {
      console.warn(`[Import URL] URL validation rejected: ${validation.error}`);
      return res.status(400).json({
        success: false,
        error: validation.error,
        code: validation.code || 'INVALID_URL'
      });
    }

    // 2. Safely Fetch Webpage HTML
    console.log('[Import URL] Fetching webpage HTML...');
    const fetchResult = await safeFetchHtml(validation.url);
    console.log(`[Import URL] HTML received (${fetchResult.html.length} bytes).`);

    // 3. Parse HTML and structure song with Chordex AI
    console.log('[Import URL] Extracting song structure and chords with Chordex AI...');
    const { song, warnings } = await parseHtmlToSong(fetchResult.html, fetchResult.finalUrl);

    console.log(`[Import URL] Import successful: "${song.title}" by "${song.artist || 'Unknown'}" (${song.sections.length} sections).`);

    // Store in cache
    if (urlResponseCache.size >= MAX_URL_CACHE_SIZE) {
      const firstKey = urlResponseCache.keys().next().value;
      urlResponseCache.delete(firstKey);
    }
    urlResponseCache.set(trimmedUrl, {
      sourceUrl: fetchResult.finalUrl,
      song,
      warnings: warnings || [],
      timestamp: Date.now()
    });

    return res.json({
      success: true,
      sourceUrl: fetchResult.finalUrl,
      song,
      warnings: warnings || []
    });
  } catch (err) {
    console.error('[Import URL Error]:', err.message || err);

    const errorMessage = err.message || 'Something went wrong while importing this URL. Please try again.';
    const errorCode = err.code || 'PARSER_FAILED';

    const statusCode = ['INVALID_URL', 'BLOCKED_URL'].includes(errorCode)
      ? 400
      : errorCode === 'AUTH_REQUIRED'
      ? 401
      : errorCode === 'ACCESS_DENIED'
      ? 403
      : errorCode === 'NOT_FOUND'
      ? 404
      : ['NO_CHORDS_FOUND', 'NON_HTML', 'NO_SONG_CONTENT', 'CONTENT_TOO_LARGE'].includes(errorCode)
      ? 422
      : errorCode === 'FETCH_TIMEOUT'
      ? 504
      : 500;

    return res.status(statusCode).json({
      success: false,
      error: errorMessage,
      code: errorCode
    });
  }
});

/**
 * Endpoint for direct raw text / smart paste chord restructuring
 */
router.post(['/chordex/analyze-text', '/api/chordex/analyze-text'], async (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || 'unknown';

  if (!checkRateLimit(clientIp)) {
    return res.status(429).json({
      success: false,
      error: 'Too many import requests. Please wait a moment and try again.',
      code: 'RATE_LIMITED'
    });
  }

  const { text, title, artist, originalKey } = req.body || {};

  if (!text || typeof text !== 'string' || !text.trim()) {
    return res.status(400).json({
      success: false,
      error: 'Please paste chord sheet text to analyze.',
      code: 'EMPTY_TEXT'
    });
  }

  try {
    console.log(`[Chordex AI Text] Restructuring raw text input (${text.length} chars)...`);
    let song = null;
    let warnings = [];

    if (process.env.GEMINI_API_KEY) {
      try {
        song = await analyzeSongTextWithChordexAI(text, {
          title,
          artist,
          originalKey,
          sourceUrl: 'Smart Paste / Clipboard'
        });
      } catch (aiErr) {
        console.warn('[Chordex AI Text] AI reconstruction fallback to rule normalizer:', aiErr.message);
        warnings.push('Used rule-based chord reconstruction.');
      }
    }

    if (!song) {
      song = normalizeSongData({ title, artist, originalKey, rawText: text }, 'Smart Paste / Clipboard');
    }

    console.log(`[Chordex AI Text] Successfully reconstructed "${song.title}" (${song.sections.length} sections)!`);

    return res.json({
      success: true,
      song,
      warnings
    });
  } catch (err) {
    console.error('[Chordex AI Text Error]:', err.message || err);
    return res.status(500).json({
      success: false,
      error: err.message || 'Failed to restructure song text with Chordex AI.',
      code: 'PARSER_FAILED'
    });
  }
});

/**
 * Endpoint for "Import from Internet" powered by Tavily Search API.
 * Returns ranked webpage search results containing chord charts.
 */
router.post(['/import-internet/search', '/api/import-internet/search'], async (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || 'unknown';

  if (!checkRateLimit(clientIp)) {
    return res.status(429).json({
      success: false,
      error: 'Too many search requests. Please wait a moment and try again.',
      code: 'RATE_LIMITED'
    });
  }

  const { query } = req.body || {};
  if (!query || typeof query !== 'string' || !query.trim()) {
    return res.status(400).json({
      success: false,
      error: 'Please enter a song title to search.',
      code: 'EMPTY_QUERY'
    });
  }

  const cleanQuery = query.trim().slice(0, 160);
  const searchCacheKey = `tavily:${cleanQuery.toLowerCase()}`;

  if (urlResponseCache.has(searchCacheKey)) {
    const cached = urlResponseCache.get(searchCacheKey);
    if (Date.now() - cached.timestamp < URL_CACHE_TTL_MS) {
      console.log(`[Import Internet Search] Cache hit for "${cleanQuery}"`);
      return res.json(cached.result);
    }
  }

  try {
    const result = await searchInternetSongsWithTavily(cleanQuery);

    if (result && result.success) {
      if (urlResponseCache.size >= MAX_URL_CACHE_SIZE) {
        const firstKey = urlResponseCache.keys().next().value;
        urlResponseCache.delete(firstKey);
      }
      urlResponseCache.set(searchCacheKey, {
        result,
        timestamp: Date.now()
      });
    }

    const status =
      result?.code === 'TAVILY_NOT_CONFIGURED' ? 503
      : result?.code === 'TAVILY_AUTH_ERROR' ? 401
      : result?.code === 'TAVILY_RATE_LIMIT' ? 429
      : 200;

    return res.status(status).json(result);
  } catch (err) {
    console.error('[Import Internet Search Error]:', err.message || err);
    const httpStatus = err.status || (err.code === 'SEARCH_TIMEOUT' ? 504 : 500);
    return res.status(httpStatus).json({
      success: false,
      error: err.message || 'Failed to search internet chord sources.',
      code: err.code || 'SEARCH_FAILED'
    });
  }
});

/**
 * Endpoint to safely fetch & extract chord chart content from a user-selected search result URL.
 */
router.post(['/import-internet/extract', '/api/import-internet/extract'], async (req, res) => {
  const clientIp = req.ip || req.connection?.remoteAddress || 'unknown';

  if (!checkRateLimit(clientIp)) {
    return res.status(429).json({
      success: false,
      error: 'Too many import requests. Please wait a moment and try again.',
      code: 'RATE_LIMITED'
    });
  }

  const { url, title: hintTitle } = req.body || {};
  if (!url || typeof url !== 'string' || !url.trim()) {
    return res.status(400).json({
      success: false,
      error: 'Missing webpage URL to extract.',
      code: 'INVALID_URL'
    });
  }

  const targetUrl = url.trim();
  const extractCacheKey = `extract:${targetUrl}`;
  if (urlResponseCache.has(extractCacheKey)) {
    const cached = urlResponseCache.get(extractCacheKey);
    if (Date.now() - cached.timestamp < URL_CACHE_TTL_MS) {
      console.log(`[Import Internet Extract] Cache hit for "${targetUrl}"`);
      return res.json(cached.result);
    }
  }

  try {
    const validation = await validateUrl(targetUrl);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        error: validation.error,
        code: validation.code || 'INVALID_URL'
      });
    }

    const fetchResult = await safeFetchHtml(validation.url);
    const finalDomain = new URL(fetchResult.finalUrl).hostname.toLowerCase().replace(/^www\./, '');

    const sanitizedText = sanitizeInternetSongContent(fetchResult.html, finalDomain);
    const { song, warnings } = await parseHtmlToSong(fetchResult.html, fetchResult.finalUrl);

    const chordLineCount = (song?.sections || []).reduce(
      (acc, sec) => acc + (sec.rows || []).filter((r) => r.type === 'chords' && String(r.content || '').trim().length > 0).length,
      0
    );

    const hasValidChords = chordLineCount > 0 || isValidChordSheetContent(sanitizedText);
    if (!hasValidChords) {
      return res.status(422).json({
        success: false,
        code: 'NO_CHORDS_FOUND',
        error: 'No reliable chord chart was found on this page. Please pick another search result or paste chords manually in Smart Paste.'
      });
    }

    // Build fallback plain text from parsed song sections if sanitizer trimmed too aggressively
    let previewRawContent = sanitizedText;
    if (!previewRawContent || previewRawContent.trim().length < 20) {
      previewRawContent = (song?.sections || [])
        .map((sec) => {
          const lines = (sec.rows || []).map((r) => r.content || '').filter(Boolean);
          return `[${sec.name || 'Section'}]\n${lines.join('\n')}`;
        })
        .join('\n\n');
    }

    const payload = {
      success: true,
      sourceUrl: fetchResult.finalUrl,
      sourceName: finalDomain,
      title: song?.title && song.title !== 'Untitled Song' ? song.title : (hintTitle || 'Imported Song'),
      artist: song?.artist || '',
      key: song?.originalKey || 'C',
      rawContent: previewRawContent,
      song,
      warnings: warnings || []
    };

    if (urlResponseCache.size >= MAX_URL_CACHE_SIZE) {
      const firstKey = urlResponseCache.keys().next().value;
      urlResponseCache.delete(firstKey);
    }
    urlResponseCache.set(extractCacheKey, {
      result: payload,
      timestamp: Date.now()
    });

    return res.json(payload);
  } catch (err) {
    console.error('[Import Internet Extract Error]:', err.message || err);
    const errorCode = err.code || 'EXTRACT_FAILED';
    const statusCode = ['INVALID_URL', 'BLOCKED_URL'].includes(errorCode)
      ? 400
      : errorCode === 'AUTH_REQUIRED'
      ? 401
      : errorCode === 'ACCESS_DENIED'
      ? 403
      : errorCode === 'NOT_FOUND'
      ? 404
      : ['NO_CHORDS_FOUND', 'NON_HTML', 'NO_SONG_CONTENT', 'CONTENT_TOO_LARGE'].includes(errorCode)
      ? 422
      : errorCode === 'FETCH_TIMEOUT'
      ? 504
      : 500;
    return res.status(statusCode).json({
      success: false,
      error: err.message || 'Unable to extract chord chart from this webpage.',
      code: errorCode
    });
  }
});

export default router;

