import fs from 'fs';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

export const AUTH_PROJECT_ID = 'authentication-2708d';
export const FIRESTORE_PROJECT_ID = 'pianonotes-1bd94';
export const FCM_PROJECT_ID = 'authentication-2708d';

export const AUTH_WEB_API_KEY = process.env.FIREBASE_AUTH_WEB_API_KEY || process.env.VITE_FIREBASE_API_KEY || 'AIzaSyCaxt7IyXNAm5N41gWX0AJA3iJsq9_O-Cc';
export const FIRESTORE_WEB_API_KEY = process.env.FIRESTORE_WEB_API_KEY || process.env.VITE_FIRESTORE_API_KEY || 'AIzaSyB_4AdPTivYU0wmU-w8ra2MsM6oPJr9SYs';

export const OWNER_EMAILS = [
  'jeshurunselvakumar@gmail.com',
  'jeshurunselvakumar640@gmail.com'
];

export function isOwnerEmail(email) {
  if (!email || typeof email !== 'string') return false;
  return OWNER_EMAILS.includes(email.trim().toLowerCase());
}

function tryReadMultilineEnvBlock(envName) {
  try {
    if (!envName || !fs.existsSync('.env')) return null;
    const rawEnv = fs.readFileSync('.env', 'utf8');
    const escaped = envName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|\\r?\\n)${escaped}\\s*=\\s*(\\{[\\s\\S]*?\\r?\\n\\})`);
    const match = rawEnv.match(regex);
    if (match && match[1]) {
      return JSON.parse(match[1]);
    }
  } catch {
    // Ignore malformed multiline fallback
  }
  return null;
}

function parseServiceAccountValue(raw, envName = '') {
  if (!raw) return null;
  try {
    if (typeof raw === 'object') return raw;
    const trimmed = String(raw).trim();
    if (!trimmed) return null;
    if (trimmed === '{') {
      const recovered = tryReadMultilineEnvBlock(envName);
      if (recovered) return recovered;
    }
    if (trimmed.startsWith('{')) {
      return JSON.parse(trimmed);
    }
    if (fs.existsSync(trimmed)) {
      return JSON.parse(fs.readFileSync(trimmed, 'utf8'));
    }
    // Support base64-encoded JSON credentials if supplied
    if (!trimmed.includes(' ') && trimmed.length > 64) {
      try {
        const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
        if (decoded.startsWith('{')) {
          return JSON.parse(decoded);
        }
      } catch {
        // Ignore invalid base64
      }
    }
  } catch (err) {
    console.warn(`[Firebase Admin] Unable to parse credential in ${envName || 'env'}:`, err.message);
  }
  return null;
}

/**
 * Finds a service account credential explicitly belonging to `expectedProjectId`.
 * Prevents cross-project credential mixups between `authentication-2708d` and `pianonotes-1bd94`.
 */
export function getServiceAccountForProject(expectedProjectId, candidateEnvVars = []) {
  for (const envName of candidateEnvVars) {
    const parsed = parseServiceAccountValue(process.env[envName], envName);
    if (!parsed) continue;
    if (!parsed.client_email || !parsed.private_key || !parsed.project_id) {
      console.warn(`[Firebase Admin] Credential in ${envName} is missing required fields (project_id/client_email/private_key).`);
      continue;
    }
    if (parsed.project_id === expectedProjectId) {
      return parsed;
    }
    console.warn(
      `[Firebase Admin] Ignoring credential in ${envName}: project_id "${parsed.project_id}" does not match expected "${expectedProjectId}".`
    );
  }
  return null;
}

let _authHasServiceAccount = false;
function getOrInitAuthApp() {
  const appName = 'chordician-auth-admin';
  const existing = getApps().find((a) => a.name === appName);
  if (existing) return existing;

  const authSa = getServiceAccountForProject(AUTH_PROJECT_ID, [
    'FIREBASE_AUTH_SERVICE_ACCOUNT',
    'FCM_SERVICE_ACCOUNT',
    'FIREBASE_SERVICE_ACCOUNT',
    'GOOGLE_SERVICE_ACCOUNT',
    'GOOGLE_APPLICATION_CREDENTIALS_JSON',
    'GOOGLE_APPLICATION_CREDENTIALS'
  ]);

  if (authSa) {
    _authHasServiceAccount = true;
    return initializeApp({ credential: cert(authSa), projectId: AUTH_PROJECT_ID }, appName);
  }

  _authHasServiceAccount = false;
  // Firebase Admin Auth verifyIdToken(token, false) validates RS256 ID tokens against Google's public x509 certs using projectId alone
  return initializeApp({ projectId: AUTH_PROJECT_ID }, appName);
}

let _firestoreAdminWarned = false;
function getOrInitFirestoreApp() {
  const appName = 'chordician-firestore-admin';
  const existing = getApps().find((a) => a.name === appName);
  if (existing) return existing;

  const firestoreSa = getServiceAccountForProject(FIRESTORE_PROJECT_ID, [
    'FIREBASE_SERVICE_ACCOUNT',
    'FIRESTORE_SERVICE_ACCOUNT',
    'PIANONOTES_SERVICE_ACCOUNT',
    'GOOGLE_SERVICE_ACCOUNT',
    'GOOGLE_APPLICATION_CREDENTIALS_JSON',
    'GOOGLE_APPLICATION_CREDENTIALS'
  ]);

  if (!firestoreSa) {
    if (!_firestoreAdminWarned) {
      _firestoreAdminWarned = true;
      console.warn(
        `[Firebase Admin] No service account found for Firestore project "${FIRESTORE_PROJECT_ID}". ` +
        'Set FIREBASE_SERVICE_ACCOUNT (or FIRESTORE_SERVICE_ACCOUNT) before locking firestore.rules writes to false.'
      );
    }
    return null;
  }

  return initializeApp({ credential: cert(firestoreSa), projectId: FIRESTORE_PROJECT_ID }, appName);
}

export function getAuthAdmin() {
  return getAuth(getOrInitAuthApp());
}

export function getFirestoreAdmin() {
  const app = getOrInitFirestoreApp();
  return app ? getFirestore(app) : null;
}

export function hasFirestoreAdmin() {
  return Boolean(getOrInitFirestoreApp());
}

export function getMessagingAdmin() {
  const fcmSa = getServiceAccountForProject(FCM_PROJECT_ID, [
    'FCM_SERVICE_ACCOUNT',
    'FIREBASE_AUTH_SERVICE_ACCOUNT',
    'FIREBASE_SERVICE_ACCOUNT',
    'GOOGLE_SERVICE_ACCOUNT',
    'GOOGLE_APPLICATION_CREDENTIALS_JSON',
    'GOOGLE_APPLICATION_CREDENTIALS'
  ]);
  if (!fcmSa) return null;
  return getMessaging(getOrInitAuthApp());
}

function decodeJwtPayloadUnsafe(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Validates that a Firebase ID token belongs to the configured Auth project (`authentication-2708d`).
 * Rejects anonymous tokens by default so anonymous resilience sessions cannot write songs or admin state.
 */
export async function verifyFirebaseIdToken(idToken, { allowAnonymous = false } = {}) {
  if (!idToken || typeof idToken !== 'string') return null;

  const claimsPreview = decodeJwtPayloadUnsafe(idToken);
  if (claimsPreview) {
    if (claimsPreview.aud && claimsPreview.aud !== AUTH_PROJECT_ID) {
      return null;
    }
    if (claimsPreview.iss && claimsPreview.iss !== `https://securetoken.google.com/${AUTH_PROJECT_ID}`) {
      return null;
    }
    if (!allowAnonymous && claimsPreview.firebase?.sign_in_provider === 'anonymous') {
      return null;
    }
  }

  // Primary: Cryptographic verification via Firebase Admin SDK bound to AUTH_PROJECT_ID
  try {
    const authInstance = getAuthAdmin();
    const decoded = await authInstance.verifyIdToken(idToken, _authHasServiceAccount);
    if (!decoded || !decoded.uid || decoded.aud !== AUTH_PROJECT_ID) {
      return null;
    }
    if (!allowAnonymous && decoded.firebase?.sign_in_provider === 'anonymous') {
      return null;
    }
    const email = decoded.email || '';
    return {
      uid: decoded.uid,
      email,
      displayName: decoded.name || (email ? email.split('@')[0] : 'Musician'),
      provider: decoded.firebase?.sign_in_provider || ''
    };
  } catch (adminErr) {
    // Fallback to Google Identity Toolkit lookup if public cert fetch fails transiently
    // Do NOT fall back on explicit token rejection/revocation errors
    const errCode = adminErr?.code || '';
    if (
      errCode === 'auth/id-token-expired' ||
      errCode === 'auth/id-token-revoked' ||
      errCode === 'auth/argument-error' ||
      errCode === 'auth/user-disabled'
    ) {
      return null;
    }

    try {
      const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${AUTH_WEB_API_KEY}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      });

      if (!res.ok) return null;

      const data = await res.json();
      const user = data.users?.[0];
      if (!user || !user.localId) return null;
      if (!allowAnonymous && !user.email && (!user.providerUserInfo || user.providerUserInfo.length === 0)) {
        return null;
      }

      return {
        uid: user.localId,
        email: user.email || '',
        displayName: user.displayName || (user.email ? user.email.split('@')[0] : 'Musician'),
        provider: claimsPreview?.firebase?.sign_in_provider || ''
      };
    } catch {
      return null;
    }
  }
}
