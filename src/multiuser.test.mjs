import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.mjs';

class FakeD1 {
  constructor() {
    this.sessions = new Map();
    this.projects = [
      { owner: 'google-sub-a', script_id: 'script-a', title: 'A private project', updated: 2 },
      { owner: 'google-sub-b', script_id: 'script-b', title: 'B private project', updated: 1 }
    ];
    this.backups = [
      { id: 'backup-b', owner: 'google-sub-b', script_id: 'script-b', created: 1, chunks: 1 }
    ];
    this.backupChunks = [
      { backup_id: 'backup-b', part: 0, data: '[{"name":"appsscript","type":"JSON","source":"{}"}]' }
    ];
    this.rates = new Map();
  }
  prepare(sql) {
    const db = this;
    let args = [];
    const stmt = {
      bind(...values) { args = values; return stmt; },
      async first() {
        if (sql.includes('INSERT INTO rate_limits')) {
          const [key, windowStart, expires] = args;
          const old = db.rates.get(key);
          const count = old && old.window_start === windowStart ? old.count + 1 : 1;
          db.rates.set(key, { window_start: windowStart, count, expires });
          return { count };
        }
        if (sql.includes('FROM sessions WHERE id=?')) {
          const [id, expires] = args;
          const row = db.sessions.get(id);
          return row && row.expires > expires ? { ...row } : null;
        }
        if (sql.includes('FROM backups WHERE id=? AND owner=? AND script_id=?')) {
          const [id, owner, scriptId] = args;
          const row = db.backups.find(x => x.id === id && x.owner === owner && x.script_id === scriptId);
          return row ? { chunks: row.chunks } : null;
        }
        return null;
      },
      async all() {
        if (sql.includes('FROM projects WHERE owner=?')) {
          const [owner] = args;
          return { results: db.projects.filter(x => x.owner === owner).map(({script_id,title}) => ({script_id,title})) };
        }
        if (sql.includes('FROM backups WHERE owner=? AND script_id=?')) {
          const [owner, scriptId] = args;
          return { results: db.backups.filter(x => x.owner === owner && x.script_id === scriptId).map(({id,created}) => ({id,created})) };
        }
        if (sql.includes('FROM backup_chunks WHERE backup_id=?')) {
          const [backupId] = args;
          return { results: db.backupChunks.filter(x => x.backup_id === backupId).sort((a,b) => a.part-b.part).map(x => ({data:x.data})) };
        }
        return { results: [] };
      },
      async run() {
        if (sql.includes('INSERT INTO sessions VALUES')) {
          const [id, owner, token, expires] = args;
          db.sessions.set(id, { id, owner, token, expires });
        } else if (sql.includes('DELETE FROM sessions WHERE expires<=?')) {
          const [now] = args;
          for (const [id, row] of db.sessions) if (row.expires <= now) db.sessions.delete(id);
        } else if (sql.includes('DELETE FROM sessions WHERE id=?')) {
          db.sessions.delete(args[0]);
        } else if (sql.includes('DELETE FROM rate_limits')) {
          const [now] = args;
          for (const [key, row] of db.rates) if (row.expires < now) db.rates.delete(key);
        }
        return { success: true };
      }
    };
    return stmt;
  }
  async batch(statements) {
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  }
}

const env = db => ({
  DB: db,
  BASE_URL: 'https://gas-studio.test',
  SESSION_SECRET: 'test-only-session-secret-that-is-long-enough-123456',
  GOOGLE_CLIENT_ID: 'test-client-id',
  GOOGLE_CLIENT_SECRET: 'test-client-secret',
  ASSETS: { fetch: async () => new Response('assets') }
});

async function signIn(instance, user, ip) {
  const login = await worker.fetch(new Request('https://gas-studio.test/auth/login', {
    headers: { 'CF-Connecting-IP': ip }
  }), instance);
  assert.equal(login.status, 302);
  const auth = new URL(login.headers.get('Location'));
  const oauthCookie = login.headers.getSetCookie().find(x => x.startsWith('gas_oauth=')).split(';')[0];
  const callback = await worker.fetch(new Request(
    'https://gas-studio.test/auth/callback?code=code-' + user + '&state=' + encodeURIComponent(auth.searchParams.get('state')),
    { headers: { Cookie: oauthCookie, 'CF-Connecting-IP': ip } }
  ), instance);
  assert.equal(callback.status, 302);
  const sessionCookie = callback.headers.getSetCookie().find(x => x.startsWith('gas_session=')).split(';')[0];
  return sessionCookie;
}

