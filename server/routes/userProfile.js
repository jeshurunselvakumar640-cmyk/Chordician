import express from 'express';
import {
  isOwnerEmail,
  verifyFirebaseIdToken,
  getFirestoreAdmin
} from '../services/firebaseAdmin.js';
import { createRateLimiter, getClientIp } from '../utils/rateLimiter.js';

const router = express.Router();
const checkProfileRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 90 });

async function requireAuthenticatedUser(req) {
  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  if (!idToken) {
    return { status: 401, error: 'Unauthorized: Missing authentication token' };
  }
  const caller = await verifyFirebaseIdToken(idToken, { allowAnonymous: false });
  if (!caller || !caller.uid) {
    return { status: 401, error: 'Unauthorized: Invalid, expired, or anonymous authentication token' };
  }
  return { caller };
}

function validateUserSyncPatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, error: 'Invalid sync payload' };
  }

  const update = { updatedAt: new Date().toISOString() };
  let hasFields = false;

  if ('thisSunday' in body && body.thisSunday && typeof body.thisSunday === 'object' && !Array.isArray(body.thisSunday)) {
    const rawIds = Array.isArray(body.thisSunday.songIds) ? body.thisSunday.songIds : [];
    update.thisSunday = {
      serviceDate: typeof body.thisSunday.serviceDate === 'string' ? body.thisSunday.serviceDate.slice(0, 32) : '',
      songIds: rawIds.filter((x) => typeof x === 'string' && x.length <= 128).slice(0, 200),
      notes: typeof body.thisSunday.notes === 'string' ? body.thisSunday.notes.slice(0, 5000) : '',
      updatedAt: typeof body.thisSunday.updatedAt === 'string' ? body.thisSunday.updatedAt.slice(0, 64) : new Date().toISOString()
    };
    hasFields = true;
  }

  if ('customNotes' in body && Array.isArray(body.customNotes)) {
    update.customNotes = body.customNotes.slice(0, 200).map((item, idx) => {
      if (typeof item === 'string') return item.slice(0, 10000);
      if (item && typeof item === 'object') {
        return {
          id: typeof item.id === 'string' ? item.id.slice(0, 80) : `note_${idx}`,
          title: typeof item.title === 'string' ? item.title.slice(0, 200) : '',
          content: typeof item.content === 'string' ? item.content.slice(0, 15000) : '',
          updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt.slice(0, 64) : ''
        };
      }
      return null;
    }).filter(Boolean);
    hasFields = true;
  }

  if ('favorites' in body && Array.isArray(body.favorites)) {
    update.favorites = body.favorites.filter((x) => typeof x === 'string' && x.length <= 128).slice(0, 1000);
    hasFields = true;
  }

  if ('leadNotes' in body && Array.isArray(body.leadNotes)) {
    update.leadNotes = body.leadNotes.filter((x) => typeof x === 'string' && x.length <= 128).slice(0, 1000);
    hasFields = true;
  }

  if ('preferences' in body && body.preferences && typeof body.preferences === 'object' && !Array.isArray(body.preferences)) {
    const p = body.preferences;
    update.preferences = {
      ...(p.viewMode === 'grid' || p.viewMode === 'list' ? { viewMode: p.viewMode } : {}),
      ...(p.theme === 'dark' || p.theme === 'light' ? { theme: p.theme } : {}),
      ...(typeof p.desktopMode === 'boolean' ? { desktopMode: p.desktopMode } : {})
    };
    hasFields = true;
  }

  if (!hasFields) {
    return { valid: false, error: 'No valid sync fields provided' };
  }

  return { valid: true, data: update };
}

/**
 * GET /api/user-profile
 * Fetches the authenticated user's profile and synced cloud state (/users/{caller.uid}).
 */
