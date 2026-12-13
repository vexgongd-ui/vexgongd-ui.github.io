/* DIH: one conversation (messages, composer, contact info). */
(() => {
  'use strict';
  const D = (window.DIH = window.DIH || {});
  const { useState, useEffect, useRef } = React;
  const h = React.createElement;
  const { I, B, Av, Pick, Sure, Toggle, Themes, Draw, TH, tvars, msg, time, when, giphy, Media, squeeze, kb } = D;

  const kind = t => String(t).split(':')[0];
  const isMedia = m => /^(image|gif|draw|video)/.test(m.type);

  const ticks = (m, receipts) =>
    m.status === 'waiting' ? 'Waiting' : m.status === 'read' && receipts ? 'Read' : m.status === 'sent' ? '✓' : '✓✓';

  function Chat({ c, db, up, send, editMsg, react, markRead, back, toast }) {
    const [text, setText] = useState(''), [sel, setSel] = useState(null), [reply, setReply] = useState(null), [edit, setEdit] = useState(null);
    const [tray, setTray] = useState(''), [info, setInfo] = useState(), [q, setQ] = useState('');
    const [gq, setGq] = useState(''), [gifs, setGifs] = useState([]), [kd, setKd] = useState('');
    const [rec, setRec] = useState(null), [ts, setTs] = useState(null), [busy, setBusy] = useState(null);
    const end = useRef(), mr = useRef(), ab = useRef();

    const gk = db.set.gkey || '';
    const saveKey = v => up(d => ({ ...d, set: { ...d.set, gkey: v } }));
    const f = db.friends.find(x => x.id === c.members[0]);
    const who = f || { name: 'Removed friend' };
    const blocked = !f || f.blocked;
    const status = !f ? '' : f.online ? 'connected' : f.seenAt ? 'last seen ' + when(f.seenAt) : 'offline';

    const chat = fn => up(d => ({ ...d, chats: d.chats.map(x => (x.id === c.id ? fn(x) : x)) }));
    const patch = (id, o) => chat(x => ({ ...x, msgs: x.msgs.map(m => (m.id === id ? { ...m, ...o } : m)) }));

    useEffect(() => {
      const el = end.current && end.current.parentElement;
      if (el) el.scrollTop = el.scrollHeight;
    }, [c.msgs.length, info, tray === 'draw']);

    useEffect(() => {
      if (c.unread) { chat(x => ({ ...x, unread: 0 })); markRead(c); }
    }, [c.unread]);

    // Stop a recording or a compression that is still running if the chat is closed.
    useEffect(() => () => {
      if (ab.current) ab.current.abort();
      if (mr.current && mr.current.state === 'recording') {
        mr.current.onstop = null;
        mr.current.stop();
        mr.current.stream.getTracks().forEach(t => t.stop());
      }
    }, []);

    useEffect(() => {
      if (tray === 'gif' && gk) {
        const t = setTimeout(() => giphy(gk, gq).then(setGifs, () => { setGifs([]); toast('GIPHY request failed. Check your API key.'); }), 300);
        return () => clearTimeout(t);
      }
    }, [tray, gq, gk]);

    const out = (body, type) => {
      send(c.id, { ...msg('me', body, type), reply: reply && (reply.type === 'text' ? reply.body : kind(reply.type)) });
      setReply(null);
      setTray('');
    };

    // Photos and videos are squeezed on this device first, then sent like any other message.
    const attach = async files => {
      const ctl = new AbortController();
      ab.current = ctl;
      try {
        for (const [i, file] of files.entries()) {
          const n = files.length > 1 ? ` ${i + 1} of ${files.length}` : '';
          try {
            if (/^video\//.test(file.type)) {
              setBusy({ label: 'Compressing video' + n, pct: 0, stop: true });
              const r = await squeeze.video(file, { signal: ctl.signal, onProgress: pct => setBusy(b => b && { ...b, pct }) });
              out(r.url, 'video:' + r.secs);
              toast(`Video compressed: ${kb(r.before)} → ${kb(r.after)}` + (r.silent ? '. Sound could not be kept.' : ''));
            } else if (/^image\//.test(file.type)) {
              setBusy({ label: 'Compressing photo' + n, pct: null });
              const r = await squeeze.image(file);
              out(r.url, 'image');
              if (r.after < r.before) toast(`Photo compressed: ${kb(r.before)} → ${kb(r.after)}`);
            } else {
              toast('Choose a photo or a video.');
            }
          } catch (e) {
            if (e === squeeze.CANCEL) break;
            toast(typeof e === 'string' ? e : 'That file could not be sent.');
          }
        }
      } finally {
        ab.current = null;
        setBusy(null);
      }
    };

    // Photos finish loading after the chat has scrolled down, so keep the newest message in view.
    const stick = () => {
      const el = end.current && end.current.parentElement;
      if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 600) el.scrollTop = el.scrollHeight;
    };

    const submit = e => {
      e.preventDefault();
      const v = text.trim();
      if (!v) return;
      if (edit) editMsg(c.id, edit, v); else out(v, 'text');
      setEdit(null);
      setText('');
    };

    const gif = body => {
      if (/^https:/.test(body)) up(d => ({ ...d, recent: [{ body, type: 'gif' }, ...d.recent.filter(r => r.body !== body)].slice(0, 4) }));
      out(body, 'gif');
    };

    const voice = async () => {
      if (rec) return mr.current.stop();
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        const r = new MediaRecorder(s), parts = [], start = Date.now();
        mr.current = r;
        r.ondataavailable = e => parts.push(e.data);
        r.onstop = () => {
          s.getTracks().forEach(t => t.stop());
          setRec(null);
          const fr = new FileReader();
          fr.onload = () => out(fr.result, 'voice:' + Math.round((Date.now() - start) / 1000));
          fr.readAsDataURL(new Blob(parts, { type: r.mimeType }));
        };
        r.start();
        setRec(start);
      } catch {
        toast('Voice messages need microphone access.');
      }
    };

    const view = m =>
      isMedia(m)
        ? h(Media, { m, onReady: stick })
        : m.type === 'sticker'
          ? h('span', { style: { fontSize: 56 } }, m.body)
          : m.type.startsWith('voice')
            ? h(React.Fragment, null, h('audio', { controls: true, src: m.body }), h('div', null, m.type.split(':')[1], 's voice message'))
            : m.body;

    const found = c.msgs.filter(m => !q || (m.type === 'text' && m.body.toLowerCase().includes(q.toLowerCase())));
    const toggleBlock = () => up(d => ({ ...d, friends: d.friends.map(x => (x.id === f.id ? { ...x, blocked: !x.blocked } : x)) }));

    return h(React.Fragment, null,
      /* header */
      h('div', { className: 'head row' },
        h(B, { n: 'ChevronLeft', label: 'Back', onClick: back }),
        h('button', { 'aria-label': 'Contact info', onClick: () => setInfo(!info) }, h(Av, { x: who })),
        h('button', { className: 'grow', style: { display: 'block', textAlign: 'left' }, onClick: () => setInfo(!info) },
          h('b', null, who.name),
          h('div', { className: 'mu cut' }, status)),
        h(B, { n: 'EllipsisVertical', label: 'Conversation info', onClick: () => setInfo(!info) })),

      /* body: contact info or messages */
      info
        ? h('div', { key: 'info', className: 'scroll fromR' },
            h('div', { className: 'hero' },
              h(Av, { x: who }),
              h('h2', { style: { fontSize: 24 } }, who.name),
              h('div', { className: 'mu' }, f && f.user ? '@' + f.user : status),
              h('div', { className: 'acts' },
                [['MessageCircle', 'Message', () => setInfo(false)], ['Search', 'Search', () => { const el = document.getElementById('msgq'); el && el.focus(); }]]
                  .map(([n, l, fn]) => h('button', { key: l, className: 'g', onClick: fn }, h(I, { n }), l)))),
            h('input', { id: 'msgq', placeholder: 'Search messages', value: q, onChange: e => setQ(e.target.value) }),
            q && found.map(m => h('div', { key: m.id, className: 'g msg' }, m.body, h('div', { className: 'mu' }, new Date(m.t).toLocaleDateString()))),
            h('b', null, 'Chat theme (only on this device)'),
            h(Themes, { none: true, v: c.th || '', on: id => chat(x => ({ ...x, th: id })) }),
            h('b', null, 'Pinned'),
            c.msgs.filter(m => m.pinned).map(m => h('div', { key: m.id, className: 'g msg' }, view(m))),
            h('b', null, 'Shared media'),
            h('div', { className: 'row wrap' },
              c.msgs.filter(isMedia).map(m => h('div', { key: m.id, style: { width: 100 } }, view(m)))),
            h(Toggle, { label: 'Mute notifications', v: !!c.muted, on: muted => chat(x => ({ ...x, muted })) }),
            f && h('button', { className: 'g', style: { padding: '0 14px', color: '#e5566d' }, onClick: toggleBlock }, f.blocked ? 'Unblock ' + f.name : 'Block ' + f.name))
        : h('div', { key: 'msgs', className: 'scroll cbg ' + (info === false ? 'fromL' : ''), style: c.th && TH[c.th] ? tvars(TH[c.th]) : undefined, 'aria-live': 'polite' },
            !c.msgs.length && h('p', { className: 'center mu' }, 'No messages yet. Say hello.'),
            h('p', { className: 'mu', style: { textAlign: 'center' } }, 'Direct and encrypted. Both of you need DIH open.'),
            c.msgs.map((m, i) => h(React.Fragment, { key: m.id },
              new Date(m.t).toDateString() !== new Date((c.msgs[i - 1] && c.msgs[i - 1].t) || 0).toDateString() &&
                h('p', { className: 'mu', style: { textAlign: 'center' } }, new Date(m.t).toDateString()),
              h('div', {
                className: 'msg ' + (m.type === 'draw' ? 'dr ' : 'g ') + (m.from === 'me' ? 'me' : ''),
                tabIndex: '0', role: 'button',
                onClick: () => setSel(sel === m.id ? null : m.id),
                onKeyDown: e => e.key === 'Enter' && setSel(m.id),
              },
                m.reply && h('div', { style: { borderLeft: '3px solid', paddingLeft: 6, opacity: 0.75 } }, m.reply),
                view(m),
                h('div', { style: { fontSize: 13, opacity: 0.8, textAlign: 'right' } },
                  m.pinned && '📌 ', m.edited && 'edited ', time(m.t), ' ', m.from === 'me' && ticks(m, db.set.receipts)),
                Object.values(m.reacts || {}).join('')),
              sel === m.id && h('div', { className: 'g row wrap pop', style: { alignSelf: m.from === 'me' ? 'flex-end' : 'flex-start', padding: 4 } },
                ['👍', '❤️', '😂', '😮', '😢'].map(e => h('button', {
                  key: e,
                  onClick: () => { react(c.id, m.id, m.reacts && m.reacts.me === e ? '' : e); setSel(null); },
                }, e)),
                h('button', { onClick: () => { setReply(m); setSel(null); } }, 'Reply'),
                h('button', { onClick: () => { patch(m.id, { pinned: !m.pinned }); setSel(null); } }, m.pinned ? 'Unpin' : 'Pin'),
                m.type === 'text' && h('button', {
                  onClick: () => navigator.clipboard && navigator.clipboard.writeText(m.body).then(() => toast('Copied'), () => toast('Copy was blocked.')),
                }, 'Copy'),
                m.from === 'me' && m.type === 'text' && !blocked && h('button', { onClick: () => { setEdit(m.id); setText(m.body); setSel(null); } }, 'Edit'),
                h(Sure, { onYes: () => { D.media.drop(m.body); chat(x => ({ ...x, msgs: x.msgs.filter(y => y.id !== m.id) })); } }, 'Delete for me')))),
            tray === 'draw' && h(Draw, { slot: ts, onSend: u => out(u, 'draw'), onClose: () => setTray('') }),
            h('div', { ref: end })),

      /* composer */
      !info && (blocked
        ? h('p', { className: 'head mu' }, 'You can’t message this contact (blocked or removed).')
        : h('div', { style: { padding: 8 } },
            (reply || edit) && h('div', { className: 'row mu' },
              h('span', { className: 'grow cut' }, edit ? 'Editing message' : 'Replying to: ' + (reply.type === 'text' ? reply.body : kind(reply.type))),
              h(B, { n: 'X', label: 'Cancel', onClick: () => { setReply(null); setEdit(null); setText(''); } })),

            busy && h('div', { className: 'g pop prog', role: 'status' },
              h('div', { className: 'row' },
                h('span', { className: 'grow' }, busy.label, busy.pct === null ? '…' : ` ${busy.pct}%`),
                busy.stop && h('button', { type: 'button', onClick: () => ab.current && ab.current.abort() }, 'Cancel')),
              busy.pct !== null && h('progress', { value: busy.pct, max: 100 }),
              busy.stop && h('span', { className: 'mu' }, 'Keep DIH open until this finishes. It takes about as long as the video.')),

            tray === 'emoji' && h('div', { className: 'row wrap pop' },
              ['😀', '😂', '😍', '🥹', '😎', '👍', '🙏', '🎉', '🔥', '❤️'].map(e => h('button', { key: e, onClick: () => setText(t => t + e) }, e)),
              h('span', { className: 'mu' }, 'Stickers'),
              ['🐱', '🐸', '🦊', '🫶', '🍕'].map(e => h('button', { key: e, style: { fontSize: 30 }, onClick: () => out(e, 'sticker') }, e))),

            tray === 'draw' && h('div', { ref: setTs }),

            tray === 'gif' && h('div', { className: 'pop', style: { maxHeight: 260, overflowY: 'auto' } },
              gk && h('input', { placeholder: 'Search GIFs', value: gq, onChange: e => setGq(e.target.value) }),
              h(Pick, { accept: 'image/gif', max: 800, toast, onPick: u => gif(u) },
                h('b', { className: 'p', style: { borderRadius: 12, padding: '10px 16px' } }, 'Send a GIF from your device')),
              db.recent.length > 0 && h('div', { className: 'row wrap' },
                h('span', { className: 'mu' }, 'Recent'),
                db.recent.map(r => h('button', { key: r.body, onClick: () => gif(r.body) }, h('img', { src: r.body, width: 60, alt: 'Recent GIF' })))),
              gk && gifs.length > 0 && h('div', { className: 'row wrap' },
                h('p', { className: 'mu', style: { width: '100%' } }, 'Powered by GIPHY'),
                gifs.map(u => h('button', { key: u, onClick: () => gif(u) }, h('img', { src: u, width: 100, alt: 'GIF result' })))),
              gk
                ? h('button', { onClick: () => { saveKey(''); setGifs([]); } }, 'Remove GIPHY key')
                : h(React.Fragment, null,
                    h('p', { className: 'mu' }, 'To search GIFs, add your own free GIPHY API key.'),
                    h('div', { className: 'row' },
                      h('input', { placeholder: 'Paste GIPHY API key', value: kd, onChange: e => setKd(e.target.value) }),
                      h('button', { className: 'p', onClick: () => saveKey(kd.trim()) }, 'Save')))),

            tray !== 'draw' && h('form', { className: 'row', onSubmit: submit },
              h('div', { className: 'g row grow pill' },
                h('label', { className: 'row', style: { cursor: busy ? 'default' : 'pointer', minHeight: 40, justifyContent: 'center', opacity: busy ? 0.5 : 1 } },
                  h('span', { 'aria-label': 'Attach photos or videos', style: { padding: 8 } }, h(I, { n: 'Plus' })),
                  h('input', {
                    type: 'file', accept: 'image/*,video/*', multiple: true, hidden: true, disabled: !!busy,
                    onChange: e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) attach(fs); },
                  })),
                h(B, { type: 'button', n: 'Smile', label: 'Emoji and stickers', onClick: () => setTray(tray === 'emoji' ? '' : 'emoji') }),
                h(B, { type: 'button', n: 'Pencil', label: 'Draw and send', style: { minWidth: 40 }, onClick: () => setTray('draw') }),
                h('button', { type: 'button', style: { order: 6, fontWeight: 700, fontSize: 14 }, onClick: () => setTray(tray === 'gif' ? '' : 'gif') }, 'GIF'),
                h('input', { className: 'grow', placeholder: rec ? 'Recording…' : 'Message', value: text, onChange: e => setText(e.target.value) })),
              text.trim()
                ? h(B, { n: 'Send', label: 'Send', className: 'p round' })
                : h(B, { type: 'button', n: rec ? 'Square' : 'Mic', label: rec ? 'Stop and send' : 'Record voice message', className: 'p round', onClick: voice })))));
  }

  Object.assign(D, { Chat });
})();
