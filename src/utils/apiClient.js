/**
 * Network Resilient API Client with Tauri 2 Desktop Origin Resolution & Auto-Retry Support
 */

export function isDesktopTauriRuntime() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.__TAURI__ ||
    window.__TAURI_INTERNALS__ ||
    window.location?.protocol === 'tauri:' ||
    window.location?.hostname === 'tauri.localhost' ||
    window.location?.protocol === 'file:'
  );
}

/**
 * Resolves the API base URL.
 * - On standard web (Vite dev / Vercel production), returns '' so `/api/...` resolves against same-origin.
 * - Inside Tauri 2 Windows desktop (`tauri://localhost` or `https://tauri.localhost`), routes API requests
 *   to `VITE_API_BASE_URL`, `localStorage.chordician_api_base_url`, or the deployed production backend.
 */
export function getApiBaseUrl() {
  try {
    const envBase = typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL;
    if (envBase && typeof envBase === 'string' && envBase.trim()) {
      return envBase.trim().replace(/\/+$/, '');
    }
  } catch {}

  try {
    if (typeof localStorage !== 'undefined') {
      const override = localStorage.getItem('chordician_api_base_url');
      if (override && typeof override === 'string' && override.trim()) {
        return override.trim().replace(/\/+$/, '');
      }
    }
  } catch {}

  if (isDesktopTauriRuntime()) {
    // During `npm run tauri:dev`, Tauri loads Vite dev server (`localhost:5173`), which proxies `/api` to Express `:3001`.
    try {
      const host = typeof window !== 'undefined' ? window.location?.hostname : '';
      const port = typeof window !== 'undefined' ? window.location?.port : '';
      if ((host === 'localhost' || host === '127.0.0.1') && port === '5173') {
        return '';
      }
    } catch {}
    return 'https://chordician.vercel.app';
  }

  return '';
}

export function resolveApiUrl(url) {
  if (!url || typeof url !== 'string') return url;
  if (/^https?:\/\//i.test(url)) return url;
  const base = getApiBaseUrl();
  if (!base) return url;
  const normalizedPath = url.startsWith('/') ? url : `/${url}`;
  return `${base}${normalizedPath}`;
}

export function apiFetch(url, options = {}) {
  return fetch(resolveApiUrl(url), options);
}

export async function fetchWithRetry(url, options = {}, retries = 2, delayMs = 1000) {
  let lastError = null;
  const targetUrl = resolveApiUrl(url);

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), options.timeout || 60000);

      const response = await fetch(targetUrl, {
        ...options,
        signal: controller.signal
      });

      clearTimeout(timeoutId);
      return response;
    } catch (err) {
      lastError = err;
      const isAbort = err.name === 'AbortError';
      const isNetworkError = err.message?.includes('Failed to fetch') ||
                             err.message?.includes('NetworkError') ||
                             err.message?.includes('Load failed') ||
                             err.message?.includes('ECONNRESET');

      if (attempt < retries && (isNetworkError || isAbort)) {
        console.warn(`[Network] Connection retry ${attempt + 1}/${retries} for "${targetUrl}" after ${delayMs}ms...`);
        await new Promise(resolve => setTimeout(resolve, delayMs));
        delayMs *= 1.5; // Exponential backoff
        continue;
      }
      break;
    }
  }

  throw lastError;
}
