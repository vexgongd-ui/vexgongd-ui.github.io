/* DIH server (Cloudflare Workers + D1, free tier): a mailbox plus the push sender.
 * It holds end-to-end encrypted packets until the friend's app picks them up (24 hours at most) and wakes
 * the friend's phone with Web Push. It cannot read messages. Every request is signed with the sender's DIH key.
 * Setup: bind a D1 database as DB. Secrets/vars: VAPID_JWK (from gen-keys.mjs), VAPID_SUBJECT (mailto:you@example.com),
 * ALLOW_ORIGIN (optional, your site's origin). Tables are created on first use. */
const te = s => new TextEncoder().encode(s);
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; a.forEach(x => { o.set(x, i); i += x.length; }); return o; };
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*notify\.windows\.com)$/;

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
const hostOk = u => { try { const x = new URL(u); return x.protocol === 'https:' && HOSTS.test(x.hostname); } catch { return false; } };
let ready;
const setup = db => ready || (ready = db.batch([
  db.prepare('CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, pub TEXT NOT NULL, sub TEXT)'),
  db.prepare('CREATE TABLE IF NOT EXISTS mail(rcpt TEXT, mid TEXT, part INTEGER, n INTEGER, frm TEXT, t INTEGER, data TEXT, PRIMARY KEY(rcpt, mid, part))'),
  db.prepare('CREATE TABLE IF NOT EXISTS names(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE)'),
  db.prepare('CREATE TABLE IF NOT EXISTS reqs(frm TEXT, rcpt TEXT, ok INTEGER, PRIMARY KEY(frm, rcpt))'),
]));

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
  async scheduled(event, env) {
    await setup(env.DB);
    await env.DB.prepare('DELETE FROM mail WHERE t<?').bind(Date.now() - 864e5).run();
  },
  async fetch(req, env, ctx) {
    const cors = { 'Access-Control-Allow-Origin': env.ALLOW_ORIGIN || '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET,POST' };
    const out = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const jwk = JSON.parse(env.VAPID_JWK);
    const vk = b64u(cat(new Uint8Array([4]), unb(jwk.x), unb(jwk.y)));
    const path = new URL(req.url).pathname;
    if (path === '/key') return out({ key: vk });
    if (req.method !== 'POST' || !['/put', '/get', '/ack', '/sub', '/name', '/request', '/requests', '/answer'].includes(path)) return out({ error: 'not found' }, 404);

    let b;
    try { b = await req.json(); } catch { return out({ error: 'bad request' }, 400); }
    const db = env.DB;
    await setup(db);
    if (!b || !b.a || !(await verify(b.a, path))) return out({ error: 'unauthorized' }, 401);
    const id = b.a.id;
    const known = await db.prepare('SELECT pub FROM users WHERE id=?').bind(id).first();
    if (known && known.pub !== b.a.pub) return out({ error: 'unauthorized' }, 401);
    if (!known) await db.prepare('INSERT OR IGNORE INTO users(id,pub) VALUES(?,?)').bind(id, b.a.pub).run();

    if (path === '/name') {
      const name = String(b.name || '').toLowerCase();
      if (!/^[a-z0-9_]{3,20}$/.test(name)) return out({ error: 'bad name' }, 400);
      try { await db.prepare('INSERT INTO names VALUES(?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name').bind(id, name).run(); }
      catch { return out({ error: 'taken' }, 409); }
      return out({ name });
    }

    if (path === '/request') {
      if (!(await db.prepare('SELECT 1 FROM names WHERE id=?').bind(id).first())) return out({ error: 'claim a name first' }, 403);
      const to = await db.prepare('SELECT u.id, u.sub FROM names n JOIN users u ON u.id=n.id WHERE n.name=?').bind(String(b.name || '').toLowerCase()).first();
      if (!to || to.id === id) return out({ error: 'no such user' }, 404);
      const n = await db.prepare('SELECT COUNT(*) c FROM reqs WHERE rcpt=? AND ok=0').bind(to.id).first();
      if (n.c >= 100) return out({ error: 'too many requests' }, 429);
      const r = await db.prepare('INSERT OR IGNORE INTO reqs VALUES(?,?,0)').bind(id, to.id).run();
      if (r.meta.changes && to.sub) ctx.waitUntil(wake(db, env, jwk, vk, to.id, JSON.parse(to.sub), { r: 1 }));
      return out({ ok: true });
    }

    if (path === '/requests') {
      const list = async (mine, other, ok) => (await db.prepare(`SELECT u.id, u.pub, n.name FROM reqs r JOIN users u ON u.id=r.${other} JOIN names n ON n.id=u.id WHERE r.${mine}=? AND r.ok=?`).bind(id, ok).all()).results;
      return out({ incoming: await list('rcpt', 'frm', 0), accepted: await list('frm', 'rcpt', 1) });
    }

    if (path === '/answer') {
      const other = String(b.other || '');
      if (b.ok) await db.prepare('UPDATE reqs SET ok=1 WHERE frm=? AND rcpt=?').bind(other, id).run();
      else await db.prepare('DELETE FROM reqs WHERE (frm=? AND rcpt=?) OR (frm=? AND rcpt=?)').bind(other, id, id, other).run();
      return out({ ok: true });
    }

    if (path === '/sub') {
      const s = b.sub;
      if (!s || !s.keys || !s.keys.p256dh || !s.keys.auth || !hostOk(s.endpoint)) return out({ error: 'bad subscription' }, 400);
      await db.prepare('UPDATE users SET sub=? WHERE id=?').bind(JSON.stringify({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }), id).run();
      return out({ ok: true });
    }

    if (path === '/put') {
      const { to, mid, data } = b;
      let p;
      try { p = JSON.parse(data); } catch { p = null; }
      if (!ID.test(to) || typeof mid !== 'string' || !mid || mid.length > 40 || typeof data !== 'string' || data.length > 6e6 || !p || typeof p.iv !== 'string' || typeof p.box !== 'string') return out({ error: 'bad request' }, 400);
      const n = await db.prepare('SELECT COUNT(DISTINCT mid) c FROM mail WHERE rcpt=?').bind(to).first();
      if (n.c >= 500) return out({ error: 'mailbox full' }, 429);
      const parts = data.match(/[\s\S]{1,900000}/g), t = Date.now();
      await db.batch([
        db.prepare('DELETE FROM mail WHERE t<?').bind(t - 864e5),
        ...parts.map((c, i) => db.prepare('INSERT OR REPLACE INTO mail VALUES(?,?,?,?,?,?,?)').bind(to, mid, i, parts.length, id, t, c)),
      ]);
      const u = await db.prepare('SELECT sub FROM users WHERE id=?').bind(to).first();
      if (u && u.sub) ctx.waitUntil(wake(db, env, jwk, vk, to, JSON.parse(u.sub), data.length < 3000 ? { f: id, iv: p.iv, box: p.box } : { f: id, w: 1 }));
      return out({ ok: true });
    }

    if (path === '/get') {
      const ids = (await db.prepare('SELECT mid, MIN(t) t FROM mail WHERE rcpt=? AND t>? GROUP BY mid ORDER BY t LIMIT 6').bind(id, Date.now() - 864e5).all()).results.map(r => r.mid);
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
