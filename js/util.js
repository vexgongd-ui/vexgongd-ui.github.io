/* DIH: helpers, saved-data shape, themes. Loaded first; everything is shared through window.DIH. */
(() => {
  'use strict';
  const D = (window.DIH = window.DIH || {});

  const uid = () => Math.random().toString(36).slice(2, 9);

  const msg = (from, body, type = 'text') => ({
    id: uid(), from, body, type, t: Date.now(), reacts: {}, status: 'sent',
  });

  const time = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const when = t =>
    new Date(t).toDateString() === new Date().toDateString()
      ? time(t)
      : new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + time(t);

  /* ---------- saved data ---------- */
  const seed = () => ({
    v: 2,
    me: null,
    recent: [],
    friends: [],
    chats: [],
    set: {
      theme: 'system', accent: '#5b54e8', glass: 65, motion: true,
      receipts: true, notify: true, sound: false, vibrate: false, preview: true,
    },
  });

  // Cleans data saved by older builds (made-up friends, group chats, demo GIFs, array-style reactions).
  const migrate = d => {
    const s = seed();
    if (!d || typeof d !== 'object') return s;
    const friends = (Array.isArray(d.friends) ? d.friends : []).filter(f => f && f.pub);
    const ids = new Set(friends.map(f => f.id));
    const chats = (Array.isArray(d.chats) ? d.chats : [])
      .filter(c => c && !c.group && ids.has(c.members && c.members[0]))
      .map(c => ({
        ...c,
        msgs: (c.msgs || [])
          .filter(m => m.type !== 'demo')
          .map(m => ({ ...m, reacts: m.reacts && !Array.isArray(m.reacts) ? m.reacts : {} })),
      }));
    const set = { ...s.set };
    const old = d.set || {};
    Object.keys(s.set).forEach(k => { if (k in old) set[k] = old[k]; });
    ['gkey', 'tid', 'c'].forEach(k => { if (old[k] !== undefined) set[k] = old[k]; });
    return {
      ...s,
      me: d.me || null,
      friends: friends.map(f => ({ ...f, online: false })),
      chats,
      recent: (Array.isArray(d.recent) ? d.recent : []).filter(r => r && /^https:/.test(r.body)),
      set,
    };
  };

  /* ---------- images ---------- */
  const fileToURL = file => new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = no;
    r.readAsDataURL(file);
  });

  // Resolves to a data URL, shrunk to `max` px. Rejects with a message string or nothing.
  const readImage = async (file, max) => {
    if (!file || !file.type.startsWith('image/')) throw 0;
    if (file.type === 'image/gif') {
      if (max === 800) {
        if (file.size > 1.5e6) throw 'GIFs must be under 1.5 MB.';
        return fileToURL(file);
      }
      if (file.size < 7e5) return fileToURL(file);
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => {
        const i = new Image();
        i.onload = () => ok(i);
        i.onerror = no;
        i.src = url;
      });
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.8);
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  /* ---------- GIPHY (optional, needs the person's own API key) ---------- */
  const giphy = async (key, q) => {
    const r = await fetch(
      `https://api.giphy.com/v1/gifs/${q ? 'search' : 'trending'}?api_key=${encodeURIComponent(key)}&limit=12&rating=pg&q=${encodeURIComponent(q)}`
    );
    if (!r.ok) throw 0;
    return (await r.json()).data.map(g => g.images.fixed_width.url);
  };

  /* ---------- themes: [id, name, mode, accent, glow2, glow3, glow4] ---------- */
  const THEMES = [
    ['liquid', 'Liquid', 'system', '#5b54e8', '#ff5fa2', '#22c7e8', '#ffb347'],
    ['sunset', 'Sunset', 'light', '#d9481f', '#ff3d81', '#ffb347', '#ffd166'],
    ['ocean', 'Ocean', 'light', '#1a6fe0', '#22c7e8', '#5eead4', '#6366f1'],
    ['forest', 'Forest', 'dark', '#178a4c', '#0e7c66', '#a3e635', '#14532d'],
    ['midnight', 'Midnight', 'dark', '#6d5ef0', '#3b82f6', '#312e81', '#a855f7'],
    ['rose', 'Rose', 'light', '#d6336c', '#ff9ec4', '#ffc2d6', '#c084fc'],
    ['mint', 'Mint', 'light', '#0d8478', '#86efac', '#67e8f9', '#fde68a'],
    ['lavender', 'Lavender', 'light', '#7c4ddb', '#c4b5fd', '#f0abfc', '#93c5fd'],
    ['neon', 'Neon', 'dark', '#d61fb4', '#00e5ff', '#7c3aed', '#39ff14'],
    ['ember', 'Ember', 'dark', '#d93f1a', '#b91c1c', '#f59e0b', '#7f1d1d'],
    ['graphite', 'Graphite', 'dark', '#5f6783', '#475569', '#94a3b8', '#334155'],
    ['sand', 'Sand', 'light', '#b4541a', '#fdba74', '#fde68a', '#fda4af'],
  ];
  const TH = Object.fromEntries(THEMES.map(t => [t[0], t]));
  const tvars = t => ({ '--ac': t[3], '--c2': t[4], '--c3': t[5], '--c4': t[6] });

  Object.assign(D, { uid, msg, time, when, seed, migrate, readImage, giphy, THEMES, TH, tvars });
})();
