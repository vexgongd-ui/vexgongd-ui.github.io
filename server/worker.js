/* DIH server (Cloudflare Workers + D1, free tier): usernames, friend requests, a 24-hour mailbox and the push sender.
 * It holds end-to-end encrypted packets until the friend's app picks them up (24 hours at most, then they are
 * deleted from the server; each phone keeps its own copy) and wakes the friend's phone with Web Push.
 * It cannot read messages. Every request is signed with the sender's DIH key.
 * Setup: bind a D1 database as DB. Secrets/vars: VAPID_JWK (from gen-keys.mjs), VAPID_SUBJECT (mailto:you@example.com),
 * ALLOW_ORIGIN (your site's origin). Tables are created on first use. A cron trigger (see wrangler.toml) cleans up. */
const te = s => new TextEncoder().encode(s);
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; a.forEach(x => { o.set(x, i); i += x.length; }); return o; };
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*notify\.windows\.com)$/;
const TTL = 864e5; // messages and answered requests live on the server for 24 hours

const hkdf = async (salt, ikm, info, len) => new Uint8Array(await crypto.subtle.deriveBits(
  { name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), len * 8));

// RFC 8291 (aes128gcm) payload encryption for one subscription.
const encrypt = async (sub, text) => {
  const EC = { name: 'ECDH', namedCurve: 'P-256' };
  const ua = unb(sub.keys.p256dh), auth = unb(sub.keys.auth);
  const as = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const secret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: await crypto.subtle.importKey('raw', ua, EC, false, []) }, as.privateKey, 256));
  const ikm = await hkdf(auth, secret, cat(te('WebPush: info\0'), ua, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, te('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const nonce = await hkdf(salt, ikm, te('Content-Encoding: nonce\0'), 12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, cek, cat(te(text), new Uint8Array([2]))));
  const head = new Uint8Array(21); head.set(salt); new DataView(head.buffer).setUint32(16, 4096); head[20] = 65;
  return cat(head, asPub, ct);
};

// RFC 8292 VAPID token (ES256).
const jwt = async (aud, jwk, sub) => {
  const h = b64u(te(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const p = b64u(te(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub })));
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return h + '.' + p + '.' + b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te(h + '.' + p)));
};

const ID = /^DIH-[0-9A-F]{16}$/;
const UN = /^[a-z0-9_]{3,20}$/;
const ROUTES = ['/put', '/get', '/ack', '/sub', '/name', '/find', '/freq', '/reqs', '/respond', '/reqack'];
const hostOk = u => { try { const x = new URL(u); return x.protocol === 'https:' && HOSTS.test(x.hostname); } catch { return false; } };

let ready;
const setup = db => ready || (ready = (async () => {
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, pub TEXT NOT NULL, sub TEXT, uname TEXT)'),
    db.prepare('CREATE TABLE IF NOT EXISTS mail(rcpt TEXT, mid TEXT, part INTEGER, n INTEGER, frm TEXT, t INTEGER, data TEXT, PRIMARY KEY(rcpt, mid, part))'),
    db.prepare('CREATE TABLE IF NOT EXISTS reqs(frm TEXT, rcpt TEXT, st TEXT, t INTEGER, PRIMARY KEY(frm, rcpt))'),
  ]);
  try { await db.prepare('ALTER TABLE users ADD COLUMN uname TEXT').run(); } catch { /* column already there */ }
  await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS users_uname ON users(uname)').run();
})().catch(e => { ready = null; throw e; }));

// Deletes everything older than 24 hours. Pending friend requests wait up to 30 days.
const purge = (db, t = Date.now()) => db.batch([
  db.prepare('DELETE FROM mail WHERE t<?').bind(t - TTL),
  db.prepare("DELETE FROM reqs WHERE (st!='pending' AND t<?) OR t<?").bind(t - TTL, t - 30 * TTL),
]);

const verify = async (a, route) => {
  try {
    if (!ID.test(a.id) || Math.abs(Date.now() - a.ts) > 3e5) return false;
    const key = await crypto.subtle.importKey('raw', unb(a.pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb(a.sig), te(a.id + '|' + a.ts + '|' + route));
  } catch { return false; }
};

const wake = async (db, env, jwk, vk, to, sub, data) => {
  try {
    const r = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high',
        Authorization: 'vapid t=' + await jwt(new URL(sub.endpoint).origin, jwk, env.VAPID_SUBJECT || 'mailto:admin@example.com') + ', k=' + vk,
      },
      body: await encrypt(sub, JSON.stringify(data)),
    });
    if (r.status === 404 || r.status === 410) await db.prepare('UPDATE users SET sub=NULL WHERE id=?').bind(to).run();
  } catch { /* push is best effort; the message waits in the mailbox */ }
};

