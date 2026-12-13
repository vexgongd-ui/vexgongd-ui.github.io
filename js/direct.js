/* DIH: direct, end-to-end encrypted messaging between two devices.
 *
 * Each profile owns an ECDH P-256 key pair. The invite code is "<id>.<public key>". Two friends who
 * add each other's codes derive a shared AES-GCM key and talk over a WebRTC data channel (PeerJS).
 * PeerJS's signalling server only introduces the two browsers; message content never touches it.
 * Both people need DIH open: there is no server to hold messages. Anything sent while a friend is
 * offline stays queued on this device and goes out when they connect.
 */
(() => {
  'use strict';
  const D = (window.DIH = window.DIH || {});
  const { useState, useEffect, useRef } = React;

  const EC = { name: 'ECDH', namedCurve: 'P-256' };
  const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
  const unb = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  const identity = async () => {
    const k = await crypto.subtle.generateKey(EC, true, ['deriveKey']);
    return {
      code: 'DIH-' + [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase(),
      keys: {
        priv: await crypto.subtle.exportKey('jwk', k.privateKey),
        pub: b64(await crypto.subtle.exportKey('raw', k.publicKey)),
      },
    };
  };

  const derived = new Map();
  const shared = (priv, pub) => {
    const id = priv.d + '|' + pub;
    if (!derived.has(id)) {
      derived.set(id, (async () =>
        crypto.subtle.deriveKey(
          { name: 'ECDH', public: await crypto.subtle.importKey('raw', unb(pub), EC, false, []) },
          await crypto.subtle.importKey('jwk', priv, EC, false, ['deriveKey']),
          { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
        ))());
    }
    return derived.get(id);
  };

  // Only accept message shapes we know how to show. Videos may be larger (about 3.2 MB squeezed, plus base64).
  const safe = m =>
    m && typeof m.id === 'string' && typeof m.body === 'string' && m.body.length < (/^video:/.test(m.type) ? 5e6 : 3e6) && (
      /^(text|sticker)$/.test(m.type) ||
      (/^(image|gif|draw)$/.test(m.type) && /^(data:image\/|https:\/\/media\d*\.giphy\.com\/)/.test(m.body)) ||
      (/^voice:\d+$/.test(m.type) && m.body.startsWith('data:audio/')) ||
      (/^video:\d+$/.test(m.type) && /^data:video\/(mp4|webm);base64,/.test(m.body))
    );

  const withReact = (reacts, who, e) => {
    const o = { ...(reacts || {}) };
    if (e) o[who] = e; else delete o[who];
    return o;
  };

  function useDirect(db, up, ref, openRef, toast, onIncoming) {
    const [live, setLive] = useState(false);
    const net = useRef({});
    const me = db.me;

    const pal = id => ref.current.friends.find(f => f.id === id && f.pub && !f.blocked);
    const dm = id => ref.current.chats.find(c => c.members[0] === id);
    const change = (id, o) => up(d => ({ ...d, friends: d.friends.map(f => (f.id === id ? { ...f, ...o } : f)) }));
    const inChat = (fid, fn) => up(d => ({ ...d, chats: d.chats.map(c => (c.members[0] === fid ? fn(c) : c)) }));
    const patchMsgs = (fid, fn) => inChat(fid, c => ({ ...c, msgs: c.msgs.map(fn) }));

    // Encrypts and sends one packet. Resolves false when there is no open connection.
    const seal = async (f, data) => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const key = await shared(ref.current.me.keys.priv, f.pub);
      const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(data)));
      return { iv, box };
    };

    const post = async (f, data) => {
      const c = net.current.conns && net.current.conns[f.id];
      if (!c || !c.open) return false;
      try {
        c.send(await seal(f, data));
        return true;
      } catch {
        return false;
      }
    };

    // Friend is offline: leave the (end-to-end encrypted) message in the server mailbox; the server wakes their phone.
    const mail = async (f, data) => {
      if (!D.push || !D.push.mail) return;
      try { await D.push.put(ref.current, f.id, data.m.id, await seal(f, data)); } catch { /* best effort */ }
    };

    // Photos and videos live in the media store; they are turned back into a data URL for the wire.
    const send = async (f, m) => {
      let body;
      try { body = await D.media.resolve(m.body); } catch { return false; }
      const data = { k: 'msg', m: { id: m.id, body, type: m.type, reply: m.reply || undefined } };
      if (await post(f, data)) return true;
      mail(f, data);
      return false;
    };

    // Edits, reactions and read receipts: sent now, or queued until the friend is back.
    const ctl = async (f, data) => {
      if (await post(f, data)) return;
      up(d => ({
        ...d,
        friends: d.friends.map(x => (x.id === f.id ? { ...x, outbox: [...(x.outbox || []), data].slice(-100) } : x)),
      }));
    };

    const receive = async (from, p) => {
      const f = pal(from);
      if (!f) return;
      try {
        const key = await shared(ref.current.me.keys.priv, f.pub);
        const d = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: p.iv }, key, p.box)));

        if (d.k === 'call') net.current.onCall && net.current.onCall(f, d);

        if (d.k === 'hi') {
          const pic = typeof d.pic === 'string' && d.pic.length < 1e6 && /^data:image\/(jpeg|png|gif|webp);base64,/.test(d.pic) ? d.pic : '';
          change(f.id, { name: String(d.name).slice(0, 30), online: true, ...('pic' in d ? { pic } : {}) });
          const chat = dm(f.id);
          if (chat) chat.msgs.filter(m => m.from === 'me' && m.status === 'waiting').forEach(m => send(f, m));
          const queued = f.outbox || [];
          if (queued.length) { change(f.id, { outbox: [] }); queued.forEach(x => post(f, x)); }
        }

        if (d.k === 'ack' && typeof d.id === 'string') {
          patchMsgs(f.id, m => (m.id === d.id && m.status !== 'read' ? { ...m, status: 'delivered' } : m));
        }

        if (d.k === 'read' && Array.isArray(d.ids)) {
          patchMsgs(f.id, m => (m.from === 'me' && d.ids.includes(m.id) ? { ...m, status: 'read' } : m));
        }

        if (d.k === 'edit' && typeof d.id === 'string' && typeof d.body === 'string' && d.body.length < 5000) {
          patchMsgs(f.id, m => (m.id === d.id && m.from === f.id && m.type === 'text' ? { ...m, body: d.body, edited: true } : m));
        }

        if (d.k === 'react' && typeof d.id === 'string' && typeof d.e === 'string' && d.e.length <= 8) {
          patchMsgs(f.id, m => (m.id === d.id ? { ...m, reacts: withReact(m.reacts, f.id, d.e) } : m));
        }

        if (d.k === 'msg' && safe(d.m)) {
          const { id, body, type, reply } = d.m;
          const chat = dm(f.id);
          if (!(chat && chat.msgs.some(m => m.id === id))) {
            const open = !!chat && openRef.current === chat.id;
            const kept = await D.media.keep(type, body);
            const m = {
              id, body: kept, type, from: f.id, t: Date.now(), reacts: {}, status: 'sent', rs: open,
              reply: typeof reply === 'string' ? reply.slice(0, 200) : undefined,
            };
            up(s => {
              const c = s.chats.find(x => x.members[0] === f.id);
              if (c && c.msgs.some(y => y.id === id)) return s;
              return {
                ...s,
                chats: c
                  ? s.chats.map(x => (x === c ? { ...x, unread: open ? 0 : x.unread + 1, msgs: [...x.msgs, m] } : x))
                  : [...s.chats, { id: 'p2p' + f.id, members: [f.id], unread: 1, msgs: [m] }],
              };
            });
            onIncoming(f, chat, open);
            if (open && ref.current.set.receipts) post(f, { k: 'read', ids: [id] });
          }
          post(f, { k: 'ack', id });
        }
      } catch { /* undecryptable or malformed packet: ignore */ }
    };

    // Make sure the profile has a key pair (needs a secure context: https or localhost).
    useEffect(() => {
      if (me && !me.keys && window.crypto && crypto.subtle) {
        identity().then(x => up(s => (s.me && !s.me.keys ? { ...s, me: { ...s.me, ...x } } : s)));
      }
    }, [!me, !(me && me.keys)]);

    // Connection to the signalling server plus one data channel per friend.
    useEffect(() => {
      if (!(me && me.in && me.keys && window.Peer)) return;
      up(s => ({ ...s, friends: s.friends.map(f => ({ ...f, online: false })) }));
      const relay = () => D.push.mail && D.push.ice(ref.current)
        .then(r => D.ice.splice(1, D.ice.length, ...D.config.turn, ...[].concat(r.iceServers || []))).catch(() => {});
      relay();
      const pending = {};
      const peer = new Peer(me.code, { config: { iceServers: D.ice } });
      const conns = (net.current.conns = {});

      const wire = c => {
        c.on('open', () => {
          const f = pal(c.peer);
          if (!f) return c.close();
          conns[c.peer] = c;
          post(f, { k: 'hi', name: ref.current.me.name, pic: ref.current.me.pic || '' });
        });
        c.on('iceStateChanged', st => st === 'failed' && c.close());
        c.on('data', x => receive(c.peer, x));
        c.on('close', () => {
          if (conns[c.peer] === c) {
            delete conns[c.peer];
            change(c.peer, { online: false, seenAt: Date.now() });
          }
        });
      };

      const dial = () => {
        if (peer.destroyed) return;
        if (peer.disconnected) return peer.reconnect();
        if (peer.open) {
          ref.current.friends.forEach(f => {
            if (f.pub && !f.blocked && !(conns[f.id] && conns[f.id].open) && !(Date.now() - pending[f.id] < 20000)) {
              pending[f.id] = Date.now();
              wire(peer.connect(f.id, { reliable: true }));
            }
          });
        }
      };
      net.current.dial = dial;

      peer.on('open', () => { setLive(true); dial(); });
      peer.on('connection', wire);
      peer.on('disconnected', () => setLive(false));
      peer.on('error', e => {
        if (e.type === 'unavailable-id') toast('This profile is already open in another tab or device.');
        if (e.type !== 'peer-unavailable') setLive(false);
      });
      const t = setInterval(dial, 15000);
      // Switching between Wi-Fi and mobile data kills old connections: start fresh.
      const changed = () => {
        relay();
        Object.values(conns).forEach(c => c.close());
        Object.keys(conns).forEach(k => delete conns[k]);
        Object.keys(pending).forEach(k => delete pending[k]);
        setTimeout(dial, 1000);
      };
      addEventListener('online', changed);

      return () => {
        clearInterval(t);
        removeEventListener('online', changed);
        net.current.dial = null;
        net.current.conns = {};
        peer.destroy();
        setLive(false);
      };
    }, [me && me.in, me && me.keys && me.keys.pub]);

    // Dial new friends right away.
    useEffect(() => { net.current.dial && net.current.dial(); }, [db.friends.length]);

    // Tell connected friends when I rename myself.
    useEffect(() => {
      const t = setTimeout(() => {
        Object.keys(net.current.conns || {}).forEach(id => {
          const f = pal(id);
          if (f) post(f, { k: 'hi', name: ref.current.me.name, pic: ref.current.me.pic || '' });
        });
      }, 800);
      return () => clearTimeout(t);
    }, [me && me.name, me && me.pic]);

    return { live, send, ctl, feed: receive, post, onCall: fn => { net.current.onCall = fn; } };
  }

  Object.assign(D, { useDirect, withReact });
})();
