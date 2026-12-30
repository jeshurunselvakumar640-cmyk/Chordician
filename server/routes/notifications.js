import express from 'express';
import crypto from 'crypto';
import {
  FIRESTORE_PROJECT_ID,
  FIRESTORE_WEB_API_KEY,
  FCM_PROJECT_ID,
  isOwnerEmail,
  verifyFirebaseIdToken,
  getFirestoreAdmin,
  getMessagingAdmin,
  getServiceAccountForProject
} from '../services/firebaseAdmin.js';
import { createRateLimiter, getClientIp } from '../utils/rateLimiter.js';

const router = express.Router();
const checkTokenRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 30 });
const checkBroadcastRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 20 });

export { isOwnerEmail, verifyFirebaseIdToken };

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function safeHashEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function createServerTokenDocId(userId, fcmToken) {
  const shortHash = hashToken(fcmToken).slice(0, 20);
  const safeUser = String(userId || 'guest').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return `${safeUser}_${shortHash}`;
}

function isSafeRelativeAppUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  return /^\/[a-zA-Z0-9\-_/?=&#%]*$/.test(trimmed) && !trimmed.startsWith('//');
}

/**
 * Generates an authorized Google Cloud OAuth2 Access Token for FCM v1 when Messaging Admin SDK needs raw REST fallback.
 */
async function getFcmAccessToken() {
  const sa = getServiceAccountForProject(FCM_PROJECT_ID, [
    'FCM_SERVICE_ACCOUNT',
    'FIREBASE_AUTH_SERVICE_ACCOUNT',
    'FIREBASE_SERVICE_ACCOUNT',
    'GOOGLE_SERVICE_ACCOUNT',
    'GOOGLE_APPLICATION_CREDENTIALS_JSON',
    'GOOGLE_APPLICATION_CREDENTIALS'
  ]);
  if (!sa || !sa.client_email || !sa.private_key) {
    return null;
  }

  try {
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + 3600;
    const header = { alg: 'RS256', typ: 'JWT' };
    const payload = {
      iss: sa.client_email,
      sub: sa.client_email,
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp,
      scope: 'https://www.googleapis.com/auth/firebase.messaging'
    };

    const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signatureInput = `${encodedHeader}.${encodedPayload}`;

    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signatureInput);
    signer.end();
    const signature = signer.sign(sa.private_key, 'base64url');
    const jwt = `${signatureInput}.${signature}`;

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`
    });

    if (!tokenRes.ok) {
      return null;
    }

    const tokenData = await tokenRes.json();
    return tokenData.access_token || null;
  } catch (err) {
    console.warn('[Notification API] OAuth2 token generation exception:', err.message);
    return null;
  }
}

async function getAuthoritativeSong(songId) {
  const adminDb = getFirestoreAdmin();
  if (adminDb) {
    try {
      const snap = await adminDb.collection('songs').doc(songId).get();
      if (!snap.exists) return null;
      const d = snap.data() || {};
      return {
        id: songId,
        title: d.title || 'New Song',
        artist: d.artist || '',
        secondaryTitle: d.secondaryTitle || '',
        createdByName: d.createdByName || 'Jeshurun Selvakumar'
      };
    } catch {
      return null;
    }
  }

  const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/songs/${encodeURIComponent(songId)}?key=${FIRESTORE_WEB_API_KEY}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const doc = await res.json();
    if (!doc || !doc.fields) return null;

    return {
      id: songId,
      title: doc.fields.title?.stringValue || 'New Song',
      artist: doc.fields.artist?.stringValue || '',
      secondaryTitle: doc.fields.secondaryTitle?.stringValue || '',
      createdByName: doc.fields.createdByName?.stringValue || 'Jeshurun Selvakumar'
    };
  } catch {
    return null;
  }
}

export function extractFirstName(displayName, email) {
  let name = (displayName || '').replace(/\(Owner\)/gi, '').trim();
  if (!name || name.toLowerCase() === 'guest musician' || name.toLowerCase() === 'musician') {
    if (email && typeof email === 'string' && email.includes('@')) {
      name = email.split('@')[0].trim();
    } else {
      return 'Musician';
    }
  }
  const firstName = name.split(/\s+/)[0];
  return firstName || 'Musician';
}

export async function getRegisteredTokens() {
  const adminDb = getFirestoreAdmin();
  if (adminDb) {
    try {
      const snap = await adminDb.collection('fcm_tokens').limit(500).get();
      const tokens = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data() || {};
        if (d.token) {
          tokens.push({
            docId: docSnap.id,
            token: d.token,
            userId: d.userId || '',
            displayName: d.displayName || '',
            email: d.email || ''
          });
        }
      });
      return tokens;
    } catch (err) {
      console.warn('[Notification API] Admin getRegisteredTokens failure:', err.message);
      return [];
    }
  }

  const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/fcm_tokens?pageSize=500&key=${FIRESTORE_WEB_API_KEY}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return [];

    const data = await res.json();
    const documents = data.documents || [];
    const tokens = [];

    for (const doc of documents) {
      const docPath = doc.name;
      const docId = docPath ? docPath.split('/').pop() : null;
      const token = doc.fields?.token?.stringValue;
      const userId = doc.fields?.userId?.stringValue;
      const displayName = doc.fields?.displayName?.stringValue || '';
      const email = doc.fields?.email?.stringValue || '';

      if (token && docId) {
        tokens.push({ docId, token, userId, displayName, email });
      }
    }

    return tokens;
  } catch (err) {
    console.warn('[Notification API] getRegisteredTokens failure:', err.message);
    return [];
  }
}

export async function deleteDeadToken(docId) {
  if (!docId) return;
  const adminDb = getFirestoreAdmin();
  if (adminDb) {
    try {
      await adminDb.collection('fcm_tokens').doc(docId).delete();
      return;
    } catch {
      return;
    }
  }

  const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/fcm_tokens/${encodeURIComponent(docId)}?key=${FIRESTORE_WEB_API_KEY}`;
  try {
    await fetch(url, { method: 'DELETE' });
  } catch {
    // Ignore cleanup errors
  }
}

