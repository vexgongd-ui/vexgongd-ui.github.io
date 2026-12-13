/* DIH: small reusable UI pieces. */
(() => {
  'use strict';
  const D = (window.DIH = window.DIH || {});
  const { useState, useEffect, useRef } = React;
  const h = React.createElement;
  const { readImage, THEMES } = D;

  // Lucide icon by name; falls back to the name as text if the icon library did not load.
  const I = ({ n }) => {
    const C = window.LucideReact && window.LucideReact[n];
    return C ? h(C, { size: 25, 'aria-hidden': 'true' }) : h('small', null, n);
  };

  const B = ({ n, label, ...p }) => h('button', { 'aria-label': label, title: label, ...p }, h(I, { n }));

  const Av = ({ x }) =>
    x.pic
      ? h('img', { className: 'av', src: x.pic, alt: '' })
      : h('span', {
          className: 'av',
          style: { background: `hsl(${[...x.name].reduce((a, c) => a + c.charCodeAt(0) * 7, 0) % 360} 45% 45%)` },
        }, x.name[0]);

  // File picker styled as a label. onPick receives a data URL.
  const Pick = ({ onPick, children, max = 200, toast, accept = 'image/*' }) =>
    h('label', { className: 'row', style: { cursor: 'pointer', minHeight: 40, justifyContent: 'center' } },
      children,
      h('input', {
        type: 'file', accept, hidden: true,
        onChange: e => {
          readImage(e.target.files[0], max).then(onPick, r => toast && toast(typeof r === 'string' ? r : 'That file is not a readable image.'));
          e.target.value = '';
        },
      }));

  // Two-tap confirm button.
  const Sure = ({ children, onYes }) => {
    const [a, setA] = useState(false);
    return h('button', {
      className: 'g', style: { padding: '0 14px', color: '#e5566d' },
      onClick: () => (a ? (setA(false), onYes()) : setA(true)),
    }, a ? 'Tap again to confirm' : children);
  };

  const Toggle = ({ label, v, on }) =>
    h('label', { className: 'row' },
      h('span', { className: 'grow' }, label),
      h('input', { type: 'checkbox', style: { width: 28, height: 28, accentColor: 'var(--ac)' }, checked: v, onChange: e => on(e.target.checked) }));

  const QR = ({ text }) => {
    const r = useRef();
    useEffect(() => {
      r.current.innerHTML = '';
      if (text && window.QRCode) new QRCode(r.current, { text, width: 200, height: 200, correctLevel: QRCode.CorrectLevel.L });
    }, [text]);
    return h('div', { className: 'qr', ref: r });
  };

  // Keeps a value around for `ms` after it goes falsy, so leave-animations can finish.
  const useLinger = (v, ms) => {
    const [s, set] = useState(v);
    useEffect(() => {
      if (v) { set(v); return; }
      const t = setTimeout(() => set(null), ms);
      return () => clearTimeout(t);
    }, [v]);
    return v || s;
  };

  // Sliding segmented control. items: [[key, label], ...]
  const Seg = ({ items, v, on, cls = '', Tag = 'div' }) =>
    h(Tag, { className: 'seg ' + cls, style: { '--n': items.length, '--i': items.findIndex(x => x[0] === v) } },
      items.map(([k, l]) => h('button', { key: k, 'aria-pressed': k === v, className: k === v ? 'on' : '', onClick: () => on(k) }, l)));

  const Themes = ({ v, on, none }) =>
    h('div', { className: 'tg' },
      none && h('button', { className: v ? '' : 'on', 'aria-pressed': !v, onClick: () => on('') },
        h('i', { style: { background: 'none', border: '2px dashed var(--mu)' } }), 'Default'),
      THEMES.map(t => h('button', { key: t[0], className: v === t[0] ? 'on' : '', 'aria-pressed': v === t[0], onClick: () => on(t[0]) },
        h('i', { style: { background: `linear-gradient(135deg,${t[3]},${t[4]} 45%,${t[5]} 75%,${t[6]})` } }), t[1])));

  /* ---------- sketch pad on a see-through canvas ---------- */
  const SW = ['#ec4899', '#ffffff', '#171a2b', '#facc15', '#22c55e', '#3b82f6'];

  const Draw = ({ onSend, onClose, slot }) => {
    const cv = useRef(), pen = useRef(null), hist = useRef([]);
    const [col, setCol] = useState(SW[0]), [w, setW] = useState(8), [era, setEra] = useState(false), [ink, setInk] = useState(false);
    const cx = () => cv.current.getContext('2d', { willReadFrequently: true });
    const snap = () => { hist.current = [...hist.current.slice(-11), cx().getImageData(0, 0, 720, 540)]; };
    const blank = () => cx().clearRect(0, 0, 720, 540);
    useEffect(() => {
      blank();
      const k = e => e.key === 'Escape' && onClose();
      addEventListener('keydown', k);
      return () => removeEventListener('keydown', k);
    }, []);
    const pt = e => {
      const r = cv.current.getBoundingClientRect();
      return [(e.clientX - r.left) * 720 / r.width, (e.clientY - r.top) * 540 / r.height];
    };
    const line = (a, b) => {
      const x = cx();
      x.lineCap = x.lineJoin = 'round';
      x.lineWidth = era ? w * 2.5 : w;
      x.globalCompositeOperation = era ? 'destination-out' : 'source-over';
      x.strokeStyle = col;
      x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0] + 0.01, b[1]); x.stroke();
    };
    const down = e => { cv.current.setPointerCapture(e.pointerId); snap(); setInk(true); pen.current = pt(e); line(pen.current, pen.current); };
    const move = e => { if (!pen.current) return; const n = pt(e); line(pen.current, n); pen.current = n; };
    const lift = () => { pen.current = null; };

    return h(React.Fragment, null,
      h('div', { className: 'padw' },
        h('canvas', { ref: cv, width: 720, height: 540, 'aria-label': 'Drawing space', onPointerDown: down, onPointerMove: move, onPointerUp: lift, onPointerCancel: lift }),
        !ink && h('span', { className: 'mu' }, 'Draw here')),
      slot && ReactDOM.createPortal(
        h('div', { className: 'g pop', style: { padding: 10, display: 'flex', flexDirection: 'column', gap: 8 } },
          h('div', { className: 'row wrap', style: { justifyContent: 'center', gap: 6 } },
            SW.map(k => h('button', { key: k, className: 'sw' + (!era && col === k ? ' on' : ''), 'aria-label': 'Pen color ' + k, style: { background: k }, onClick: () => { setCol(k); setEra(false); } })),
            h('input', { type: 'color', 'aria-label': 'Custom color', value: col, onChange: e => { setCol(e.target.value); setEra(false); }, style: { width: 44, height: 40, padding: 2 } })),
          h('div', { className: 'row' },
            h('input', { className: 'grow', type: 'range', 'aria-label': 'Brush size', min: '2', max: '40', value: w, onChange: e => setW(+e.target.value) }),
            h(B, { type: 'button', n: 'Undo2', label: 'Undo', onClick: () => { const p = hist.current.pop(); p && cx().putImageData(p, 0, 0); } }),
            h(B, { type: 'button', n: 'Eraser', label: 'Eraser', className: era ? 'on' : '', 'aria-pressed': era, onClick: () => setEra(!era) }),
            h(B, { type: 'button', n: 'Trash2', label: 'Clear drawing', onClick: () => { snap(); blank(); } })),
          h('div', { className: 'row' },
            h('button', { className: 'g grow', onClick: onClose }, 'Cancel'),
            h('button', { className: 'p grow', disabled: !ink, style: { opacity: ink ? 1 : 0.5 }, onClick: () => onSend(cv.current.toDataURL('image/png')) }, 'Send drawing'))),
        slot));
  };

  Object.assign(D, { I, B, Av, Pick, Sure, Toggle, QR, useLinger, Seg, Themes, Draw });
})();