export default {
  async scheduled(event, env, ctx) {
    await setup(env.DB);
    ctx.waitUntil(purge(env.DB));
  },

  async fetch(req, env, ctx) {
    const cors = { 'Access-Control-Allow-Origin': env.ALLOW_ORIGIN || '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET,POST' };
    const out = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const path = new URL(req.url).pathname;
    if (path !== '/key' && (req.method !== 'POST' || !ROUTES.includes(path))) return out({ error: 'not found' }, 404);
    if (!env.VAPID_JWK) return out({ error: 'server not configured' }, 500);
    const jwk = JSON.parse(env.VAPID_JWK);
    const vk = b64u(cat(new Uint8Array([4]), unb(jwk.x), unb(jwk.y)));
    if (path === '/key') return out({ key: vk });

    let b;
    try { b = await req.json(); } catch { return out({ error: 'bad request' }, 400); }
    const db = env.DB;
    await setup(db);
    if (!b || !b.a || !(await verify(b.a, path))) return out({ error: 'unauthorized' }, 401);
    const id = b.a.id;
    const known = await db.prepare('SELECT pub FROM users WHERE id=?').bind(id).first();
    if (known && known.pub !== b.a.pub) return out({ error: 'unauthorized' }, 401);
    if (!known) await db.prepare('INSERT OR IGNORE INTO users(id,pub) VALUES(?,?)').bind(id, b.a.pub).run();

    // Wakes a user's phone with a small, non-secret hint (the app fetches the real content itself).
    const ping = async (to, data) => {
      const u = await db.prepare('SELECT sub FROM users WHERE id=?').bind(to).first();
      if (u && u.sub) ctx.waitUntil(wake(db, env, jwk, vk, to, JSON.parse(u.sub), data));
    };

    if (path === '/sub') {
      const s = b.sub;
      if (!s || !s.keys || !s.keys.p256dh || !s.keys.auth || !hostOk(s.endpoint)) return out({ error: 'bad subscription' }, 400);
      await db.prepare('UPDATE users SET sub=? WHERE id=?').bind(JSON.stringify({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }), id).run();
      return out({ ok: true });
    }

    /* ---------- usernames ---------- */
    if (path === '/name') {
      const u = String(b.name || '').toLowerCase();
      if (!UN.test(u)) return out({ error: 'Usernames are 3 to 20 letters, numbers or underscores.' }, 400);
      try {
        await db.prepare('UPDATE users SET uname=? WHERE id=?').bind(u, id).run();
      } catch {
        return out({ error: 'That username is taken.' }, 409);
      }
      return out({ ok: true, name: u });
    }

    if (path === '/find') {
      const u = String(b.name || '').toLowerCase().replace(/^@/, '');
      if (!UN.test(u)) return out({ error: 'not found' }, 404);
      const r = await db.prepare('SELECT id, pub, uname FROM users WHERE uname=?').bind(u).first();
      if (!r || r.id === id) return out({ error: 'not found' }, 404);
      return out({ user: { id: r.id, pub: r.pub, name: r.uname } });
    }

    /* ---------- friend requests ---------- */
    if (path === '/freq') {
      const to = b.to;
      if (!ID.test(to) || to === id) return out({ error: 'bad request' }, 400);
      const target = await db.prepare('SELECT id FROM users WHERE id=?').bind(to).first();
      if (!target) return out({ error: 'not found' }, 404);
      const t = Date.now();
      const ex = await db.prepare('SELECT st, t FROM reqs WHERE frm=? AND rcpt=?').bind(id, to).first();
      if (ex && ex.st === 'declined' && t - ex.t < TTL) return out({ error: 'Try again later.' }, 429);
      const mine = await db.prepare("SELECT COUNT(*) c FROM reqs WHERE frm=? AND st='pending'").bind(id).first();
      if (mine.c >= 50) return out({ error: 'Too many open requests.' }, 429);
      // If they already asked me, adding them back simply accepts that request.
      const back = await db.prepare("SELECT 1 x FROM reqs WHERE frm=? AND rcpt=? AND st='pending'").bind(to, id).first();
      if (back) {
        await db.prepare("UPDATE reqs SET st='accepted', t=? WHERE frm=? AND rcpt=?").bind(t, to, id).run();
        ping(to, { f: id, a: 1 });
        return out({ ok: true, accepted: true });
      }
      await db.prepare("INSERT OR REPLACE INTO reqs(frm, rcpt, st, t) VALUES(?,?,'pending',?)").bind(id, to, t).run();
      await ping(to, { f: id, r: 1 });
      return out({ ok: true });
    }

    if (path === '/reqs') {
      await purge(db);
      const incoming = (await db.prepare("SELECT r.frm id, u.pub pub, u.uname name, r.t t FROM reqs r JOIN users u ON u.id=r.frm WHERE r.rcpt=? AND r.st='pending' ORDER BY r.t").bind(id).all()).results;
      const updates = (await db.prepare("SELECT r.rcpt id, r.st st, u.pub pub, u.uname name FROM reqs r JOIN users u ON u.id=r.rcpt WHERE r.frm=? AND r.st!='pending'").bind(id).all()).results;
      return out({ incoming, updates });
    }

    if (path === '/respond') {
      const from = b.from;
      if (!ID.test(from)) return out({ error: 'bad request' }, 400);
      const st = b.accept ? 'accepted' : 'declined';
      const r = await db.prepare("UPDATE reqs SET st=?, t=? WHERE frm=? AND rcpt=? AND st='pending'").bind(st, Date.now(), from, id).run();
      if (!r.meta || !r.meta.changes) return out({ error: 'not found' }, 404);
      if (st === 'accepted') {
        ping(from, { f: id, a: 1 });
        const u = await db.prepare('SELECT id, pub, uname name FROM users WHERE id=?').bind(from).first();
        return out({ ok: true, friend: u });
      }
      return out({ ok: true });
    }

    if (path === '/reqack') {
      const ids = Array.isArray(b.ids) ? b.ids.filter(x => ID.test(x)).slice(0, 50) : [];
      if (ids.length) await db.batch(ids.map(x => db.prepare("DELETE FROM reqs WHERE frm=? AND rcpt=? AND st='accepted'").bind(id, x)));
      return out({ ok: true });
    }

    /* ---------- mailbox (24 hours) ---------- */
    if (path === '/put') {
      const { to, mid, data } = b;
      let p;
      try { p = JSON.parse(data); } catch { p = null; }
      if (!ID.test(to) || typeof mid !== 'string' || !mid || mid.length > 40 || typeof data !== 'string' || data.length > 6e6 || !p || typeof p.iv !== 'string' || typeof p.box !== 'string') return out({ error: 'bad request' }, 400);
      const n = await db.prepare('SELECT COUNT(DISTINCT mid) c FROM mail WHERE rcpt=?').bind(to).first();
      if (n.c >= 500) return out({ error: 'mailbox full' }, 429);
      const parts = data.match(/[\s\S]{1,900000}/g), t = Date.now();
      await db.batch([
        db.prepare('DELETE FROM mail WHERE t<?').bind(t - TTL),
        ...parts.map((c, i) => db.prepare('INSERT OR REPLACE INTO mail VALUES(?,?,?,?,?,?,?)').bind(to, mid, i, parts.length, id, t, c)),
      ]);
      await ping(to, data.length < 3000 ? { f: id, iv: p.iv, box: p.box } : { f: id, w: 1 });
      return out({ ok: true });
    }

    if (path === '/get') {
      await purge(db);
      const ids = (await db.prepare('SELECT mid, MIN(t) t FROM mail WHERE rcpt=? GROUP BY mid ORDER BY t LIMIT 6').bind(id).all()).results.map(r => r.mid);
      const more = ids.length > 5;
      const items = [];
      for (const mid of ids.slice(0, 5)) {
        const rows = (await db.prepare('SELECT frm, data FROM mail WHERE rcpt=? AND mid=? ORDER BY part').bind(id, mid).all()).results;
        if (rows.length) items.push({ mid, from: rows[0].frm, data: rows.map(r => r.data).join('') });
      }
      return out({ items, more });
    }

    const mids = Array.isArray(b.mids) ? b.mids.slice(0, 50) : [];
    if (mids.length) await db.batch(mids.map(x => db.prepare('DELETE FROM mail WHERE rcpt=? AND mid=?').bind(id, String(x))));
    return out({ ok: true });
  },
};
