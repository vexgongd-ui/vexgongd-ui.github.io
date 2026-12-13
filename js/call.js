/* DIH: voice calls. Offer and answer travel inside the end-to-end encrypted chat connection. */
(() => {
  const D = window.DIH;
  const { useState, useEffect, useRef } = React;
  const h = React.createElement;
  const gathered = pc => new Promise(ok => {
    if (pc.iceGatheringState === 'complete') return ok();
    setTimeout(ok, 4000);
    pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && ok());
  });

  // Only the clock redraws each second, not the whole app.
  function Clock({ since }) {
    const [, tick] = useState(0);
    useEffect(() => { const t = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(t); }, []);
    const s = Math.floor((Date.now() - since) / 1000);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function useCall(direct, toast) {
    const c = useRef(null), audio = useRef(new Audio()), [call, setCall] = useState(null);
    const show = () => setCall(c.current && { ...c.current });
    const end = (tell, note) => {
      const x = c.current;
      if (!x) return;
      c.current = null;
      if (window.DIHAndroid) window.DIHAndroid.callEnded();
      if (tell) direct.post(x.f, { k: 'call', t: 'end', cid: x.cid });
      if (x.pc) x.pc.close();
      if (x.stream) x.stream.getTracks().forEach(t => t.stop());
      audio.current.srcObject = null;
      show();
      if (note) toast(note);
    };
    const connect = async (x, type) => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        if (c.current !== x) return stream.getTracks().forEach(t => t.stop());
        x.stream = stream;
        const pc = (x.pc = new RTCPeerConnection({ iceServers: D.ice }));
        stream.getTracks().forEach(t => pc.addTrack(t, stream));
        pc.ontrack = e => { audio.current.srcObject = e.streams[0]; audio.current.play().catch(() => {}); };
        pc.onconnectionstatechange = () => {
          if (c.current !== x) return;
          if (pc.connectionState === 'connected') { x.state = 'on'; if (!x.since && window.DIHAndroid) window.DIHAndroid.speaker(false); x.since = x.since || Date.now(); show(); }
          if (pc.connectionState === 'failed') end(true, 'Call could not connect. A TURN relay may be needed.');
        };
        if (type === 'answer') await pc.setRemoteDescription({ type: 'offer', sdp: x.offer });
        await pc.setLocalDescription(type === 'offer' ? await pc.createOffer() : await pc.createAnswer());
        await gathered(pc);
        if (c.current !== x) return;
        if (!(await direct.post(x.f, { k: 'call', t: type, cid: x.cid, sdp: pc.localDescription.sdp }))) end(false, x.f.name + ' is offline.');
      } catch {
        if (c.current === x) end(true, 'The call failed. Check microphone access.');
      }
    };
    const start = f => {
      if (c.current) return;
      const x = (c.current = { f, cid: D.uid(), state: 'out' });
      show();
      connect(x, 'offer');
    };

    direct.onCall((f, d) => {
      if (d.t === 'offer') {
        if (c.current) return direct.post(f, { k: 'call', t: 'busy', cid: d.cid });
        c.current = { f, cid: d.cid, state: 'in', offer: d.sdp };
        return show();
      }
      const x = c.current;
      if (!x || x.f.id !== f.id || x.cid !== d.cid) return;
      if (d.t === 'answer' && x.pc) x.pc.setRemoteDescription({ type: 'answer', sdp: d.sdp }).catch(() => end(true, 'The call failed.'));
      if (d.t === 'end') end(false, 'Call ended.');
      if (d.t === 'busy') end(false, f.name + ' is on another call.');
    });

    useEffect(() => {
      if (!call) return;
      if (call.state === 'on') return;
      const limit = setTimeout(() => end(true, 'No answer.'), 45000);
      const ring = call.state === 'in' && setInterval(() => {
        if (navigator.vibrate) navigator.vibrate(400);
        try { const a = new AudioContext(), o = a.createOscillator(); o.connect(a.destination); o.start(); o.stop(a.currentTime + 0.4); o.onended = () => a.close(); } catch { /* no sound */ }
      }, 1500);
      return () => { clearTimeout(limit); clearInterval(ring); };
    }, [call && call.cid, call && call.state]);

    const btn = (label, n, onClick, bg) => h('button', { className: 'g', style: { flexDirection: 'column', padding: 14, background: bg }, onClick }, h(D.I, { n }), label);
    const ui = call && h('div', { className: 'callui', role: 'dialog', 'aria-label': 'Voice call' },
      h(D.Av, { x: call.f }),
      h('h2', null, call.f.name),
      h('p', null, { in: 'Incoming voice call', out: 'Calling…', wait: 'Connecting…' }[call.state] || h(Clock, { since: call.since })),
      h('div', { className: 'row' },
        call.state === 'in' && btn('Accept', 'Phone', () => { const x = c.current; x.state = 'wait'; show(); connect(x, 'answer'); }, '#178a4c'),
        call.state === 'on' && btn(call.muted ? 'Unmute' : 'Mute', call.muted ? 'MicOff' : 'Mic', () => { const x = c.current; x.muted = !x.muted; x.stream.getAudioTracks().forEach(t => { t.enabled = !x.muted; }); show(); }),
        call.state === 'on' && window.DIHAndroid && btn(call.speaker ? 'Speaker on' : 'Speaker', 'Volume2', () => { const x = c.current; x.speaker = !x.speaker; window.DIHAndroid.speaker(x.speaker); show(); }, call.speaker ? '#5b54e8' : undefined),
        btn(call.state === 'in' ? 'Decline' : 'End', 'PhoneOff', () => end(true), '#d93f4f')));
    return { start, ui };
  }
  D.useCall = useCall;
})();