async function getTokenDocById(docId) {
  if (!docId) return null;
  const adminDb = getFirestoreAdmin();
  if (adminDb) {
    try {
      const snap = await adminDb.collection('fcm_tokens').doc(docId).get();
      if (!snap.exists) return null;
      return { docId: snap.id, ...snap.data() };
    } catch {
      return null;
    }
  }

  const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/fcm_tokens/${encodeURIComponent(docId)}?key=${FIRESTORE_WEB_API_KEY}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const doc = await res.json();
    if (!doc?.fields) return null;
    return {
      docId,
      token: doc.fields.token?.stringValue || '',
      tokenHash: doc.fields.tokenHash?.stringValue || '',
      userId: doc.fields.userId?.stringValue || ''
    };
  } catch {
    return null;
  }
}

export async function setNotificationLog(logId, data) {
  const adminDb = getFirestoreAdmin();
  if (adminDb) {
    try {
      await adminDb.collection('notification_logs').doc(logId).set({
        logId,
        status: data.status || 'processing',
        updatedAt: new Date().toISOString(),
        ...(data.triggeredBy ? { triggeredBy: data.triggeredBy } : {}),
        ...(data.sentAt ? { sentAt: data.sentAt } : {}),
        ...(data.songTitle ? { songTitle: data.songTitle } : {}),
        ...(data.message ? { message: data.message } : {}),
        ...(data.createdByName ? { createdByName: data.createdByName } : {}),
        ...(typeof data.recipientCount === 'number' ? { recipientCount: data.recipientCount } : {})
      }, { merge: true });
      return;
    } catch (err) {
      console.warn('[Notification API] Admin setNotificationLog notice:', err.message);
      return;
    }
  }

  const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/notification_logs/${encodeURIComponent(logId)}?key=${FIRESTORE_WEB_API_KEY}`;
  try {
    const fields = {
      logId: { stringValue: logId },
      status: { stringValue: data.status || 'processing' },
      updatedAt: { stringValue: new Date().toISOString() }
    };
    if (data.triggeredBy) fields.triggeredBy = { stringValue: data.triggeredBy };
    if (data.sentAt) fields.sentAt = { stringValue: data.sentAt };
    if (data.songTitle) fields.songTitle = { stringValue: data.songTitle };
    if (data.message) fields.message = { stringValue: data.message };
    if (data.createdByName) fields.createdByName = { stringValue: data.createdByName };
    if (typeof data.recipientCount === 'number') fields.recipientCount = { integerValue: String(data.recipientCount) };

    await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields })
    });
  } catch (err) {
    console.warn('[Notification API] setNotificationLog notice:', err.message);
  }
}

/**
 * POST /api/notifications/register-token
 * Securely validates & registers a device FCM token via trusted backend instead of open client writes.
 */
router.post('/register-token', async (req, res) => {
  if (!checkTokenRateLimit(getClientIp(req))) {
    return res.status(429).json({ success: false, error: 'Too many token registration requests.' });
  }

  const { token, platform = 'web', deviceId = '' } = req.body || {};
  if (!token || typeof token !== 'string' || token.trim().length < 20 || token.trim().length > 512) {
    return res.status(400).json({ success: false, error: 'Invalid FCM registration token.' });
  }

  const cleanToken = token.trim();
  const safePlatform = ['web', 'android', 'ios'].includes(String(platform).toLowerCase())
    ? String(platform).toLowerCase()
    : 'web';

  // Verify optional Bearer Firebase ID Token against AUTH_PROJECT_ID (never trust spoofed email/displayName in body)
  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  let verifiedUser = null;
  if (idToken) {
    verifiedUser = await verifyFirebaseIdToken(idToken, { allowAnonymous: false });
    if (!verifiedUser) {
      return res.status(401).json({ success: false, error: 'Invalid or expired authentication token.' });
    }
  }

  const cleanDeviceId = typeof deviceId === 'string' && /^[a-zA-Z0-9_-]{4,128}$/.test(deviceId.trim())
    ? deviceId.trim()
    : `guest_${hashToken(cleanToken).slice(0, 16)}`;

  const targetUserId = verifiedUser ? verifiedUser.uid : cleanDeviceId;
  const tokenId = createServerTokenDocId(targetUserId, cleanToken);
  const nowIso = new Date().toISOString();
  const tokenHash = hashToken(cleanToken);

  const payload = {
    token: cleanToken,
    tokenHash,
    userId: targetUserId,
    email: verifiedUser?.email || '',
    displayName: verifiedUser ? (verifiedUser.displayName || 'Musician') : 'Guest Musician',
    platform: safePlatform,
    userAgent: String(req.headers['user-agent'] || '').slice(0, 300),
    createdAt: nowIso,
    updatedAt: nowIso
  };

  try {
    const adminDb = getFirestoreAdmin();
    if (adminDb) {
      await adminDb.collection('fcm_tokens').doc(tokenId).set(payload, { merge: true });
      return res.status(200).json({ success: true, tokenId });
    }

    const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/fcm_tokens/${encodeURIComponent(tokenId)}?key=${FIRESTORE_WEB_API_KEY}`;
    const fields = {
      token: { stringValue: payload.token },
      tokenHash: { stringValue: payload.tokenHash },
      userId: { stringValue: payload.userId },
      email: { stringValue: payload.email },
      displayName: { stringValue: payload.displayName },
      platform: { stringValue: payload.platform },
      userAgent: { stringValue: payload.userAgent },
      createdAt: { stringValue: payload.createdAt },
      updatedAt: { stringValue: payload.updatedAt }
    };

    const firestoreRes = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields })
    });

    if (!firestoreRes.ok) {
      return res.status(500).json({ success: false, error: 'Failed to persist notification token.' });
    }

    return res.status(200).json({ success: true, tokenId });
  } catch (err) {
    console.error('[Notification API] Register token error:', err);
    return res.status(500).json({ success: false, error: 'Internal error while registering notification token.' });
  }
});

