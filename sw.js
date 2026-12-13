/* DIH service worker: receives pushes while the app is closed, shows the alert and keeps the message for the app. */
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('dih-push', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('inbox', { autoIncrement: true }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const wait = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const u8 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(clients.claim()));

self.addEventListener('push', e => e.waitUntil((async () => {
  let d = {};
  try { d = e.data.json(); } catch { /* no payload */ }
  const db = await open();
  const st = await wait(db.transaction('kv').objectStore('kv').get('k'));
  const f = st && (st.friends || []).find(x => x.id === d.f);
  let body = 'New message';
  if (d.r) body = 'You have a new friend request'; else if (d.a) body = 'Your friend request was accepted';
  if (f && d.box) {
    try {
      const EC = { name: 'ECDH', namedCurve: 'P-256' };
      const key = await crypto.subtle.deriveKey(
        { name: 'ECDH', public: await crypto.subtle.importKey('raw', u8(f.pub), EC, false, []) },
        await crypto.subtle.importKey('jwk', st.priv, EC, false, ['deriveKey']),
        { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
      const iv = u8(d.iv), box = u8(d.box);
      const p = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, box)));
      if (p.k === 'msg' && p.m && p.m.type === 'text' && st.pre) body = String(p.m.body).slice(0, 120);
      // Keep the still-encrypted packet; the app feeds it through its normal receive path when it opens.
      await wait(db.transaction('inbox', 'readwrite').objectStore('inbox').add({ f: f.id, iv, box }));
    } catch { /* unreadable: show the generic alert */ }
  }
  db.close();
  const cs = await clients.matchAll({ type: 'window', includeUncontrolled: true });
  cs.forEach(c => c.postMessage('drain'));
  if (cs.some(c => c.visibilityState === 'visible')) return;
  const quiet = !!st && (st.on === false || (f && f.mute));
  await self.registration.showNotification(f ? f.name : 'DIH', {
    body, tag: d.f || 'dih', renotify: true, silent: quiet, icon: 'assets/logo.png', badge: 'assets/logo.png',
  });
  // Muted or alerts off: browsers still require a notification, so show it silently and drop it.
  if (quiet) (await self.registration.getNotifications()).forEach(n => n.close());
})()));

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then(cs => (cs[0] ? cs[0].focus() : clients.openWindow('./'))));
});
