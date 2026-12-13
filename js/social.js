/* DIH: unique usernames and friend requests (needs the DIH server, see server/). */
(() => {
  'use strict';
  const D = (window.DIH = window.DIH || {});
  const { useState, useEffect, useRef } = React;
  const h = React.createElement;
  const UN = /^[a-z0-9_]{3,20}$/;
  const clean = s => String(s || '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_]/g, '');
  const okPub = p => /^[A-Za-z0-9+/]{87}=$/.test(p || '');
  const NOSERVER = 'The DIH server isn’t set up yet. Use an invite code for now.';

  function useSocial(db, up, ref, toast) {
    const [reqs, setReqs] = useState([]);
    const me = db.me;
    const on = !!(D.push && D.push.mail && me && me.in && me.keys && me.code);
    const busy = useRef(false), failed = useRef(''), seen = useRef(new Set()), known = useRef(null);

    const addFriend = u => {
      if (!u || !okPub(u.pub)) return;
      up(d => (d.friends.some(f => f.id === u.id) ? d
        : { ...d, friends: [...d.friends, { id: u.id, pub: u.pub, name: u.name || 'Friend', user: u.name || '' }] }));
    };

    const refresh = async () => {
      if (!on || busy.current) return;
      busy.current = true;
      try {
        const want = clean(ref.current.me.user);
        if (UN.test(want) && ref.current.me.claimed !== want && failed.current !== want) {
          try {
            const r = await D.push.call(ref.current, '/name', { name: want });
            up(d => ({ ...d, me: { ...d.me, user: r.name, claimed: r.name } }));
          } catch (e) {
            if (e.status === 409) { failed.current = want; toast('The username @' + want + ' is taken. Pick another in Settings.'); }
          }
        }
        const r = await D.push.call(ref.current, '/reqs', {});
        setReqs(r.incoming || []);
        const ids = new Set((r.incoming || []).map(u => u.id));
        if (known.current && window.DIHNative) {
          (r.incoming || []).filter(u => !known.current.has(u.id)).forEach(u => {
            try { window.DIHNative.notify('Friend request', '@' + u.name + ' wants to be your friend'); } catch { /* bridge unavailable */ }
          });
        }
        known.current = ids;
        const done = [];
        for (const u of r.updates || []) {
          if (u.st === 'accepted') {
            if (!ref.current.friends.some(f => f.id === u.id)) toast('@' + u.name + ' accepted your friend request.');
            addFriend(u);
            done.push(u.id);
          } else if (!seen.current.has(u.id)) {
            seen.current.add(u.id);
            toast('Your friend request to @' + u.name + ' wasn’t accepted.');
          }
        }
        if (done.length) await D.push.call(ref.current, '/reqack', { ids: done });
      } catch { /* offline or server down: try again later */ } finally { busy.current = false; }
    };

    const claim = async raw => {
      const name = clean(raw);
      if (!UN.test(name)) { toast('Usernames are 3–20 letters, numbers or _.'); return false; }
      if (!(D.push && D.push.mail)) {
        up(d => ({ ...d, me: { ...d.me, user: name } }));
        toast('Saved. It is claimed once the DIH server is set up.');
        return true;
      }
      try {
        const r = await D.push.call(ref.current, '/name', { name });
        failed.current = '';
        up(d => ({ ...d, me: { ...d.me, user: r.name, claimed: r.name } }));
        toast('Your username is @' + r.name);
        return true;
      } catch (e) {
        toast(e.status === 409 ? 'That username is taken.' : e.message || 'Could not save the username.');
        return false;
      }
    };

    const request = async raw => {
      if (!(D.push && D.push.mail)) { toast(NOSERVER); return false; }
      const name = clean(raw);
      if (!UN.test(name)) { toast('Usernames are 3–20 letters, numbers or _.'); return false; }
      if (name === clean(ref.current.me.user)) { toast('That is your own username.'); return false; }
      try {
        const { user } = await D.push.call(ref.current, '/find', { name });
        if (ref.current.friends.some(f => f.id === user.id)) { toast('Already friends.'); return false; }
        const r = await D.push.call(ref.current, '/freq', { to: user.id });
        if (r.accepted) { addFriend(user); toast('You and @' + user.name + ' are now friends.'); } else toast('Friend request sent to @' + user.name + '.');
        refresh();
        return true;
      } catch (e) {
        toast(e.status === 404 ? 'No one has that username.' : e.message || 'Could not send the request.');
        return false;
      }
    };

    const respond = async (u, accept) => {
      try {
        await D.push.call(ref.current, '/respond', { from: u.id, accept });
        if (accept) { addFriend(u); toast('You and @' + u.name + ' are now friends.'); }
        setReqs(x => x.filter(y => y.id !== u.id));
      } catch (e) { toast(e.message || 'Could not answer the request.'); }
    };

    useEffect(() => {
      if (!on) return;
      refresh();
      const t = setInterval(() => !document.hidden && refresh(), 20000);
      const vis = () => !document.hidden && refresh();
      const sw = navigator.serviceWorker;
      document.addEventListener('visibilitychange', vis);
      sw && sw.addEventListener('message', vis);
      return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); sw && sw.removeEventListener('message', vis); };
    }, [on, me && me.user]);

    return { reqs, request, respond, claim, refresh, on };
  }

  // Friend requests and "add by username", shown at the top of the Friends tab.
  const SocialBox = ({ social }) => {
    const [name, setName] = useState('');
    const { Av } = D;
    return h(React.Fragment, null,
      social.reqs.length > 0 && h('div', { className: 'list' },
        h('b', null, 'Friend requests'),
        social.reqs.map(u => h('div', { key: u.id, className: 'row' },
          h(Av, { x: { name: u.name || '?' } }),
          h('span', { className: 'grow' }, '@' + u.name),
          h('button', { className: 'p', onClick: () => social.respond(u, true) }, 'Accept'),
          h('button', { onClick: () => social.respond(u, false) }, 'Decline')))),
      h('b', null, 'Add by username'),
      h('div', { className: 'row' },
        h('input', {
          placeholder: '@username', autoCapitalize: 'none', autoCorrect: 'off', value: name,
          onChange: e => setName(e.target.value),
        }),
        h('button', { className: 'p', onClick: async () => { if (await social.request(name)) setName(''); } }, 'Send request')));
  };

  // Username box for Settings > Account.
  const UserField = ({ me, social }) => {
    const [v, setV] = useState(me.user || '');
    return h(React.Fragment, null,
      h('div', { className: 'row' },
        h('input', {
          'aria-label': 'Username', placeholder: 'Username', autoCapitalize: 'none', autoCorrect: 'off', value: v,
          onChange: e => setV(e.target.value.replace(/[^A-Za-z0-9_]/g, '').slice(0, 20)),
        }),
        h('button', { className: 'p', disabled: !v || v.toLowerCase() === me.user, onClick: () => social.claim(v) }, 'Save')),
      h('p', { className: 'mu' }, 'Friends find you by this username. It has to be unique.'));
  };

  Object.assign(D, { useSocial, SocialBox, UserField });
})();