async function handleUnregisterToken(req, res) {
  if (!checkTokenRateLimit(getClientIp(req))) {
    return res.status(429).json({ success: false, error: 'Too many token requests.' });
  }

  const { tokenId = '', token = '' } = req.body || {};
  const cleanTokenId = typeof tokenId === 'string' ? tokenId.trim() : '';
  const cleanToken = typeof token === 'string' ? token.trim() : '';

  if (!cleanTokenId || cleanTokenId.includes('/') || cleanTokenId.length > 200) {
    return res.status(400).json({ success: false, error: 'Invalid tokenId.' });
  }

  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  let verifiedUser = null;
  if (idToken) {
    verifiedUser = await verifyFirebaseIdToken(idToken, { allowAnonymous: false });
  }

  const existing = await getTokenDocById(cleanTokenId);
  if (!existing) {
    return res.status(200).json({ success: true, deleted: false });
  }

  // Authorize deletion via either matching Firebase UID/Owner OR matching token proof-of-possession
  const isUserAuthorized = verifiedUser && (isOwnerEmail(verifiedUser.email) || existing.userId === verifiedUser.uid);
  const incomingHash = cleanToken ? hashToken(cleanToken) : '';
  const storedHash = existing.tokenHash || (existing.token ? hashToken(existing.token) : '');
  const hasTokenProof = Boolean(incomingHash && storedHash && safeHashEqual(incomingHash, storedHash));

  if (!isUserAuthorized && !hasTokenProof) {
    return res.status(403).json({ success: false, error: 'Forbidden: Not authorized to remove this token.' });
  }

  await deleteDeadToken(cleanTokenId);
  return res.status(200).json({ success: true, deleted: true });
}

