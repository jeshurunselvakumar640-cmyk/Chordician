/**
 * Tavily-powered Internet Song & Chord Search Service for Chordician.
 * Uses server-side TAVILY_KEY exclusively to discover real chord chart webpages
 * and ranks results to prioritize genuine chord sheets over video/streaming links.
 */

const TAVILY_SEARCH_URL = 'https://api.tavily.com/search';
const TAVILY_TIMEOUT_MS = 12000;

const EXCLUDED_NON_CHORD_HOSTS = [
  'youtube.com',
  'youtu.be',
  'm.youtube.com',
  'open.spotify.com',
  'spotify.com',
  'music.apple.com',
  'jiosaavn.com',
  'gaana.com',
  'wynk.in',
  'hungama.com',
  'soundcloud.com',
  'shazam.com',
  'genius.com', // mostly lyrics only unless chord annotations exist
  'instagram.com',
  'facebook.com',
  'fb.com',
  'tiktok.com',
  'pinterest.com',
  'en.wikipedia.org'
];

const PREFERRED_CHORD_DOMAINS = [
  'chordsver.com',
  'thegodsmusic.com',
  'tamilchristiansongs.in',
  'churchspot.com',
  'songsofpraise.in',
  'yeshukegeet.com',
  'glorygeet.com',
  'ultimate-guitar.com',
  'tabs.ultimate-guitar.com',
  'worshiptogether.com',
  'praisecharts.com',
  'e-chords.com',
  'cifraclub.com',
  'chordie.com',
  'christianchords.com',
  'worshiplines.com',
  'christsquare.com'
];

function getTavilyApiKey() {
  if (process.env.TAVILY_KEY && process.env.TAVILY_KEY.trim()) {
    return process.env.TAVILY_KEY.trim();
  }
  return null;
}

