import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { isDesktopTauriRuntime } from '../utils/apiClient.js';

const PWAContext = createContext({
  canInstall: false,
  isStandalone: false,
  installApp: async () => {},
  needRefresh: false,
  offlineReady: false,
  updateServiceWorker: async () => {},
  closePrompt: () => {},
  isOnline: true
});

export function PWAProvider({ children }) {
  const [deferredPrompt, setDeferredPrompt] = useState(() => {
    return (typeof window !== 'undefined' && window.__chordician_deferred_prompt) || null;
  });
  const [isStandalone, setIsStandalone] = useState(false);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

  // Register service worker with prompt mode
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker
  } = useRegisterSW({
    onRegistered(r) {
      if (r) {
        // Check for updates periodically every hour
        setInterval(() => {
          r.update().catch(() => {});
        }, 60 * 60 * 1000);
      }
    },
    onRegisterError(error) {
      if (!isDesktopTauriRuntime()) {
        console.warn('PWA service worker registration error:', error);
      }
    }
  });

  // Detect standalone display mode
  useEffect(() => {
    const checkStandalone = () => {
      const isStandaloneMode =
        (typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches) ||
        (typeof window !== 'undefined' && window.navigator.standalone === true);
      setIsStandalone(Boolean(isStandaloneMode));
    };

    checkStandalone();

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const handleMediaChange = (e) => {
      setIsStandalone(e.matches);
    };

    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleMediaChange);
    } else if (mediaQuery.addListener) {
      mediaQuery.addListener(handleMediaChange);
    }

    return () => {
      if (mediaQuery.removeEventListener) {
        mediaQuery.removeEventListener('change', handleMediaChange);
      } else if (mediaQuery.removeListener) {
        mediaQuery.removeListener(handleMediaChange);
      }
    };
  }, []);

  // Sync deferred prompt if captured early
  useEffect(() => {
    if (typeof window !== 'undefined' && window.__chordician_deferred_prompt && !deferredPrompt) {
      setDeferredPrompt(window.__chordician_deferred_prompt);
    }
  }, [deferredPrompt]);

  // Listen for beforeinstallprompt event
  useEffect(() => {
    const handleBeforeInstallPrompt = (e) => {
      // Prevent browser default mini-infobar on mobile
      e.preventDefault();
      if (typeof window !== 'undefined') {
        window.__chordician_deferred_prompt = e;
      }
      setDeferredPrompt(e);
    };

    const handleAppInstalled = () => {
      if (typeof window !== 'undefined') {
        window.__chordician_deferred_prompt = null;
      }
      setDeferredPrompt(null);
      setIsStandalone(true);
      console.log('Chordician PWA installed successfully');
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  // Track online/offline status
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Initial sync
    if (typeof navigator !== 'undefined') {
      setIsOnline(navigator.onLine);
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Auto-dismiss offlineReady toast after 4 seconds to prevent lingering banner
  useEffect(() => {
    if (offlineReady) {
      const timer = setTimeout(() => {
        setOfflineReady(false);
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [offlineReady, setOfflineReady]);

  const installApp = useCallback(async () => {
    const promptEvent = deferredPrompt || (typeof window !== 'undefined' && window.__chordician_deferred_prompt);
    if (!promptEvent) {
      return { success: false, reason: 'no-prompt' };
    }

    try {
      await promptEvent.prompt();
      const choiceResult = await promptEvent.userChoice;
      if (typeof window !== 'undefined') {
        window.__chordician_deferred_prompt = null;
      }
      setDeferredPrompt(null);
      if (choiceResult && choiceResult.outcome === 'accepted') {
        setIsStandalone(true);
        return { success: true, outcome: 'accepted' };
      }
      return { success: false, outcome: choiceResult ? choiceResult.outcome : 'dismissed' };
    } catch (err) {
      console.warn('Error during PWA installation:', err);
      return { success: false, error: err.message };
    }
  }, [deferredPrompt]);

  // Guaranteed Service Worker update with hard reload fallback
  const handleUpdateServiceWorker = useCallback(async (reloadPage = true) => {
    try {
      if (typeof updateServiceWorker === 'function') {
        await updateServiceWorker(reloadPage);
      }
    } catch (err) {
      console.warn('PWA updateServiceWorker error:', err);
    }

    if (reloadPage && typeof window !== 'undefined') {
      try {
        if ('serviceWorker' in navigator) {
          const registrations = await navigator.serviceWorker.getRegistrations();
          for (const reg of registrations) {
            if (reg.waiting) {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            }
          }
        }
      } catch (e) {}

      // Guaranteed hard reload
      window.location.reload();
    }
  }, [updateServiceWorker]);

  const closePrompt = useCallback(() => {
    setOfflineReady(false);
    setNeedRefresh(false);
  }, [setOfflineReady, setNeedRefresh]);

  const inTauriDesktop = isDesktopTauriRuntime();
  const canInstall = inTauriDesktop ? false : Boolean(deferredPrompt && !isStandalone);

  return (
    <PWAContext.Provider
      value={{
        canInstall,
        isStandalone: inTauriDesktop ? true : isStandalone,
        installApp,
        needRefresh: inTauriDesktop ? false : needRefresh,
        offlineReady: inTauriDesktop ? false : offlineReady,
        updateServiceWorker: handleUpdateServiceWorker,
        closePrompt,
        isOnline
      }}
    >
      {children}
    </PWAContext.Provider>
  );
}

export function usePWA() {
  return useContext(PWAContext);
}
