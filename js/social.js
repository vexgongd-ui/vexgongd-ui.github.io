/* DIH: unique usernames and friend requests (needs the DIH server). */
(() => {
  'use strict';
  const D = (window.DIH = window.DIH || {});
  const { useState, useEffect, useRef } = React;
  const h = React.createElement;

  function Social({ show, db, up, toast }) {
    const [name, setName] = useState((db.me && db.me.user) || ''), [to, setTo] = useState(''), [inc, setInc] = useState([]);
    const ref = useRef(db), seen = useRef(new Set());
    ref.current = db;
    const ready = D.push.mail && db.me && db.me.keys;
    const api = (route, body) => D.push.call(ref.current, route, body || {});
    const add = p => up(d => (d.friends.some(f => f.id === p.id) ? d
      : { ...d, friends: [...d.friends, { id: p.id, pub: p.pub, name: p.name, user: p.name }] }));

    const poll = async () => {
      try {
        const r = await api('/requests');
        for (const p of r.accepted) { add(p); await api('/answer', { other: p.id, ok: false }); toast(p.name + ' accepted your request.'); }
        const blocked = new Set(ref.current.friends.filter(f => f.blocked).map(f => f.id));
        const list = r.incoming.filter(p => !blocked.has(p.id));
        if (list.some(p => !seen.current.has(p.id))) toast('New friend request');
        list.forEach(p => seen.current.add(p.id));
        setInc(list);
      } catch { /* offline: try again later */ }
    };

    useEffect(() => {
      if (!ready) return;
      poll();
      const t = setInterval(() => !document.hidden && poll(), 20000);
      return () => clearInterval(t);
    }, [ready]);

    const claim = async () => {
      try {
        const r = await api('/name', { name: name.trim() });
        up(d => ({ ...d, me: { ...d.me, user: r.name, claimed: r.name } }));
        toast('You are now @' + r.name);
      } catch (e) { toast(/409/.test(e.message) ? 'That username is taken.' : 'Use 3–20 letters, numbers or _.'); }
    };
    const request = async () => {
      try { await api('/request', { name: to.trim().replace(/^@/, '') }); setTo(''); toast('Request sent.'); }
      catch (e) { toast(/404/.test(e.message) ? 'No user with that name.' : 'Could not send the request.'); }
    };
    const answer = async (p, ok) => {
      try { await api('/answer', { other: p.id, ok }); if (ok) add(p); setInc(a => a.filter(x => x.id !== p.id)); }
      catch { toast('Could not reach the server.'); }
    };

    if (!show || !ready) return null;
    const row = (value, set, placeholder, label, go) => h('div', { className: 'row' },
      h('input', { className: 'grow', placeholder, value, onChange: e => set(e.target.value) }),
      h('button', { className: 'p', onClick: go }, label));
    return h('div', { className: 'list' },
      db.me.claimed
        ? h(React.Fragment, null, h('p', { className: 'mu' }, 'You are @' + db.me.claimed), row(to, setTo, 'Friend’s username', 'Request', request))
        : row(name, setName, 'Choose a unique username', 'Claim', claim),
      inc.map(p => h('div', { key: p.id, className: 'row' },
        h('span', { className: 'grow cut' }, '@' + p.name),
        h('button', { className: 'p', onClick: () => answer(p, true) }, 'Accept'),
        h('button', { onClick: () => answer(p, false) }, 'Decline'))));
  }

  D.Social = Social;
})();