async function api(instance, cookie, path, method = 'GET') {
  return worker.fetch(new Request('https://gas-studio.test' + path, {
    method,
    headers: {
      Cookie: cookie,
      Origin: 'https://gas-studio.test',
      'x-gas-studio': '1',
      'CF-Connecting-IP': cookie.includes('session-a') ? '192.0.2.10' : '192.0.2.11'
    }
  }), instance);
}

test('multi-user sessions, project lists, backups and logout stay isolated', async t => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname === 'oauth2.googleapis.com') {
      const code = new URLSearchParams(init.body).get('code');
      const user = code?.replace('code-', '');
      return Response.json({
        access_token: 'access-' + user,
        refresh_token: 'refresh-' + user,
        expires_in: 3600,
        scope: 'openid email https://www.googleapis.com/auth/script.projects https://www.googleapis.com/auth/script.deployments'
      });
    }
    if (url.hostname === 'openidconnect.googleapis.com') {
      const user = String(init.headers?.Authorization || '').replace('Bearer access-', '');
      return Response.json({ sub: 'google-sub-' + user, email: user + '@example.test', email_verified: true });
    }
    throw new Error('Unexpected external request: ' + url.href);
  };

  try {
    const db = new FakeD1();
    const instance = env(db);
    const cookieA = await signIn(instance, 'a', '192.0.2.10');
    const cookieB = await signIn(instance, 'b', '192.0.2.11');

    await t.test('each account receives a separate authenticated session and draft namespace', async () => {
      const [a, b] = await Promise.all([
        api(instance, cookieA, '/api/session'),
        api(instance, cookieB, '/api/session')
      ]);
      const da = await a.json(), dbb = await b.json();
      assert.equal(da.connected, true);
      assert.equal(dbb.connected, true);
      assert.equal(da.email, 'a@example.test');
      assert.equal(dbb.email, 'b@example.test');
      assert.notEqual(da.draftKey, dbb.draftKey);
    });

    await t.test('saved project lists are scoped to the signed-in Google subject', async () => {
      const [a, b] = await Promise.all([
        api(instance, cookieA, '/api/projects'),
        api(instance, cookieB, '/api/projects')
      ]);
      assert.deepEqual(await a.json(), [{ script_id: 'script-a', title: 'A private project' }]);
      assert.deepEqual(await b.json(), [{ script_id: 'script-b', title: 'B private project' }]);
    });

    await t.test('a user cannot enumerate or retrieve another account backup', async () => {
      const denied = await api(instance, cookieA, '/api/projects/script-b/backups/backup-b');
      assert.equal(denied.status, 404);
      const allowed = await api(instance, cookieB, '/api/projects/script-b/backups/backup-b');
      assert.equal(allowed.status, 200);
      assert.deepEqual(await allowed.json(), { files: [{ name: 'appsscript', type: 'JSON', source: '{}' }] });
    });

    await t.test('cross-origin state-changing requests are rejected', async () => { const response = await worker.fetch(new Request('https://gas-studio.test/api/logout', { method: 'POST', headers: { Cookie: cookieA, Origin: 'https://attacker.test', 'x-gas-studio': '1', 'CF-Connecting-IP': '192.0.2.10' } }), instance); assert.equal(response.status, 403); });

    await t.test('logging out one account does not revoke another account session', async () => {
      const logout = await api(instance, cookieA, '/api/logout', 'POST');
      assert.equal(logout.status, 200);
      const [a, b] = await Promise.all([
        api(instance, cookieA, '/api/session'),
        api(instance, cookieB, '/api/session')
      ]);
      assert.equal((await a.json()).connected, false);
      assert.equal((await b.json()).connected, true);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('API throttling is isolated per signed-in session', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname === 'oauth2.googleapis.com') {
      const user = new URLSearchParams(init.body).get('code')?.replace('code-', '');
      return Response.json({ access_token: 'access-' + user, refresh_token: 'refresh-' + user, expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/script.projects https://www.googleapis.com/auth/script.deployments' });
    }
    if (url.hostname === 'openidconnect.googleapis.com') {
      const user = String(init.headers?.Authorization || '').replace('Bearer access-', '');
      return Response.json({ sub: 'google-sub-' + user, email: user + '@example.test', email_verified: true });
    }
    throw new Error('Unexpected external request: ' + url.href);
  };
  try {
    const instance = env(new FakeD1());
    const cookieA = await signIn(instance, 'a', '192.0.2.20');
    const cookieB = await signIn(instance, 'b', '192.0.2.21');
    let last;
    for (let i = 0; i < 120; i++) last = await api(instance, cookieA, '/api/session');
    assert.equal(last.status, 200);
    const limited = await api(instance, cookieA, '/api/session');
    assert.equal(limited.status, 429);
    const otherUser = await api(instance, cookieB, '/api/session');
    assert.equal(otherUser.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
