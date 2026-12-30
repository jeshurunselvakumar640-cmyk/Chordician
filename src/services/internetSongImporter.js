/**
 * Frontend client service for "Import from Internet" powered by Tavily Search.
 * Uses backend endpoints only (never exposes TAVILY_KEY to the browser).
 */

import { apiFetch } from '../utils/apiClient.js';

export async function searchInternetSongs(query) {
  if (!query || typeof query !== 'string' || !query.trim()) {
    return {
      success: false,
      error: 'Please enter a song title to search.',
      code: 'EMPTY_QUERY',
      results: []
    };
  }

  try {
    const response = await apiFetch('/api/import-internet/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ query: query.trim() })
    });

    const data = await response.json();
    if (!response.ok && !data?.error) {
      return {
        success: false,
        error: `Search failed (HTTP ${response.status}).`,
        results: []
      };
    }
    return data;
  } catch (err) {
    console.error('[Internet Song Importer Error]:', err);
    return {
      success: false,
      error: err.message || 'Unable to connect to the search server. Please check your connection.',
      code: 'NETWORK_ERROR',
      results: []
    };
  }
}

export async function extractInternetSong(url, title = '') {
  if (!url || typeof url !== 'string' || !url.trim()) {
    return {
      success: false,
      error: 'Invalid webpage URL selected.'
    };
  }

  try {
    const response = await apiFetch('/api/import-internet/extract', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ url: url.trim(), title })
    });

    const data = await response.json();
    if (!response.ok && !data?.error) {
      return {
        success: false,
        error: `Failed to extract song from webpage (HTTP ${response.status}).`
      };
    }
    return data;
  } catch (err) {
    console.error('[Internet Song Extract Error]:', err);
    return {
      success: false,
      error: err.message || 'Network error while fetching webpage content.',
      code: 'NETWORK_ERROR'
    };
  }
}

// Backward-compatible alias
export const searchAndImportFromInternet = searchInternetSongs;
