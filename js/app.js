/* DIH: profile setup, friends, settings and the app shell. Loaded last. */
(() => {
  'use strict';
  const D = (window.DIH = window.DIH || {});
  const { useState, useEffect, useRef } = React;
  const h = React.createElement;
  const { I, B, Av, Pick, Sure, Toggle, QR, useLinger, Seg, Themes, Chat, useDirect } = D;
  const { THEMES, TH, uid, time, seed, migrate } = D;

  /* ---------- settings sections ---------- */
  const SEC = {
    account: ['Account', 'User', 'Name, picture, username'],
    privacy: ['Privacy', 'Lock', 'Read receipts, blocked contacts'],
    notifications: ['Notifications', 'Bell', 'Alerts, sound, vibration'],
    appearance: ['Appearance', 'Palette', 'Themes, colors, glass'],
    storage: ['Storage and data', 'Database', 'Export and delete data'],
    about: ['About DIH', 'Info', 'Beta version'],
  };

  const SetList = ({ me, go, out }) => h(React.Fragment, null,
    h('button', { className: 'srow g', onClick: () => go('account') },
      h(Av, { x: me }),
      h('span', { className: 'grow' },
        h('b', { style: { fontSize: 19 } }, me.name),
        h('span', { className: 'mu' }, me.user ? '@' + me.user : 'Profile on this device')),
      h(I, { n: 'ChevronRight' })),
    Object.entries(SEC).map(([k, [l, n, d]]) => h('button', { key: k, className: 'srow', onClick: () => go(k) },
      h('span', { className: 'ic' }, h(I, { n })),
      h('span', { className: 'grow' }, h('b', null, l), h('span', { className: 'mu' }, d)),
      h(I, { n: 'ChevronRight' }))),
    h('button', { className: 'srow', style: { color: '#e5566d' }, onClick: out },
      h('span', { className: 'ic', style: { background: '#e5566d' } }, h(I, { n: 'LogOut' })),
      h('b', { className: 'grow' }, 'Log out')));

  /* ---------- welcome / profile setup ---------- */
  function Auth({ me, done, toast }) {
    const [s, setS] = useState(0), [f, setF] = useState({ name: '', user: '', pic: '' });
    const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
    const finish = p => { setBusy(true); setTimeout(() => done(p), 500); };
    const next = e => {
      e.preventDefault();
      setErr('');
      if (s === 1 && f.name.trim().length < 2) return setErr('Use at least 2 characters.');
      if (s === 3) {
        const u = f.user.trim().toLowerCase();
        if (!/^[a-z0-9_]{3,20}$/.test(u)) return setErr('Pick a username: 3–20 letters, numbers or _.');
        return finish({ ...f, user: u, name: f.name.trim(), in: true });
      }
      setS(s + 1);
    };
    return h('form', { key: s, className: 'center g fromR', onSubmit: next },
      h('div', { className: 'brand big', role: 'img', 'aria-label': 'DIH' }),
      s === 0
        ? h(React.Fragment, null,
            h('p', null, 'Your people. Your conversations.'),
            h('button', { type: 'button', className: 'p', onClick: () => (me ? setErr('This device already has a profile. Log in, or delete it from Settings after logging in.') : setS(1)) }, 'Create profile'),
            h('button', { type: 'button', className: 'g', disabled: busy, onClick: () => (me ? finish({ ...me, in: true }) : setErr('No profile on this device yet. Create one first.')) },
              busy ? 'Opening…' : me ? `Log in as ${me.name}` : 'Log in'),
            h('p', { className: 'mu' }, 'Your profile, keys and messages are stored on this device. There is no account on a server.'))
        : h(React.Fragment, null,
            s === 1 && h('input', { autoFocus: true, placeholder: 'Display name', maxLength: '30', value: f.name, onChange: e => setF({ ...f, name: e.target.value }) }),
            s === 2 && h(Pick, { toast, onPick: pic => setF({ ...f, pic }) },
              h(Av, { x: { name: f.name, pic: f.pic } }), 'Choose a profile picture (optional)'),
            s === 3 && h('input', { autoFocus: true, placeholder: 'Choose a unique username', autoCapitalize: 'none', autoCorrect: 'off', value: f.user, onChange: e => setF({ ...f, user: e.target.value.replace(/[^A-Za-z0-9_]/g, '').slice(0, 20) }) }),
            h('button', { className: 'p' }, busy ? 'Creating…' : s === 3 ? 'Create profile' : 'Continue'),
            h('button', { type: 'button', onClick: () => setS(s - 1) }, 'Back')),
      err && h('p', { role: 'alert', style: { color: '#e5566d' } }, err));
  }

  /* ---------- app ---------- */
  function App() {
    const [db, up] = useState(() => {
      try { return migrate(JSON.parse(localStorage.getItem('dih'))); } catch { return seed(); }
    });
    const [tab, setTab] = useState('chats'), [open, setOpen] = useState(null), [q, setQ] = useState('');
    const [unread, setUnread] = useState(false), [note, setNote] = useState(''), [code, setCode] = useState('');
    const [prof, setProf] = useState(null), [dump, setDump] = useState(''), [sec, setSec] = useState(null);
    const side = useRef('chats'), tt = useRef();
    const ref = useRef(db);
    ref.current = db;
    const openRef = useRef();
    openRef.current = tab === 'chats' ? open : null;
    const s = db.set, me = db.me;
    const dark = s.theme === 'dark' || (s.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);

    const toast = t => { setNote(t); clearTimeout(tt.current); tt.current = setTimeout(() => setNote(''), 3000); };

    const beep = () => {
      try {
        const a = new AudioContext(), o = a.createOscillator();
        o.connect(a.destination); o.start(); o.stop(a.currentTime + 0.1);
        o.onended = () => a.close();
      } catch { /* audio not available */ }
    };

    const incoming = (f, chat, isOpen) => {
      const p = ref.current.set;
      if (!p.notify || (chat && chat.muted)) return;
      if (!isOpen) toast('New message from ' + f.name);
      if (window.DIHNative && (!isOpen || document.hidden)) { try { window.DIHNative.notify(f.name, 'New message'); } catch { /* bridge unavailable */ } }
      if (p.vibrate && navigator.vibrate) navigator.vibrate(80);
      if (p.sound) beep();
    };

    const direct = useDirect(db, up, ref, openRef, toast, incoming);
    const dr = useRef();
    dr.current = direct;
    const social = D.useSocial(db, up, ref, toast);

    /* background notifications: subscribe this device, let the service worker read pushes, pick up what arrived while closed */
    const enablePush = async () => {
      try {
        const sub = await D.push.enable(ref.current);
        up(d => ({ ...d, me: { ...d.me, push: sub } }));
        toast('Background notifications are on.');
      } catch (e) { toast(e.message || 'Could not turn on notifications.'); }
    };

    useEffect(() => {
      if (!(me && me.in && D.push.ok && Notification.permission === 'granted')) return;
      D.push.enable(ref.current)
        .then(sub => up(d => (d.me.push && d.me.push.endpoint === sub.endpoint ? d : { ...d, me: { ...d.me, push: sub } })))
        .catch(() => {});
    }, [me && me.in]);

    const syncKey = JSON.stringify([db.friends.map(f => [f.id, f.pub, f.name, f.blocked]), db.chats.map(c => c.muted), s.notify, s.preview]);
    useEffect(() => { D.push.sync(ref.current); }, [syncKey, me && me.keys]);

    useEffect(() => {
      const drain = () => {
        D.push.drain().then(a => a.forEach(x => dr.current.feed(x.f, { iv: x.iv, box: x.box })));
        D.push.pull(ref.current, dr.current.feed);
      };
      const vis = () => !document.hidden && drain();
      const sw = navigator.serviceWorker;
      drain();
      const t = setInterval(vis, 30000);
      document.addEventListener('visibilitychange', vis);
      sw && sw.addEventListener('message', drain);
      return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); sw && sw.removeEventListener('message', drain); };
    }, []);

    /* save to this device (debounced, flushed when the page is hidden) */
    useEffect(() => {
      const save = () => { try { localStorage.setItem('dih', JSON.stringify(ref.current)); return true; } catch { return false; } };
      const t = setTimeout(() => { if (!save()) toast('Storage is full or blocked. Recent changes are not saved.'); }, 500);
      const flush = () => { clearTimeout(t); save(); };
      const vis = () => document.hidden && flush();
      addEventListener('pagehide', flush);
      document.addEventListener('visibilitychange', vis);
      return () => { clearTimeout(t); removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', vis); };
    }, [db]);

    /* apply theme */
    useEffect(() => {
      const r = document.documentElement;
      s.theme === 'system' ? r.removeAttribute('data-theme') : r.setAttribute('data-theme', s.theme);
      r.style.setProperty('--ac', s.accent);
      r.style.setProperty('--a', s.glass / 100 * 0.62);
      (s.c || THEMES[0].slice(4)).forEach((x, i) => r.style.setProperty('--c' + (i + 2), x));
    }, [s]);

    const friendOf = c => ref.current.friends.find(x => x.id === c.members[0]);
    const editChat = (id, fn) => up(d => ({ ...d, chats: d.chats.map(c => (c.id === id ? fn(c) : c)) }));

    const send = async (id, m) => {
      const c = ref.current.chats.find(x => x.id === id), f = c && friendOf(c);
      if (!f || f.blocked) return toast('You can’t message this contact.');
      // Photos and videos are saved to the media store; the chat keeps only a short reference.
      const body = await D.media.keep(m.type, m.body);
      editChat(id, x => ({ ...x, msgs: [...x.msgs, { ...m, body, status: 'waiting' }] }));
      direct.send(f, m);
    };

    const editMsg = (cid, id, body) => {
      const c = ref.current.chats.find(x => x.id === cid), f = c && friendOf(c);
      editChat(cid, x => ({ ...x, msgs: x.msgs.map(m => (m.id === id ? { ...m, body, edited: true } : m)) }));
      if (f) direct.ctl(f, { k: 'edit', id, body });
    };

    const react = (cid, id, e) => {
      const c = ref.current.chats.find(x => x.id === cid), f = c && friendOf(c);
      editChat(cid, x => ({ ...x, msgs: x.msgs.map(m => (m.id === id ? { ...m, reacts: D.withReact(m.reacts, 'me', e) } : m)) }));
      if (f) direct.ctl(f, { k: 'react', id, e });
    };

    // Called when a chat with unread messages is opened.
    const markRead = c => {
      const f = friendOf(c);
      const ids = c.msgs.filter(m => m.from !== 'me' && !m.rs).map(m => m.id);
      if (!f || !ids.length) return;
      editChat(c.id, x => ({ ...x, msgs: x.msgs.map(m => (ids.includes(m.id) ? { ...m, rs: true } : m)) }));
      if (ref.current.set.receipts) direct.ctl(f, { k: 'read', ids });
    };

    const view = tab === 'settings' ? 'settings' : db.chats.some(c => c.id === open) ? open : null;
    const shown = useLinger(view, 320);
    if (tab !== 'settings') side.current = tab;

    if (!(me && me.in)) {
      return h('div', { className: 'app' },
        h('div', { style: { margin: 'auto', width: '100%' } }, h(Auth, { me, toast, done: p => up(d => ({ ...d, me: p })) })),
        note && h('div', { className: 'toast g' }, note));
    }

    const nameOf = c => { const f = friendOf(c); return f ? f.name : 'Removed friend'; };
    const go = id => { setTab('chats'); setOpen(id); };
    const dm = fid => {
      const c = db.chats.find(x => x.members[0] === fid);
      if (c) return go(c.id);
      const id = uid();
      up(d => ({ ...d, chats: [...d.chats, { id, members: [fid], unread: 0, msgs: [] }] }));
      go(id);
    };
    const friend = (id, o) => up(d => ({ ...d, friends: d.friends.map(f => (f.id === id ? { ...f, ...o } : f)) }));
    const mine = o => up(d => ({ ...d, me: { ...d.me, ...o } }));
    const set = (k, v) => up(d => ({ ...d, set: { ...d.set, [k]: v } }));
    const cust = o => up(d => ({ ...d, set: { ...d.set, tid: 'custom', ...o } }));

    const invite = me.keys ? me.code + '.' + me.keys.pub : '';
    const secure = !!(window.crypto && crypto.subtle);

    const add = () => {
      const [id, pub] = code.trim().split('.');
      if (!/^DIH-[0-9A-F]{16}$/.test(id) || !/^[A-Za-z0-9+/]{87}=$/.test(pub || '')) return toast('Paste your friend’s full invite code.');
      if (id === me.code) return toast('That is your own code.');
      if (db.friends.some(f => f.id === id)) return toast('Already added.');
      up(d => ({ ...d, friends: [...d.friends, { id, pub, name: 'Friend ' + id.slice(4, 8), user: '' }] }));
      setCode('');
      toast('Added. Ask your friend to add your code too.');
    };

    const list = db.chats
      .filter(c => nameOf(c).toLowerCase().includes(q.toLowerCase()) && (!unread || c.unread))
      .sort((a, b) => ((b.msgs.at(-1) || {}).t || 0) - ((a.msgs.at(-1) || {}).t || 0));
    const cur = db.chats.find(c => c.id === shown);
    const found = db.friends.filter(f => f.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => !!b.fav - !!a.fav);
    const nav = t => { setTab(t); setQ(''); setProf(null); setOpen(null); };

    const toggles = a => a.map(x => { const [k, l] = x.split(':'); return h(Toggle, { key: k, label: l, v: s[k], on: v => set(k, v) }); });
    const copy = (text, ok) => navigator.clipboard && navigator.clipboard.writeText(text).then(() => toast(ok), () => toast('Copy was blocked.'));

    return h('div', { className: 'app ' + (open ? 'chat ' : '') + (s.motion ? '' : 'still') },
      h('div', { className: 'shell ' + (open || tab === 'settings' ? 'open' : '') },

        /* ----- left column ----- */
        h('aside', { className: 'side pane g' },
          h('div', { className: 'head row' },
            h('span', { className: 'grow' }, h('span', { className: 'brand', role: 'img', 'aria-label': 'DIH' })),
            h(B, { n: dark ? 'Sun' : 'Moon', label: dark ? 'Switch to light mode' : 'Switch to dark mode', onClick: () => set('theme', dark ? 'light' : 'dark') }),
            h(B, { n: 'Search', label: 'Search', onClick: () => { const el = document.getElementById('find'); el && el.focus(); } }),
            side.current === 'chats' && h(B, { n: 'MessageSquarePlus', label: 'New conversation', className: 'p fab', onClick: () => nav('friends') }),
            h('button', { 'aria-label': 'Profile', onClick: () => nav('settings') }, h(Av, { x: me }))),

          h('div', { className: 'scroll' },
            h('input', { id: 'find', placeholder: tab === 'friends' ? 'Search friends' : 'Search conversations', value: q, onChange: e => setQ(e.target.value) }),

            side.current === 'friends'
              ? h('div', { key: 'f', className: 'list fromR' },
                  !found.length && h('p', { className: 'center mu' }, q ? 'No friends match your search.' : 'No friends yet. Add one with a code below.'),
                  found.map(f => h('div', { key: f.id },
                    h('div', { className: 'row' },
                      h('button', { className: 'item grow', onClick: () => setProf(prof === f.id ? null : f.id) },
                        h(Av, { x: f }),
                        h('span', null, f.name, f.blocked && ' (blocked)', f.online && h('span', { style: { color: '#3ecf8e' } }, ' ●'))),
                      h(B, { n: 'Star', label: 'Favorite', className: f.fav ? 'on' : '', onClick: () => friend(f.id, { fav: !f.fav }) }),
                      h(B, { n: 'MessageCircle', label: 'Message', onClick: () => dm(f.id) })),
                    prof === f.id && h('div', { className: 'row wrap' },
                      h('span', { className: 'mu grow' }, f.user ? '@' + f.user : f.id),
                      h('button', { onClick: () => friend(f.id, { blocked: !f.blocked }) }, f.blocked ? 'Unblock' : 'Block'),
                      h(Sure, { onYes: () => up(d => ({ ...d, friends: d.friends.filter(x => x.id !== f.id) })) }, 'Remove')))),
                  h(D.SocialBox, { social }),
                  h('b', null, 'Add a friend with an invite code'),
                  h('p', { className: 'mu' },
                    !secure ? 'Encryption is unavailable here. Open DIH over HTTPS or on localhost.'
                      : direct.live ? 'Connected. Friends can reach you while DIH is open.'
                      : 'Not connected yet. Check your internet connection.'),
                  secure && h(QR, { text: invite }),
                  h('input', { readOnly: true, 'aria-label': 'My invite code', value: invite, onFocus: e => e.target.select() }),
                  h('button', { className: 'g', disabled: !invite, onClick: () => copy(invite, 'Invite code copied') }, 'Copy my invite code'),
                  h('div', { className: 'row' },
                    h('input', { placeholder: 'Friend’s invite code', value: code, onChange: e => setCode(e.target.value) }),
                    h('button', { className: 'p', onClick: add }, 'Add')),
                  h('p', { className: 'mu' }, 'You both add each other’s code, then keep DIH open.'))

              : h('div', { key: 'c', className: 'list fromL' },
                  h(Seg, { items: [['all', 'All'], ['unread', 'Unread']], v: unread ? 'unread' : 'all', on: k => setUnread(k === 'unread') }),
                  h('div', { key: unread ? 'u' : 'a', className: 'list ' + (unread ? 'fromR' : 'fromL') },
                    !list.length && h('p', { className: 'center mu' }, q ? 'No results. Try another name.' : unread ? 'You’re all caught up.' : 'No conversations yet. Start one from Friends.'),
                    list.map(c => {
                      const f = friendOf(c), m = c.msgs.at(-1);
                      return h('button', { key: c.id, className: 'item ' + (open === c.id ? 'g' : ''), onClick: () => go(c.id) },
                        h(Av, { x: f || { name: '?' } }),
                        h('span', { className: 'grow' },
                          h('span', { className: 'row' },
                            h('b', { className: 'grow cut' }, nameOf(c), ' ', f && f.online && h('span', { style: { color: '#3ecf8e' } }, '●')),
                            h('span', { className: 'mu' }, m && time(m.t))),
                          h('span', { className: 'row' },
                            h('span', { className: 'mu grow cut' }, !m ? 'No messages' : !s.preview ? 'Message' : m.type === 'text' ? m.body : m.type.split(':')[0]),
                            c.muted && h(I, { n: 'BellOff' }),
                            c.unread > 0 && h('span', { className: 'p', style: { borderRadius: 10, padding: '0 7px' } }, c.unread))));
                    }))))),

        /* ----- right column ----- */
        h('main', { className: 'main pane g' },
          shown === 'settings'
            ? h('div', { className: 'scroll' },
                h('div', { className: 'row' },
                  h(B, { n: 'ChevronLeft', label: 'Back', onClick: () => (sec ? setSec(null) : nav('chats')) }),
                  h('h2', { className: 'grow', style: { fontSize: 22 } }, sec ? SEC[sec][0] : 'Settings')),

                sec === 'account' && h(Pick, { toast, onPick: pic => mine({ pic }) }, h(Av, { x: me }), 'Change picture'),
                !sec && h(SetList, { me, go: setSec, out: () => { setSec(null); nav('chats'); mine({ in: false }); } }),

                sec === 'account' && h(React.Fragment, null,
                  h('input', { 'aria-label': 'Display name', value: me.name, onChange: e => mine({ name: e.target.value || ' ' }) }),
                  h(D.UserField, { me, social }),
                  h('p', { className: 'mu' }, 'Your ID: ', me.code || 'creating…')),

                sec === 'privacy' && h(React.Fragment, null,
                  toggles(['receipts:Read receipts']),
                  h('p', { className: 'mu' }, 'When this is off, you don’t tell friends you read their messages and you don’t see when they read yours.'),
                  h('p', { className: 'mu' }, 'Blocked: ', db.friends.filter(f => f.blocked).map(f => f.name).join(', ') || 'none')),

                sec === 'notifications' && h(React.Fragment, null,
                  toggles(['notify:Message alerts', 'sound:Sound', 'vibrate:Vibration', 'preview:Show message previews']),
                  h('button', { className: 'p', onClick: enablePush }, me.push ? 'Background notifications: on' : 'Turn on background notifications'),
                  h('p', { className: 'mu' }, D.push.ok
                    ? 'Get alerts and messages even when DIH is closed. On iPhone, add DIH to your Home Screen first and open it from there.'
                    : 'Background notifications need the DIH server. See the README to set it up.')),

                sec === 'appearance' && h(React.Fragment, null,
                  h(Themes, { v: s.tid || 'liquid', on: id => { const t = TH[id]; up(d => ({ ...d, set: { ...d.set, tid: id, theme: t[2], accent: t[3], c: t.slice(4) } })); } }),
                  h('select', { 'aria-label': 'Mode: system, light or dark', value: s.theme, onChange: e => set('theme', e.target.value) },
                    h('option', { value: 'system' }, 'System'), h('option', { value: 'light' }, 'Light'), h('option', { value: 'dark' }, 'Dark')),
                  h('label', { className: 'row' }, 'Accent',
                    h('input', { type: 'color', value: s.accent, onChange: e => cust({ accent: e.target.value }), style: { width: 76, padding: 3, height: 52 } })),
                  h('label', { className: 'row' },
                    h('span', { className: 'grow' }, 'Glow colors'),
                    [0, 1, 2].map(i => h('input', {
                      key: i, type: 'color', 'aria-label': 'Glow color ' + (i + 1),
                      value: (s.c || THEMES[0].slice(4))[i],
                      onChange: e => cust({ c: (s.c || THEMES[0].slice(4)).map((x, j) => (j === i ? e.target.value : x)) }),
                      style: { width: 56, padding: 3, height: 52 },
                    }))),
                  h('label', null, 'Glass opacity', h('input', { type: 'range', min: '35', max: '95', value: s.glass, onChange: e => set('glass', +e.target.value) })),
                  toggles(['motion:Animations'])),

                sec === 'storage' && h(React.Fragment, null,
                  h('p', null, (JSON.stringify(db).length / 1024).toFixed(1), ' KB of chats and settings on this device'),
                  h(D.MediaUsage),
                  h('p', { className: 'mu' }, 'Photos and videos are squeezed before they are sent and stored on this device in their smaller form.'),
                  h('button', { className: 'g', onClick: () => { const j = JSON.stringify(db.chats); setDump(j); copy(j, 'Chats copied as JSON'); } }, 'Export chats'),
                  h('p', { className: 'mu' }, 'The export holds text and file references only. Photos and videos stay on this device.'),
                  dump && h('input', { readOnly: true, value: dump, onFocus: e => e.target.select() }),
                  h(Sure, { onYes: () => { up(seed()); D.media.wipe(); nav('chats'); } }, 'Delete all data on this device'),
                  h('p', { className: 'mu' }, 'This removes your profile, your keys, your friends and every message from this device. Friends keep their own copies.')),

                sec === 'about' && h(React.Fragment, null,
                  h('div', { className: 'brand big', role: 'img', 'aria-label': 'DIH logo' }),
                  h('p', { className: 'mu' }, 'DIH, Beta. A private messenger built with React and Lucide. Messages between friends are end-to-end encrypted and sent directly between devices. Data saved on this device, including your private key, is not encrypted.')))
            : cur
              ? h(Chat, { key: cur.id, c: cur, db, up, send, editMsg, react, markRead, back: () => setOpen(null), toast })
              : h('div', { className: 'center' }, h('div', { className: 'brand big' }), h('p', { className: 'mu' }, 'Pick a conversation to start chatting.')))),

      h(Seg, {
        Tag: 'nav', cls: 'nav g', v: tab, on: nav,
        items: [['chats', 'Chats', 'MessageCircle'], ['friends', 'Friends', 'Users'], ['settings', 'Settings', 'Settings']]
          .map(([k, l, n]) => [k, h(React.Fragment, null, h(I, { n }), l, k === 'friends' && social.reqs.length > 0 && h('span', { className: 'p', style: { borderRadius: 10, padding: '0 6px', marginLeft: 4 } }, social.reqs.length))]),
      }),
      note && h('div', { className: 'toast g', role: 'status' }, note));
  }

  ReactDOM.createRoot(document.getElementById('root')).render(h(App, null));
})();
