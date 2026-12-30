/**
 * Desktop & Web Native Bridge Utilities
 * Provides clean file import/export and notification abstractions that work seamlessly
 * in standard browsers (PWA) and inside Tauri 2 Windows desktop WebView2.
 */

import { isDesktopTauriRuntime } from '../utils/apiClient.js';

/**
 * Exports JSON data cleanly as a file download (triggers browser download or WebView2 Save dialog).
 */
export function exportJsonFile(data, filename = 'chordician-export.json') {
  const safeName = String(filename || 'chordician-export.json').replace(/[<>:"/\\|?*]+/g, '_');
  const jsonText = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);

  try {
    const anchor = document.createElement('a');
    anchor.href = blobUrl;
    anchor.download = safeName.endsWith('.json') ? safeName : `${safeName}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return { success: true };
  } finally {
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
  }
}

/**
 * Reads and parses a user-selected JSON file via <input type="file">.
 */
export async function parseImportedJsonFile(file) {
  if (!file) {
    throw new Error('No file selected.');
  }
  const text = await file.text();
  return JSON.parse(text);
}

/**
 * Triggers a desktop-compatible notification when permission is granted (Web Notification / WebView2).
 */
export async function showDesktopNotification(title, body, { url = '/' } = {}) {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { success: false, reason: 'unsupported' };
  }

  try {
    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }
    if (permission !== 'granted') {
      return { success: false, reason: permission };
    }

    const notif = new Notification(title || 'Chordician', {
      body: body || '',
      icon: '/pwa-192x192.png'
    });

    if (isDesktopTauriRuntime() && url) {
      notif.onclick = () => {
        try {
          window.focus();
        } catch {}
      };
    }

    return { success: true };
  } catch (err) {
    return { success: false, error: err?.message || 'Notification failed' };
  }
}