function getHostname(rawUrl) {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function isExcludedDomain(host) {
  if (!host) return true;
  return EXCLUDED_NON_CHORD_HOSTS.some(
    (blocked) => host === blocked || host.endsWith(`.${blocked}`)
  );
}

function scoreChordRelevance(item, cleanQuery) {
  const url = String(item?.url || '');
  const title = String(item?.title || '');
  const snippet = String(item?.content || item?.snippet || '');
  const host = getHostname(url);

  if (isExcludedDomain(host)) {
    return { score: -100, hasChordSignals: false, reason: 'Streaming or social link' };
  }

  let score = typeof item?.score === 'number' ? item.score * 40 : 10;
  let hasChordSignals = false;
  const reasons = [];

  const titleLower = title.toLowerCase();
  const urlLower = url.toLowerCase();
  const snippetLower = snippet.toLowerCase();
  const combinedLower = `${titleLower} ${urlLower} ${snippetLower}`;

  if (PREFERRED_CHORD_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
    score += 35;
    hasChordSignals = true;
    reasons.push('Known chord source');
  }

  if (/\b(chords?|guitar chords?|piano chords?|ukulele chords?)\b/i.test(titleLower)) {
    score += 30;
    hasChordSignals = true;
    reasons.push('Chords in title');
  } else if (/\bchords?\b/i.test(urlLower)) {
    score += 22;
    hasChordSignals = true;
    reasons.push('Chords in URL');
  }

  if (/\b(chord|key|scale|transpose|capo|verse|chorus|bridge)\b/i.test(snippetLower)) {
    score += 15;
    hasChordSignals = true;
    reasons.push('Musical structure in snippet');
  }

  // Detect chord tokens inside snippet (e.g. "Dm", "G#m", "F#m", "Asus4", "C/E")
  const chordMatches = snippet.match(/\b([A-G][#b]?(?:m|maj7|m7|min7|dim|aug|sus[24]?|add9|7|6|9)?(?:\/[A-G][#b]?)?)\b/g) || [];
  const complexChords = chordMatches.filter((c) => c.length >= 2 && !/^(Am|As|At|Be|By|Do|Go|In|Is|Me|My|No|Of|On|Or|So|To)$/i.test(c));
  if (complexChords.length >= 2 || chordMatches.length >= 4) {
    score += 22;
    hasChordSignals = true;
    reasons.push('Chord symbols detected');
  }

  // Boost when query words match title
  const queryWords = cleanQuery.toLowerCase().split(/\s+/).filter((w) => w.length >= 2);
  const matchedWords = queryWords.filter((w) => combinedLower.includes(w));
  if (queryWords.length > 0) {
    score += Math.round((matchedWords.length / queryWords.length) * 20);
  }

  // Penalize lyric-only pages that explicitly say "lyrics" without any "chord" word
  if (/\blyrics\b/i.test(titleLower) && !/\bchords?\b/i.test(combinedLower)) {
    score -= 25;
  }

  // Penalize PDF / binary links we cannot parse cleanly as HTML
  if (/\.(pdf|mp3|mp4|zip)(\?|$)/i.test(urlLower)) {
    score -= 50;
  }

  return {
    score,
    hasChordSignals,
    reason: reasons[0] || (hasChordSignals ? 'Chord candidate' : 'Web result')
  };
}

async function runTavilyApiSearch(apiKey, queryText, maxResults = 8) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TAVILY_TIMEOUT_MS);

  try {
    const response = await fetch(TAVILY_SEARCH_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        api_key: apiKey,
        query: queryText,
        search_depth: 'basic',
        max_results: maxResults,
        include_answer: false,
        include_raw_content: false
      }),
      signal: controller.signal
    });

    if (response.status === 401 || response.status === 403) {
      const err = new Error('Tavily API authentication failed. Please verify TAVILY_KEY in server configuration.');
      err.code = 'TAVILY_AUTH_ERROR';
      err.status = response.status;
      throw err;
    }

    if (response.status === 429) {
      const err = new Error('Tavily search rate limit reached. Please wait a moment and try again.');
      err.code = 'TAVILY_RATE_LIMIT';
      err.status = 429;
      throw err;
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const err = new Error(`Tavily search failed (HTTP ${response.status})${text ? `: ${text.slice(0, 120)}` : ''}`);
      err.code = 'TAVILY_API_ERROR';
      err.status = response.status;
      throw err;
    }

    const data = await response.json();
    return Array.isArray(data?.results) ? data.results : [];
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeoutErr = new Error('Internet search timed out. Please try again.');
      timeoutErr.code = 'SEARCH_TIMEOUT';
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Generates appropriate chord-targeted queries from a user song name
 * and returns deduplicated, ranked webpage candidates via Tavily Search.
 */
export async function searchInternetSongsWithTavily(query) {
  if (!query || typeof query !== 'string' || !query.trim()) {
    return {
      success: false,
      error: 'Please enter a song title to search.',
      code: 'EMPTY_QUERY',
      results: []
    };
  }

  const apiKey = getTavilyApiKey();
  if (!apiKey) {
    return {
      success: false,
      error: 'Internet search is not configured on the server (missing TAVILY_KEY).',
      code: 'TAVILY_NOT_CONFIGURED',
      results: []
    };
  }

  const cleanQuery = query.trim();
  const hasChordsKeyword = /\bchords?\b/i.test(cleanQuery);

  const primaryQuery = hasChordsKeyword ? cleanQuery : `${cleanQuery} chords lyrics`;
  const secondaryQuery = hasChordsKeyword ? cleanQuery : `${cleanQuery} guitar chords`;

  console.log(`[Tavily Search] Searching for: "${primaryQuery}"`);
  let rawResults = await runTavilyApiSearch(apiKey, primaryQuery, 8);

  const candidateMap = new Map();
  const ingestResults = (items) => {
    for (const item of items) {
      if (!item?.url) continue;
      const canonicalUrl = item.url.trim();
      if (candidateMap.has(canonicalUrl)) continue;
      const evaluation = scoreChordRelevance(item, cleanQuery);
      if (evaluation.score < 0) continue; // drop streaming / social / binary PDFs

      const domain = getHostname(canonicalUrl);
      candidateMap.set(canonicalUrl, {
        id: canonicalUrl,
        title: (item.title || cleanQuery).trim(),
        url: canonicalUrl,
        domain,
        snippet: (item.content || '').trim().slice(0, 260),
        hasChordSignals: evaluation.hasChordSignals,
        chordSignalReason: evaluation.reason,
        score: Math.round(evaluation.score)
      });
    }
  };

  ingestResults(rawResults);

  // If fewer than 3 strong chord candidates were found, run a follow-up guitar/worship chords query
  const strongCount = Array.from(candidateMap.values()).filter((r) => r.hasChordSignals).length;
  if (strongCount < 3 && secondaryQuery !== primaryQuery) {
    try {
      console.log(`[Tavily Search] Expanding query with: "${secondaryQuery}"`);
      const extraResults = await runTavilyApiSearch(apiKey, secondaryQuery, 6);
      ingestResults(extraResults);
    } catch (extraErr) {
      console.warn('[Tavily Search] Secondary query failed:', extraErr.message);
    }
  }

  const rankedResults = Array.from(candidateMap.values())
    .sort((a, b) => {
      if (a.hasChordSignals !== b.hasChordSignals) {
        return a.hasChordSignals ? -1 : 1;
      }
      return b.score - a.score;
    })
    .slice(0, 8);

  if (rankedResults.length === 0) {
    return {
      success: false,
      query: cleanQuery,
      results: [],
      code: 'SONG_NOT_FOUND',
      error: `No chord chart pages found for "${cleanQuery}". Try another title spelling or use Smart Paste.`
    };
  }

  return {
    success: true,
    query: cleanQuery,
    results: rankedResults
  };
}
