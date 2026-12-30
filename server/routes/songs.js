import express from 'express';
import { broadcastNewSongNotification } from './notifications.js';
import {
  FIRESTORE_PROJECT_ID,
  FIRESTORE_WEB_API_KEY,
  isOwnerEmail,
  verifyFirebaseIdToken,
  getFirestoreAdmin
} from '../services/firebaseAdmin.js';
import { createRateLimiter, getClientIp } from '../utils/rateLimiter.js';

const router = express.Router();
const checkSongWriteRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });

function validateSongId(id) {
  if (!id || typeof id !== 'string') return false;
  const trimmed = id.trim();
  return trimmed.length > 0 && trimmed.length <= 128 && !trimmed.includes('/') && trimmed !== '.' && trimmed !== '..';
}

/**
 * Validates and sanitizes incoming song payloads for POST/PUT.
 * Enforces structural & size limits to reject malformed or abusive payloads.
 */
function validateAndSanitizeSongPayload(songData) {
  if (!songData || typeof songData !== 'object' || Array.isArray(songData)) {
    return { valid: false, error: 'Invalid song payload' };
  }

  const title = typeof songData.title === 'string' ? songData.title.trim() : '';
  if (!title) {
    return { valid: false, error: 'Song title cannot be empty' };
  }
  if (title.length > 200) {
    return { valid: false, error: 'Song title exceeds maximum length (200 characters)' };
  }

  const secondaryTitle = typeof songData.secondaryTitle === 'string' && songData.secondaryTitle.trim()
    ? songData.secondaryTitle.trim().slice(0, 200)
    : null;
  const artist = typeof songData.artist === 'string' ? songData.artist.trim().slice(0, 150) : '';
  const originalKey = typeof songData.originalKey === 'string' && songData.originalKey.trim()
    ? songData.originalKey.trim().slice(0, 20)
    : 'C';
  const category = typeof songData.category === 'string' && songData.category.trim()
    ? songData.category.trim().slice(0, 80)
    : 'Other';
  const timeSignature = typeof songData.timeSignature === 'string' && songData.timeSignature.trim()
    ? songData.timeSignature.trim().slice(0, 16)
    : '4/4';
  const notes = typeof songData.notes === 'string' ? songData.notes.slice(0, 10000) : '';

  let tempo = null;
  if (songData.tempo !== null && songData.tempo !== undefined && songData.tempo !== '') {
    const parsedTempo = Number(songData.tempo);
    if (Number.isFinite(parsedTempo) && parsedTempo >= 20 && parsedTempo <= 350) {
      tempo = Math.round(parsedTempo);
    }
  }

  let style = null;
  if (songData.style && typeof songData.style === 'object' && !Array.isArray(songData.style)) {
    style = {
      category: typeof songData.style.category === 'string' ? songData.style.category.slice(0, 80) : '',
      name: typeof songData.style.name === 'string' ? songData.style.name.slice(0, 120) : '',
      ...(songData.style.churchStyleNumber !== undefined ? { churchStyleNumber: String(songData.style.churchStyleNumber).slice(0, 32) } : {}),
      ...(songData.style.keyboardStyleNumber !== undefined && songData.style.keyboardStyleNumber !== null
        ? { keyboardStyleNumber: songData.style.keyboardStyleNumber }
        : {})
    };
  } else if (typeof songData.style === 'string' && songData.style.trim()) {
    style = songData.style.trim().slice(0, 120);
  }

  const rawSections = Array.isArray(songData.sections) ? songData.sections : [];
  if (rawSections.length > 100) {
    return { valid: false, error: 'Too many sections (maximum 100)' };
  }

  const sections = rawSections.map((sec, sIdx) => {
    const rawRows = Array.isArray(sec?.rows) ? sec.rows : [];
    const safeRows = rawRows.slice(0, 200).map((row, rIdx) => ({
      id: typeof row?.id === 'string' && row.id ? row.id.slice(0, 80) : `r_${sIdx}_${rIdx}`,
      type: ['chords', 'lyrics', 'lead', 'bass'].includes(row?.type) ? row.type : 'lyrics',
      content: typeof row?.content === 'string' ? row.content.slice(0, 2000) : ''
    }));
    return {
      id: typeof sec?.id === 'string' && sec.id ? sec.id.slice(0, 80) : `sec_${sIdx + 1}`,
      name: typeof sec?.name === 'string' && sec.name.trim() ? sec.name.trim().slice(0, 80) : `Section ${sIdx + 1}`,
      rows: safeRows
    };
  });

  return {
    valid: true,
    data: {
      title,
      secondaryTitle,
      artist,
      originalKey,
      category,
      style,
      favorite: Boolean(songData.favorite),
      sections,
      tempo,
      timeSignature,
      notes
    }
  };
}