router.get('/', async (req, res) => {
  if (!checkProfileRateLimit(getClientIp(req))) {
    return res.status(429).json({ success: false, error: 'Too many profile requests.' });
  }

  const authCheck = await requireAuthenticatedUser(req);
  if (authCheck.status) {
    return res.status(authCheck.status).json({ success: false, error: authCheck.error });
  }

  const adminDb = getFirestoreAdmin();
  if (!adminDb) {
    return res.status(503).json({ success: false, error: 'Firestore Admin SDK is not configured on server.' });
  }

  try {
    const snap = await adminDb.collection('users').doc(authCheck.caller.uid).get();
    if (!snap.exists) {
      return res.status(200).json({ success: true, profile: null });
    }
    return res.status(200).json({ success: true, profile: snap.data() });
  } catch (err) {
    console.error('[UserProfile API] GET error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load user profile.' });
  }
});

/**
 * POST /api/user-profile/sync
 * Creates or updates the authenticated user's profile document with authoritative role resolution.
 */
router.post('/sync', async (req, res) => {
  if (!checkProfileRateLimit(getClientIp(req))) {
    return res.status(429).json({ success: false, error: 'Too many profile requests.' });
  }

  const authCheck = await requireAuthenticatedUser(req);
  if (authCheck.status) {
    return res.status(authCheck.status).json({ success: false, error: authCheck.error });
  }
  const { caller } = authCheck;

  const adminDb = getFirestoreAdmin();
  if (!adminDb) {
    return res.status(503).json({ success: false, error: 'Firestore Admin SDK is not configured on server.' });
  }

  const requestedName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim().slice(0, 100) : '';
  const isOwner = isOwnerEmail(caller.email);
  const nowIso = new Date().toISOString();

  try {
    const userRef = adminDb.collection('users').doc(caller.uid);
    const snap = await userRef.get();

    if (!snap.exists) {
      const defaultName = isOwner ? 'Jeshurun Selvakumar' : (caller.displayName || 'Musician');
      const newProfile = {
        uid: caller.uid,
        email: caller.email || '',
        displayName: requestedName || defaultName,
        role: isOwner ? 'owner' : 'viewer',
        createdAt: nowIso,
        lastLoginAt: nowIso
      };
      await userRef.set(newProfile);
      return res.status(200).json({ success: true, profile: newProfile });
    }

    const existing = snap.data() || {};
    const authoritativeRole = isOwner ? 'owner' : (existing.role || 'viewer');
    const resolvedDisplayName = requestedName || existing.displayName || (isOwner ? 'Jeshurun Selvakumar' : (caller.displayName || 'Musician'));

    const updates = {
      uid: caller.uid,
      email: caller.email || existing.email || '',
      role: authoritativeRole,
      lastLoginAt: nowIso,
      ...(requestedName ? { displayName: requestedName } : {})
    };

    await userRef.set(updates, { merge: true });
    return res.status(200).json({
      success: true,
      profile: {
        ...existing,
        ...updates,
        displayName: resolvedDisplayName
      }
    });
  } catch (err) {
    console.error('[UserProfile API] Sync error:', err);
    return res.status(500).json({ success: false, error: 'Failed to synchronize user profile.' });
  }
});

/**
 * PATCH /api/user-profile/data
 * Updates user-scoped synced cloud collections (favorites, thisSunday, customNotes, leadNotes, preferences).
 */
router.patch('/data', async (req, res) => {
  if (!checkProfileRateLimit(getClientIp(req))) {
    return res.status(429).json({ success: false, error: 'Too many profile sync requests.' });
  }

  const authCheck = await requireAuthenticatedUser(req);
  if (authCheck.status) {
    return res.status(authCheck.status).json({ success: false, error: authCheck.error });
  }

  const validated = validateUserSyncPatch(req.body);
  if (!validated.valid) {
    return res.status(400).json({ success: false, error: validated.error });
  }

  const adminDb = getFirestoreAdmin();
  if (!adminDb) {
    return res.status(503).json({ success: false, error: 'Firestore Admin SDK is not configured on server.' });
  }

  try {
    await adminDb.collection('users').doc(authCheck.caller.uid).set(validated.data, { merge: true });
    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[UserProfile API] Data patch error:', err);
    return res.status(500).json({ success: false, error: 'Failed to save synced profile data.' });
  }
});

export default router;