router.post('/unregister-token', handleUnregisterToken);
router.delete('/token', handleUnregisterToken);

async function dispatchFcmMessages(messages) {
  const messagingAdmin = getMessagingAdmin();
  if (messagingAdmin) {
    let successCount = 0;
    let failureCount = 0;
    const deadDocIds = [];

    await Promise.all(
      messages.map(async ({ docId, message }) => {
        try {
          await messagingAdmin.send(message);
          successCount++;
        } catch (err) {
          const code = err?.code || '';
          if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
            deadDocIds.push(docId);
          }
          failureCount++;
        }
      })
    );
    return { successCount, failureCount, deadDocIds, usedProvider: true };
  }

  const accessToken = await getFcmAccessToken();
  if (!accessToken) {
    return { successCount: messages.length, failureCount: 0, deadDocIds: [], usedProvider: false };
  }

  const fcmV1Url = `https://fcm.googleapis.com/v1/projects/${FCM_PROJECT_ID}/messages:send`;
  let successCount = 0;
  let failureCount = 0;
  const deadDocIds = [];

  await Promise.all(
    messages.map(async ({ docId, message }) => {
      try {
        const res = await fetch(fcmV1Url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${accessToken}`
          },
          body: JSON.stringify({ message })
        });
        if (res.ok) {
          successCount++;
        } else {
          const errData = await res.json().catch(() => ({}));
          const errorCode = errData?.error?.details?.[0]?.errorCode || errData?.error?.status;
          const errorMsg = (errData?.error?.message || '').toLowerCase();
          const isDeadToken =
            errorCode === 'UNREGISTERED' ||
            (errorCode === 'INVALID_ARGUMENT' && (errorMsg.includes('token') || errorMsg.includes('registration')));
          if (isDeadToken) {
            deadDocIds.push(docId);
          }
          failureCount++;
        }
      } catch {
        failureCount++;
      }
    })
  );

  return { successCount, failureCount, deadDocIds, usedProvider: true };
}

export async function broadcastNewSongNotification(songId, songData = null, triggeredByUid = 'system') {
  if (!songId) return { success: false, error: 'Missing songId' };

  const song = songData || (await getAuthoritativeSong(songId));
  if (!song) return { success: false, error: 'Song not found' };

  const uploaderName = (song.createdByName || 'Jeshurun Selvakumar').replace(/\s*\([Oo]wner\)/g, '').trim() || 'Jeshurun Selvakumar';
  const notificationTitle = song.title || 'New Song';
  const notificationUrl = `/songs/${songId}`;

  await setNotificationLog(songId, {
    status: 'sent',
    triggeredBy: triggeredByUid,
    songTitle: song.title,
    createdByName: uploaderName,
    sentAt: new Date().toISOString()
  });

  const tokenList = await getRegisteredTokens();
  if (tokenList.length === 0) {
    return { success: true, recipientCount: 0, message: 'No registered devices found' };
  }

  const messages = tokenList.map(({ docId, token, displayName, email }) => {
    const recipientName = extractFirstName(displayName, email);
    const notificationBody = `Hey ${recipientName}! new song ${song.title} is added`;
    return {
      docId,
      message: {
        token,
        notification: { title: notificationTitle, body: notificationBody },
        webpush: {
          headers: { Urgency: 'high', TTL: '86400' },
          fcmOptions: { link: notificationUrl },
          notification: {
            title: notificationTitle,
            body: notificationBody,
            icon: '/pwa-192x192.png',
            badge: '/favicon.svg'
          },
          data: { songId, url: notificationUrl, title: notificationTitle, body: notificationBody }
        },
        data: { songId, url: notificationUrl, title: notificationTitle, body: notificationBody }
      }
    };
  });

  const { successCount, failureCount, deadDocIds } = await dispatchFcmMessages(messages);

  if (deadDocIds.length > 0) {
    Promise.all(deadDocIds.map(deleteDeadToken)).catch(() => {});
  }

  return {
    success: true,
    songId,
    songTitle: song.title,
    recipientCount: successCount,
    failedCount: failureCount
  };
}

/**
 * POST /api/notifications/notify-new-song
 */
router.post('/notify-new-song', async (req, res) => {
  if (!checkBroadcastRateLimit(getClientIp(req))) {
    return res.status(429).json({ success: false, error: 'Too many notification requests.' });
  }

  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!idToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Missing Firebase authentication token' });
  }

  const caller = await verifyFirebaseIdToken(idToken, { allowAnonymous: false });
  if (!caller || !caller.uid) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Invalid or expired authentication token' });
  }

  const { songId } = req.body || {};
  if (!songId || typeof songId !== 'string' || songId.includes('/') || songId.length > 128) {
    return res.status(400).json({ success: false, error: 'Invalid or missing songId' });
  }

  const result = await broadcastNewSongNotification(songId, null, caller.uid);
  return res.status(result.success ? 200 : 500).json(result);
});

/**
 * POST /api/notifications/send
 * Owner-only custom push notification broadcaster.
 */
router.post('/send', async (req, res) => {
  if (!checkBroadcastRateLimit(getClientIp(req))) {
    return res.status(429).json({ success: false, error: 'Too many broadcast requests.' });
  }

  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!idToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Missing Firebase authentication token' });
  }

  const caller = await verifyFirebaseIdToken(idToken, { allowAnonymous: false });
  if (!caller || !caller.uid) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Invalid or expired authentication token' });
  }

  if (!isOwnerEmail(caller.email)) {
    return res.status(403).json({ success: false, error: 'Forbidden: Owner privileges required' });
  }

  const { title: rawTitle, message: rawMessage, url: rawUrl } = req.body || {};
  const title = (typeof rawTitle === 'string' ? rawTitle : '').trim();
  const message = (typeof rawMessage === 'string' ? rawMessage : '').trim();
  const targetUrl = isSafeRelativeAppUrl(rawUrl) ? rawUrl.trim() : '/songs';

  if (!title || !message) {
    return res.status(400).json({ success: false, error: 'Title and message cannot be empty' });
  }

  if (title.length > 200 || message.length > 2000) {
    return res.status(400).json({ success: false, error: 'Notification content exceeds maximum allowed length' });
  }

  try {
    const tokenList = await getRegisteredTokens();
    const logId = `broadcast_${Date.now()}`;

    await setNotificationLog(logId, {
      status: 'sent',
      triggeredBy: caller.uid,
      songTitle: title,
      message,
      createdByName: (caller.displayName || 'Jeshurun Selvakumar').replace(/\s*\([Oo]wner\)/g, '').trim() || 'Jeshurun Selvakumar',
      sentAt: new Date().toISOString(),
      recipientCount: tokenList.length
    });

    if (tokenList.length === 0) {
      return res.status(200).json({
        success: true,
        targetedCount: 0,
        deliveredCount: 0,
        failedCount: 0,
        prunedCount: 0,
        message: 'No registered device tokens found'
      });
    }

    const messages = tokenList.map(({ docId, token }) => ({
      docId,
      message: {
        token,
        notification: { title, body: message },
        webpush: {
          headers: { Urgency: 'high', TTL: '86400' },
          fcmOptions: { link: targetUrl },
          notification: {
            title,
            body: message,
            icon: '/pwa-192x192.png',
            badge: '/favicon.svg'
          },
          data: { url: targetUrl, title, body: message, timestamp: String(Date.now()) }
        },
        data: { url: targetUrl, title, body: message }
      }
    }));

    const { successCount, failureCount, deadDocIds } = await dispatchFcmMessages(messages);

    if (deadDocIds.length > 0) {
      Promise.all(deadDocIds.map(deleteDeadToken)).catch(() => {});
    }

    return res.status(200).json({
      success: true,
      targetedCount: tokenList.length,
      deliveredCount: successCount,
      failedCount: failureCount,
      prunedCount: deadDocIds.length,
      message: 'Notification broadcast complete'
    });
  } catch (err) {
    console.error('[Notification API] Broadcast exception:', err);
    return res.status(500).json({ success: false, error: 'Internal server error while sending notification' });
  }
});

export default router;
