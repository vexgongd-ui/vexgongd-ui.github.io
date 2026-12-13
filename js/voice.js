/* DIH: voice messages. Hold to record, slide left to cancel, slide up to lock. */
(() => {
  const D = window.DIH;
  const { useState, useEffect, useRef } = React;
  const h = React.createElement;
  const { I, B, useSrc, fixLength } = D;
  const mmss = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  const bars = (levels, played = 1, onClick) => h('span', { className: 'wave', onClick },
    levels.map((l, i) => h('i', { key: i, style: { height: 3 + l * 23, opacity: i / levels.length < played ? 1 : 0.4 } })));

  function VoiceRec({ onSend, toast }) {
    const [v, setV] = useState(null), s = useRef(null);
    const set = o => setV(p => p && { ...p, ...o });
    const secs = x => (x.ms + (x.paused || !x.at ? 0 : Date.now() - x.at)) / 1000;

    const finish = send => {
      const x = s.current;
      if (!x) return;
      s.current = null;
      clearInterval(x.timer);
      setV(null);
      if (!x.rec) return;
      const len = secs(x);
      x.rec.onstop = () => {
        x.stream.getTracks().forEach(t => t.stop());
        if (x.ac) x.ac.close();
        if (!send) return;
        const r = new FileReader();
        r.onload = () => (r.result.length < 3e6 ? onSend(r.result, Math.max(1, Math.round(len))) : toast('That recording is too long to send.'));
        r.readAsDataURL(new Blob(x.parts, { type: x.rec.mimeType }));
      };
      x.rec.stop();
    };
    useEffect(() => () => finish(false), []);

    const start = async (locked, x0 = 0, y0 = 0) => {
      if (s.current) return;
      const x = (s.current = { locked, x0, y0, ms: 0, parts: [], levels: [] });
      setV({ locked, secs: 0, levels: [] });
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        if (s.current !== x) return stream.getTracks().forEach(t => t.stop());
        const mimeType = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4'].find(t => MediaRecorder.isTypeSupported(t));
        x.stream = stream;
        x.rec = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 });
        x.rec.ondataavailable = e => x.parts.push(e.data);
        x.rec.start();
        x.at = Date.now();
        x.ac = new AudioContext();
        const an = x.ac.createAnalyser(), buf = new Uint8Array(256);
        an.fftSize = 256;
        x.ac.createMediaStreamSource(stream).connect(an);
        x.timer = setInterval(() => {
          if (!x.paused) {
            an.getByteTimeDomainData(buf);
            x.levels = [...x.levels.slice(-27), Math.min(1, Math.max(...buf.map(n => Math.abs(n - 128))) / 64)];
          }
          set({ secs: secs(x), levels: x.levels });
          if (secs(x) >= 300) finish(true);
        }, 100);
      } catch {
        finish(false);
        toast('Voice messages need microphone access.');
      }
    };

    const lock = () => { if (s.current) { s.current.locked = true; set({ locked: true }); } };
    const pause = () => {
      const x = s.current;
      if (!x || !x.rec) return;
      if (x.paused) { x.at = Date.now(); x.rec.resume(); } else { x.ms += Date.now() - x.at; x.rec.pause(); }
      x.paused = !x.paused;
      set({ paused: x.paused });
    };
    const up = () => {
      const x = s.current;
      if (!x || x.locked) return;
      const short = secs(x) < 0.7;
      finish(!short);
      if (short) toast('Hold to record. Slide up to lock.');
    };

    return h(React.Fragment, null,
      v && h('div', { className: 'recbar g' + (v.locked ? ' locked' : '') },
        v.locked && h(B, { type: 'button', n: 'Trash2', label: 'Delete recording', onClick: () => finish(false) }),
        h('b', { style: { color: '#e5566d' } }, '● ' + mmss(v.secs)),
        bars(v.levels),
        v.locked
          ? h(React.Fragment, null,
              h(B, { type: 'button', n: v.paused ? 'Mic' : 'Pause', label: v.paused ? 'Resume' : 'Pause', onClick: pause }),
              h(B, { type: 'button', n: 'Send', label: 'Send voice message', className: 'p round', onClick: () => finish(true) }))
          : h('span', { className: 'mu' }, '‹ slide to cancel')),
      v && !v.locked && h('div', { className: 'lockhint g' }, h(I, { n: 'Lock' }), '↑'),
      h(B, {
        type: 'button', n: 'Mic', label: 'Hold to record a voice message', className: 'p round mic' + (v ? ' live' : ''),
        onPointerDown: e => { e.currentTarget.setPointerCapture(e.pointerId); start(false, e.clientX, e.clientY); },
        onPointerMove: e => {
          const x = s.current;
          if (!x || x.locked) return;
          if (e.clientX - x.x0 < -90) finish(false);
          else if (e.clientY - x.y0 < -70) lock();
        },
        onPointerUp: up, onPointerCancel: lock,
        onClick: e => e.detail === 0 && start(true),
        onContextMenu: e => e.preventDefault(),
      }));
  }

  const cache = new Map();
  function Voice({ m }) {
    const [src, gone] = useSrc(m.body);
    const a = useRef(), total = +m.type.split(':')[1] || 1;
    const [on, setOn] = useState(false), [pos, setPos] = useState(0), [rate, setRate] = useState(1);
    const [peaks, setPeaks] = useState(() => cache.get(m.body) || Array(32).fill(0.25));
    useEffect(() => {
      if (!src || cache.has(m.body)) return;
      fetch(src).then(r => r.arrayBuffer()).then(b => new OfflineAudioContext(1, 1, 44100).decodeAudioData(b)).then(d => {
        const c = d.getChannelData(0), n = Math.floor(c.length / 32);
        const p = Array.from({ length: 32 }, (_, i) => c.subarray(i * n, (i + 1) * n).reduce((q, y) => q + Math.abs(y), 0) / n);
        const max = Math.max(...p) || 1;
        const out = p.map(y => y / max);
        cache.set(m.body, out);
        setPeaks(out);
      }).catch(() => {});
    }, [src]);
    if (gone) return h('span', { className: 'mu' }, 'This file is no longer on this device.');
    const stop = fn => e => { e.stopPropagation(); fn(e); };
    return h('div', { className: 'row voice', onKeyDown: e => e.stopPropagation() },
      h('audio', {
        ref: a, src: src || undefined, preload: 'metadata',
        onLoadedMetadata: e => fixLength(e.target), onPlay: () => setOn(true), onPause: () => setOn(false),
        onTimeUpdate: e => setPos(e.target.currentTime), onEnded: e => { e.target.currentTime = 0; setPos(0); },
      }),
      h(B, { type: 'button', n: on ? 'Pause' : 'Play', label: on ? 'Pause' : 'Play', onClick: stop(() => { a.current.playbackRate = rate; on ? a.current.pause() : a.current.play(); }) }),
      bars(peaks, Math.min(1, pos / total), stop(e => { const r = e.currentTarget.getBoundingClientRect(); a.current.currentTime = total * (e.clientX - r.left) / r.width; })),
      h('small', null, mmss(on || (pos > 0 && pos < total) ? pos : total)),
      h('button', { type: 'button', onClick: stop(() => { const n = rate === 2 ? 1 : rate + 0.5; setRate(n); a.current.playbackRate = n; }) }, rate + '×'));
  }
  Object.assign(D, { VoiceRec, Voice });
})();
