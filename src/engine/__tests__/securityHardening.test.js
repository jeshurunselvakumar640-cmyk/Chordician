import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import app from '../../../server/app.js';
import {
  AUTH_PROJECT_ID,
  FIRESTORE_PROJECT_ID,
  hasFirestoreAdmin,
  getFirestoreAdmin,
  verifyFirebaseIdToken,
  getServiceAccountForProject
} from '../../../server/services/firebaseAdmin.js';
import {
  isDesktopTauriRuntime,
  getApiBaseUrl,
  resolveApiUrl
} from '../../utils/apiClient.js';

function startTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`
      });
    });
  });
}

function makeFakeJwt(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return `${header}.${body}.fakesig`;
}

test('Dual-project separation: Auth and Firestore use distinct project IDs and reject mismatched credentials', async () => {
  assert.equal(AUTH_PROJECT_ID, 'authentication-2708d');
  assert.equal(FIRESTORE_PROJECT_ID, 'pianonotes-1bd94');
  assert.notEqual(AUTH_PROJECT_ID, FIRESTORE_PROJECT_ID);

  process.env.__TEST_WRONG_SA = JSON.stringify({
    project_id: 'notespiano',
    client_email: 'wrong@notespiano.iam.gserviceaccount.com',
    private_key: 'fake-key'
  });
  process.env.__TEST_RIGHT_SA = JSON.stringify({
    project_id: FIRESTORE_PROJECT_ID,
    client_email: 'ok@pianonotes-1bd94.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n'
  });
  try {
    const saWrong = getServiceAccountForProject(FIRESTORE_PROJECT_ID, ['__TEST_WRONG_SA']);
    assert.equal(saWrong, null);

    // Primary FIREBASE_SERVICE_ACCOUNT & fallback FIRESTORE_SERVICE_ACCOUNT support
    const saPrimary = getServiceAccountForProject(FIRESTORE_PROJECT_ID, ['__TEST_RIGHT_SA', '__TEST_MISSING']);
    assert.equal(saPrimary?.project_id, FIRESTORE_PROJECT_ID);

    const saFallback = getServiceAccountForProject(FIRESTORE_PROJECT_ID, ['__TEST_MISSING', '__TEST_RIGHT_SA']);
    assert.equal(saFallback?.project_id, FIRESTORE_PROJECT_ID);
  } finally {
    delete process.env.__TEST_WRONG_SA;
    delete process.env.__TEST_RIGHT_SA;
  }

  // Verify local .env FIREBASE_SERVICE_ACCOUNT is recognized by backend Admin SDK
  assert.equal(hasFirestoreAdmin(), true);

  // Rejects token minted for wrong audience
  const wrongAudToken = makeFakeJwt({
    aud: FIRESTORE_PROJECT_ID,
    iss: `https://securetoken.google.com/${FIRESTORE_PROJECT_ID}`,
    user_id: 'u1',
    sub: 'u1',
    exp: Math.floor(Date.now() / 1000) + 3600
  });
  assert.equal(await verifyFirebaseIdToken(wrongAudToken), null);

  // Rejects anonymous Firebase token for song write actions
  const anonToken = makeFakeJwt({
    aud: AUTH_PROJECT_ID,
    iss: `https://securetoken.google.com/${AUTH_PROJECT_ID}`,
    user_id: 'anon123',
    sub: 'anon123',
    firebase: { sign_in_provider: 'anonymous' },
    exp: Math.floor(Date.now() / 1000) + 3600
  });
  assert.equal(await verifyFirebaseIdToken(anonToken, { allowAnonymous: false }), null);
});

test('Firestore security rules enforce read-only client songs, locked fcm_tokens, and default deny', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  assert.match(rules, /match\s+\/songs\/\{songId\}\s*\{[^}]*allow\s+read:\s+if\s+true;[^}]*allow\s+create,\s*update,\s*delete:\s+if\s+false;/s);
  assert.match(rules, /match\s+\/fcm_tokens\/\{tokenId\}\s*\{[^}]*allow\s+read,\s*write:\s+if\s+false;/s);
  assert.match(rules, /match\s+\/notification_logs\/\{logId\}\s*\{[^}]*allow\s+read,\s*write:\s+if\s+false;/s);
  assert.match(rules, /match\s+\/\{document=\*\*\}\s*\{[^}]*allow\s+read,\s*write:\s+if\s+false;/s);
});

