/* DIH: the optional DIH server (offline mailbox) and background notifications (Web Push). See README. */
(() => {
  'use strict';
  const D = (window.DIH = window.DIH || {});
  const SERVER = String(window.DIH_SERVER || '').replace(/\/$/, ''); // set in js/config.js
  const mail = !!SERVER && !!(window.crypto && crypto.subtle);
  const ok = mail && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  const te = s => new TextEncoder().encode(s);
  const u8 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const b64 = b => { const u = new Uint8Array(b); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); };

  // Every server request is signed with this profile's own key, so nobody can read or fill another mailbox.
  const cached = {};
  const sign = async (priv, text) => {
    if (!cached[priv.d]) { const { key_ops, ext, ...j } = priv; cached[priv.d] = crypto.subtle.importKey('jwk', j, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']); }
    return b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await cached[priv.d], te(text)));
  };
  const call = async (s, route, body) => {
    const ts = Date.now(), { code, keys } = s.me;
    const a = { id: code, pub: keys.pub, ts, sig: await sign(keys.priv, code + '|' + ts + '|' + route) };
    const r = await fetch(SERVER + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, a }) });
    if (!r.ok) {
      let m = 'Server error ' + r.status;
      try { m = (await r.json()).error || m; } catch { /* no details */ }
      const e = new Error(m); e.status = r.status; throw e;
    }
    return r.json();
  };

  // Leaves an encrypted packet in a friend's mailbox; the server also wakes their phone.
  const put = (s, to, mid, p) => call(s, '/put', { to, mid, data: JSON.stringify({ iv: b64(p.iv), box: b64(p.box) }) });

  // Fetches waiting packets, hands each to the app's normal receive path, then clears them from the server.
  let busy = false;
  const pull = async (s, feed) => {
    if (!mail || busy || !(s.me && s.me.in && s.me.keys && s.me.code)) return;
    busy = true;
    try {
      for (let more = true; more;) {
        const r = await call(s, '/get', {});
        more = r.more && r.items.length > 0;
        await Promise.all(r.items.map(x => { const p = JSON.parse(x.data); return feed(x.from, { iv: u8(p.iv), box: u8(p.box) }); }));
        if (r.items.length) await call(s, '/ack', { mids: r.items.map(x => x.mid) });
      }
    } catch { /* offline or server down: try again later */ } finally { busy = false; }
  };

  const tx = (store, mode, fn) => new Promise((res, rej) => {
    const r = indexedDB.open('dih-push', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('inbox', { autoIncrement: true }); };
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const db = r.result, t = db.transaction(store, mode), out = fn(t.objectStore(store));
      t.oncomplete = () => { db.close(); res(out && out.result); };
      t.onerror = () => rej(t.error);
    };
  });

  // Asks for permission, subscribes this device and tells the server where to wake it.
  const enable = async s => {
    if (!ok) throw new Error('Background notifications need the DIH server (see README).');
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this site.');
    const reg = await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { key } = await (await fetch(SERVER + '/key')).json();
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(key) });
    }
    await call(s, '/sub', { sub: sub.toJSON() });
    return sub.toJSON();
  };

  // Copies what the service worker needs to read a pushed message (it cannot see localStorage).
  const sync = s => ok && s.me && s.me.keys && tx('kv', 'readwrite', st => st.put({
    priv: s.me.keys.priv, on: s.set.notify, pre: s.set.preview,
    friends: s.friends.filter(f => f.pub && !f.blocked).map(f => ({
      id: f.id, pub: f.pub, name: f.name, mute: !!(s.chats.find(c => c.members[0] === f.id) || {}).muted,
    })),
  }, 'k')).catch(() => {});

  // Packets the service worker received while the app was closed.
  const drain = () => (ok
    ? tx('inbox', 'readwrite', st => { const r = st.getAll(); st.clear(); return r; }).then(a => a || []).catch(() => [])
    : Promise.resolve([]));

  D.push = { ok, mail, enable, put, pull, sync, drain, call };
})();