function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFirestoreValue) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFirestoreFields(obj) {
  const fields = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) fields[key] = toFirestoreValue(val);
  }
  return fields;
}

function fromFirestoreValue(val) {
  if (!val) return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return parseInt(val.integerValue, 10);
  if ('doubleValue' in val) return val.doubleValue;
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) return (val.arrayValue.values || []).map(fromFirestoreValue);
  if ('mapValue' in val) {
    const obj = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      obj[k] = fromFirestoreValue(v);
    }
    return obj;
  }
  return null;
}

function fromFirestoreDoc(docSnap) {
  if (!docSnap || !docSnap.fields) return null;
  const docPath = docSnap.name || '';
  const id = docPath ? docPath.split('/').pop() : null;
  const data = {};
  for (const [key, val] of Object.entries(docSnap.fields)) {
    data[key] = fromFirestoreValue(val);
  }
  return { id, ...data };
}

async function getFirestoreSongDoc(songId) {
  const adminDb = getFirestoreAdmin();
  if (adminDb) {
    const snap = await adminDb.collection('songs').doc(songId).get();
    if (!snap.exists) return null;
    return { id: snap.id, ...snap.data() };
  }

  const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/songs/${encodeURIComponent(songId)}?key=${FIRESTORE_WEB_API_KEY}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const docSnap = await res.json();
    return fromFirestoreDoc(docSnap);
  } catch (err) {
    console.warn(`[Songs API] Failed to fetch song "${songId}":`, err.message);
    return null;
  }
}

async function extractVerifiedCaller(req) {
  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  if (!idToken) return { errorStatus: 401, error: 'Unauthorized: Missing authentication token' };

  const caller = await verifyFirebaseIdToken(idToken, { allowAnonymous: false });
  if (!caller || !caller.uid) {
    return { errorStatus: 401, error: 'Unauthorized: Invalid, expired, or anonymous authentication token' };
  }
  return { caller };
}

/**
 * POST /api/songs
 * Secure song creation using Firebase Auth (`authentication-2708d`) and Firestore (`pianonotes-1bd94`).
 */