test('API security: protected endpoints reject unauthenticated/forged tokens, validate input, and emit security headers', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');

    const healthJson = await healthRes.json();
    assert.equal(healthJson.authProjectId, 'authentication-2708d');
    assert.equal(healthJson.firestoreProjectId, 'pianonotes-1bd94');
    assert.equal(typeof healthJson.firestoreAdminConfigured, 'boolean');

    // Unauthenticated & forged token checks across song endpoints
    const forgedToken = makeFakeJwt({
      aud: AUTH_PROJECT_ID,
      iss: `https://securetoken.google.com/${AUTH_PROJECT_ID}`,
      user_id: 'attacker',
      email: 'attacker@example.com',
      exp: Math.floor(Date.now() / 1000) + 3600
    });

    for (const [method, endpoint, payload] of [
      ['POST', '/api/songs', { title: 'Test Song' }],
      ['PUT', '/api/songs/song123', { title: 'Test Song' }],
      ['DELETE', '/api/songs/song123', null],
      ['PATCH', '/api/songs/song123/favorite', { favorite: true }],
      ['GET', '/api/user-profile', null],
      ['POST', '/api/user-profile/sync', { displayName: 'Tester' }],
      ['PATCH', '/api/user-profile/data', { favorites: ['song123'] }],
      ['PUT', '/api/communion', { songIds: ['song123'], notes: '' }],
      ['POST', '/api/notifications/notify-new-song', { songId: 'song123' }],
      ['POST', '/api/notifications/send', { title: 'Hi', message: 'Test' }]
    ]) {
      const noAuth = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: payload ? { 'Content-Type': 'application/json' } : {},
        body: payload ? JSON.stringify(payload) : undefined
      });
      assert.equal(noAuth.status, 401, `Expected 401 without auth on ${method} ${endpoint}`);

      const forgedAuth = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: {
          'Authorization': `Bearer ${forgedToken}`,
          ...(payload ? { 'Content-Type': 'application/json' } : {})
        },
        body: payload ? JSON.stringify(payload) : undefined
      });
      assert.equal(forgedAuth.status, 401, `Expected 401 with forged token on ${method} ${endpoint}`);
    }

    // FCM token registration validation
    const badTokenRes = await fetch(`${baseUrl}/api/notifications/register-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'short' })
    });
    assert.equal(badTokenRes.status, 400);

    const forgedTokenReg = await fetch(`${baseUrl}/api/notifications/register-token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${forgedToken}`
      },
      body: JSON.stringify({ token: 'a_valid_length_fcm_token_string_1234567890' })
    });
    assert.equal(forgedTokenReg.status, 401);

    // Contact input validation
    const badContactRes = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(badContactRes.status, 400);
  } finally {
    server.close();
  }
});

test('Desktop Tauri 2 API URL resolution works across web and Tauri origins', () => {
  // Default web/Node context -> relative API URLs preserved
  assert.equal(isDesktopTauriRuntime(), false);
  assert.equal(getApiBaseUrl(), '');
  assert.equal(resolveApiUrl('/api/songs'), '/api/songs');

  // Simulated packaged Tauri 2 desktop WebView context (https://tauri.localhost) -> production backend
  globalThis.window = {
    __TAURI_INTERNALS__: {},
    location: { protocol: 'https:', hostname: 'tauri.localhost', port: '' }
  };
  try {
    assert.equal(isDesktopTauriRuntime(), true);
    assert.equal(getApiBaseUrl(), 'https://chordician.vercel.app');
    assert.equal(resolveApiUrl('/api/songs'), 'https://chordician.vercel.app/api/songs');
    assert.equal(resolveApiUrl('https://example.com/ok'), 'https://example.com/ok');
  } finally {
    delete globalThis.window;
  }

  // Simulated `tauri dev` context (http://localhost:5173) -> keeps relative `/api` for Vite proxy
  globalThis.window = {
    __TAURI_INTERNALS__: {},
    location: { protocol: 'http:', hostname: 'localhost', port: '5173' }
  };
  try {
    assert.equal(isDesktopTauriRuntime(), true);
    assert.equal(getApiBaseUrl(), '');
    assert.equal(resolveApiUrl('/api/songs'), '/api/songs');
  } finally {
    delete globalThis.window;
  }
});

test('Live Firebase Admin SDK reads songs and /communion/default from pianonotes-1bd94 without modifying data', async () => {
  const adminDb = getFirestoreAdmin();
  assert.ok(adminDb, 'Expected Firestore Admin SDK instance for pianonotes-1bd94');

  const songsSnap = await adminDb.collection('songs').limit(2).get();
  assert.ok(songsSnap.size >= 1, 'Expected at least 1 song readable via Admin SDK');

  const { server, baseUrl } = await startTestServer();
  try {
    const commRes = await fetch(`${baseUrl}/api/communion`);
    assert.equal(commRes.status, 200);
    const commJson = await commRes.json();
    assert.equal(commJson.success, true);
    assert.ok(Array.isArray(commJson.data?.songIds));
  } finally {
    server.close();
  }
});

test('Tauri 2 Windows desktop configuration, icons, and least-privilege capabilities are valid', () => {
  const conf = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'src-tauri/tauri.conf.json'), 'utf8'));
  assert.equal(conf.productName, 'Chordician');
  assert.equal(conf.identifier, 'com.chordician.app');
  assert.equal(conf.build?.frontendDist, '../dist');
  assert.equal(conf.build?.devUrl, 'http://localhost:5173');
  assert.ok(Array.isArray(conf.bundle?.targets) && conf.bundle.targets.includes('nsis'));

  const cap = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'src-tauri/capabilities/default.json'), 'utf8'));
  assert.deepEqual(cap.permissions, ['core:default']);

  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src-tauri/icons/icon.ico')), true);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src-tauri/Cargo.toml')), true);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src-tauri/src/main.rs')), true);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src-tauri/src/lib.rs')), true);
});
