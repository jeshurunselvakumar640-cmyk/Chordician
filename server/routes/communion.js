import express from 'express';
import {
  isOwnerEmail,
  verifyFirebaseIdToken,
  getFirestoreAdmin
} from '../services/firebaseAdmin.js';
import { createRateLimiter, getClientIp } from '../utils/rateLimiter.js';

const router = express.Router();
const checkCommunionRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });

/**
 * GET /api/communion
 * Reads the shared global Communion setlist (/communion/default).
 */
router.get('/', async (req, res) => {
  const adminDb = getFirestoreAdmin();
  if (!adminDb) {
    return res.status(503).json({ success: false, error: 'Firestore Admin SDK is not configured on server.' });
  }

  try {
    const snap = await adminDb.collection('communion').doc('default').get();
    if (!snap.exists) {
      return res.status(200).json({
        success: true,
        data: { songIds: [], notes: '', updatedAt: new Date().toISOString() }
      });
    }
    const d = snap.data() || {};
    return res.status(200).json({
      success: true,
      data: {
        songIds: Array.isArray(d.songIds) ? d.songIds : [],
        notes: typeof d.notes === 'string' ? d.notes : '',
        updatedAt: d.updatedAt || new Date().toISOString()
      }
    });
  } catch (err) {
    console.error('[Communion API] GET error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load global Communion setlist.' });
  }
});

/**
 * PUT /api/communion
 * Updates /communion/default via Admin SDK after verifying Firebase ID token + musician/owner authorization.
 */
router.put('/', async (req, res) => {
  if (!checkCommunionRateLimit(getClientIp(req))) {
    return res.status(429).json({ success: false, error: 'Too many Communion update requests.' });
  }

  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  if (!idToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Missing authentication token' });
  }

  const caller = await verifyFirebaseIdToken(idToken, { allowAnonymous: false });
  if (!caller || !caller.uid) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Invalid, expired, or anonymous authentication token' });
  }

  const adminDb = getFirestoreAdmin();
  if (!adminDb) {
    return res.status(503).json({ success: false, error: 'Firestore Admin SDK is not configured on server.' });
  }

  // Authorize caller: verified Owner email OR /users/{uid}.role in ['owner', 'musician', 'admin']
  let isAuthorized = isOwnerEmail(caller.email);
  if (!isAuthorized) {
    try {
      const userSnap = await adminDb.collection('users').doc(caller.uid).get();
      const role = userSnap.exists ? userSnap.data()?.role : null;
      isAuthorized = ['owner', 'musician', 'admin'].includes(role);
    } catch {
      isAuthorized = false;
    }
  }

  if (!isAuthorized) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Only authorized owners or musicians can update the shared Communion setlist.'
    });
  }

  const body = req.body || {};
  if (!Array.isArray(body.songIds)) {
    return res.status(400).json({ success: false, error: 'Field "songIds" must be an array.' });
  }

  const payload = {
    songIds: body.songIds.filter((x) => typeof x === 'string' && x.length <= 128).slice(0, 200),
    notes: typeof body.notes === 'string' ? body.notes.slice(0, 10000) : '',
    updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt.slice(0, 64) : new Date().toISOString(),
    updatedByUid: caller.uid,
    updatedByName: (caller.displayName || 'Musician').slice(0, 80)
  };

  try {
    await adminDb.collection('communion').doc('default').set(payload, { merge: true });
    return res.status(200).json({ success: true, data: payload });
  } catch (err) {
    console.error('[Communion API] PUT error:', err);
    return res.status(500).json({ success: false, error: 'Failed to save global Communion setlist.' });
  }
});

export default router;