router.post('/', async (req, res) => {
  if (!checkSongWriteRateLimit(getClientIp(req))) {
    return res.status(429).json({ success: false, error: 'Too many write requests. Please wait a moment.' });
  }

  const authCheck = await extractVerifiedCaller(req);
  if (authCheck.errorStatus) {
    return res.status(authCheck.errorStatus).json({ success: false, error: authCheck.error });
  }
  const { caller } = authCheck;

  const validated = validateAndSanitizeSongPayload(req.body);
  if (!validated.valid) {
    return res.status(400).json({ success: false, error: validated.error });
  }

  const isOwner = isOwnerEmail(caller.email);
  const rawCreator = isOwner
    ? 'Jeshurun Selvakumar'
    : (req.body?.createdByName || caller.displayName || (caller.email ? caller.email.split('@')[0] : 'Musician'));
  const createdByName = String(rawCreator || 'Jeshurun Selvakumar').replace(/\s*\([Oo]wner\)/g, '').trim().slice(0, 80) || 'Jeshurun Selvakumar';

  const nowIso = new Date().toISOString();
  const cleanData = {
    ...validated.data,
    createdByUid: caller.uid,
    createdByName,
    userId: caller.uid,
    ownerId: caller.uid,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  try {
    let newId = null;
    const adminDb = getFirestoreAdmin();

    if (adminDb) {
      const ref = await adminDb.collection('songs').add(cleanData);
      newId = ref.id;
    } else {
      const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/songs?key=${FIRESTORE_WEB_API_KEY}`;
      const firestoreRes = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: toFirestoreFields(cleanData) })
      });

      if (!firestoreRes.ok) {
        const errBody = await firestoreRes.text();
        console.error('[Songs API] Firestore add error:', errBody);
        return res.status(500).json({ success: false, error: 'Failed to create song in Firestore database' });
      }

      const createdDoc = await firestoreRes.json();
      const docPath = createdDoc.name || '';
      newId = docPath ? docPath.split('/').pop() : null;
    }

    if (newId) {
      broadcastNewSongNotification(newId, cleanData, caller.uid).catch((err) => {
        console.warn('[Songs API] Automatic notification broadcast notice:', err.message);
      });
    }

    return res.status(201).json({ success: true, id: newId, error: null });
  } catch (err) {
    console.error('[Songs API] Exception during song creation:', err);
    return res.status(500).json({ success: false, error: 'Internal server error while creating song' });
  }
});

/**
 * PUT /api/songs/:id
 * Secure song update with authoritative ownership verification.
 */
router.put('/:id', async (req, res) => {
  if (!checkSongWriteRateLimit(getClientIp(req))) {
    return res.status(429).json({ success: false, error: 'Too many write requests. Please wait a moment.' });
  }

  const { id } = req.params;
  if (!validateSongId(id)) {
    return res.status(400).json({ success: false, error: 'Invalid or missing Song ID' });
  }

  const authCheck = await extractVerifiedCaller(req);
  if (authCheck.errorStatus) {
    return res.status(authCheck.errorStatus).json({ success: false, error: authCheck.error });
  }
  const { caller } = authCheck;

  const existingSong = await getFirestoreSongDoc(id);
  if (!existingSong) {
    return res.status(404).json({ success: false, error: `Song with ID "${id}" was not found` });
  }

  const isOwner = isOwnerEmail(caller.email);
  const songCreatorUid = existingSong.createdByUid || existingSong.userId || existingSong.ownerId || null;

  if (!isOwner && (!songCreatorUid || songCreatorUid !== caller.uid)) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: You only have permission to edit songs you created'
    });
  }

  const validated = validateAndSanitizeSongPayload(req.body);
  if (!validated.valid) {
    return res.status(400).json({ success: false, error: validated.error });
  }

  const cleanUpdateData = {
    ...validated.data,
    updatedAt: new Date().toISOString()
  };

  try {
    const adminDb = getFirestoreAdmin();
    if (adminDb) {
      await adminDb.collection('songs').doc(id).update(cleanUpdateData);
      return res.status(200).json({ success: true, error: null });
    }

    const fieldMaskParams = Object.keys(cleanUpdateData)
      .map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`)
      .join('&');

    const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/songs/${encodeURIComponent(id)}?${fieldMaskParams}&key=${FIRESTORE_WEB_API_KEY}`;
    const firestoreRes = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: toFirestoreFields(cleanUpdateData) })
    });

    if (!firestoreRes.ok) {
      const errBody = await firestoreRes.text();
      console.error('[Songs API] Firestore update error:', errBody);
      return res.status(500).json({ success: false, error: 'Failed to update song in Firestore database' });
    }

    return res.status(200).json({ success: true, error: null });
  } catch (err) {
    console.error('[Songs API] Exception during song update:', err);
    return res.status(500).json({ success: false, error: 'Internal server error while updating song' });
  }
});

/**
 * DELETE /api/songs/:id
 * Secure song deletion with authoritative ownership verification.
 */
router.delete('/:id', async (req, res) => {
  if (!checkSongWriteRateLimit(getClientIp(req))) {
    return res.status(429).json({ success: false, error: 'Too many write requests. Please wait a moment.' });
  }

  const { id } = req.params;
  if (!validateSongId(id)) {
    return res.status(400).json({ success: false, error: 'Invalid or missing Song ID' });
  }

  const authCheck = await extractVerifiedCaller(req);
  if (authCheck.errorStatus) {
    return res.status(authCheck.errorStatus).json({ success: false, error: authCheck.error });
  }
  const { caller } = authCheck;

  const existingSong = await getFirestoreSongDoc(id);
  if (!existingSong) {
    return res.status(404).json({ success: false, error: `Song with ID "${id}" was not found` });
  }

  const isOwner = isOwnerEmail(caller.email);
  const songCreatorUid = existingSong.createdByUid || existingSong.userId || existingSong.ownerId || null;

  if (!isOwner && (!songCreatorUid || songCreatorUid !== caller.uid)) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: You only have permission to delete songs you created'
    });
  }

  try {
    const adminDb = getFirestoreAdmin();
    if (adminDb) {
      await adminDb.collection('songs').doc(id).delete();
      return res.status(200).json({ success: true, error: null });
    }

    const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/songs/${encodeURIComponent(id)}?key=${FIRESTORE_WEB_API_KEY}`;
    const firestoreRes = await fetch(url, { method: 'DELETE' });

    if (!firestoreRes.ok) {
      const errBody = await firestoreRes.text();
      console.error('[Songs API] Firestore delete error:', errBody);
      return res.status(500).json({ success: false, error: 'Failed to delete song from Firestore database' });
    }

    return res.status(200).json({ success: true, error: null });
  } catch (err) {
    console.error('[Songs API] Exception during song deletion:', err);
    return res.status(500).json({ success: false, error: 'Internal server error while deleting song' });
  }
});

/**
 * PATCH /api/songs/:id/favorite
 * Toggles favorite status strictly on existing songs for authenticated non-anonymous users.
 */
router.patch('/:id/favorite', async (req, res) => {
  if (!checkSongWriteRateLimit(getClientIp(req))) {
    return res.status(429).json({ success: false, error: 'Too many write requests. Please wait a moment.' });
  }

  const { id } = req.params;
  if (!validateSongId(id)) {
    return res.status(400).json({ success: false, error: 'Invalid or missing Song ID' });
  }

  const authCheck = await extractVerifiedCaller(req);
  if (authCheck.errorStatus) {
    return res.status(authCheck.errorStatus).json({ success: false, error: authCheck.error });
  }
  const { caller } = authCheck;

  if (typeof req.body?.favorite !== 'boolean') {
    return res.status(400).json({ success: false, error: 'Field "favorite" must be a boolean' });
  }

  const existingSong = await getFirestoreSongDoc(id);
  if (!existingSong) {
    return res.status(404).json({ success: false, error: `Song with ID "${id}" was not found` });
  }

  const isOwner = isOwnerEmail(caller.email);
  const songCreatorUid = existingSong.createdByUid || existingSong.userId || existingSong.ownerId || null;
  if (!isOwner && (!songCreatorUid || songCreatorUid !== caller.uid)) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: You only have permission to update song-level favorite on songs you created'
    });
  }

  const isFav = req.body.favorite;

  try {
    const updateData = {
      favorite: isFav,
      updatedAt: new Date().toISOString()
    };

    const adminDb = getFirestoreAdmin();
    if (adminDb) {
      await adminDb.collection('songs').doc(id).update(updateData);
      return res.status(200).json({ success: true, favorite: isFav });
    }

    const fieldMask = 'updateMask.fieldPaths=favorite&updateMask.fieldPaths=updatedAt';
    const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/songs/${encodeURIComponent(id)}?${fieldMask}&key=${FIRESTORE_WEB_API_KEY}`;

    const firestoreRes = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: toFirestoreFields(updateData) })
    });

    if (!firestoreRes.ok) {
      const errText = await firestoreRes.text();
      console.error('[Songs API] Firestore favorite patch error:', errText);
      return res.status(500).json({ success: false, error: 'Failed to update favorite status in database' });
    }

    return res.status(200).json({ success: true, favorite: isFav });
  } catch (err) {
    console.error('[Songs API] Exception during favorite toggle:', err);
    return res.status(500).json({ success: false, error: 'Internal server error while updating favorite' });
  }
});

export default router;
