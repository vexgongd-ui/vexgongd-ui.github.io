/* DIH: the squeezer (photo and video compression) and the on-device media store.
 *
 * Photos: decoded, rotated upright, shrunk to at most 1280 px on the long side and re-encoded as WebP
 * (JPEG where WebP is missing), stepping quality and size down until the file is about 120 KB. Re-encoding
 * also drops EXIF data such as GPS location.
 *
 * Videos: the browser has no built-in "convert this file" call, so the video is played silently into a
 * canvas and recorded again with MediaRecorder at a small size (480p or 360p) and a low bitrate chosen from
 * the clip length so the result is about 2 MB. This runs in real time, so a 30 second clip takes about
 * 30 seconds. Clips can be up to 60 seconds.
 *
 * Store: photos and videos are kept in IndexedDB. localStorage holds only a short "idb:<id>" reference, so
 * the roughly 5 MB localStorage limit does not fill up. Messages that arrive over the wire still carry the
 * file itself as a data URL; the store turns it into a reference on arrival and back into a data URL when
 * a message is (re)sent.
 */
(() => {
  'use strict';
  const D = (window.DIH = window.DIH || {});
  const { useState, useEffect } = React;
  const h = React.createElement;

  const CANCEL = 'cancelled';
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const kb = n => (n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
  const toURL = blob => new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = () => no(r.error);
    r.readAsDataURL(blob);
  });

  /* ---------- store (IndexedDB) ---------- */
  const ST = 'm';
  const REF = 'idb:';
  let dbp = null;
  const db = () => {
    if (!dbp) {
      dbp = new Promise((ok, no) => {
        try {
          const r = indexedDB.open('dih-media', 1);
          r.onupgradeneeded = () => r.result.createObjectStore(ST);
          r.onsuccess = () => ok(r.result);
          r.onerror = () => no(r.error);
        } catch (e) { no(e); }
      });
      dbp.catch(() => { dbp = null; });
    }
    return dbp;
  };
  const tx = (mode, fn) => db().then(d => new Promise((ok, no) => {
    const t = d.transaction(ST, mode);
    const r = fn(t.objectStore(ST));
    t.oncomplete = () => ok(r && r.result);
    t.onerror = t.onabort = () => no(t.error);
  }));

  const isRef = b => typeof b === 'string' && b.startsWith(REF);
  const get = ref => (isRef(ref) ? tx('readonly', s => s.get(ref.slice(REF.length))) : Promise.resolve(null));
  const drop = ref => (isRef(ref) ? tx('readwrite', s => s.delete(ref.slice(REF.length))).catch(() => {}) : Promise.resolve());
  const wipe = () => tx('readwrite', s => s.clear()).catch(() => {});
  const used = () => tx('readonly', s => s.getAll()).then(a => (a || []).reduce((n, b) => n + ((b && b.size) || 0), 0)).catch(() => 0);

  // Only photos and videos go to the store. If storing fails, the data URL itself is kept (old behavior).
  const keep = async (type, body) => {
    if (!/^(image|video:\d+|voice:\d+)$/.test(type) || typeof body !== 'string' || !body.startsWith('data:')) return body;
    try {
      const blob = await (await fetch(body)).blob();
      const id = Date.now().toString(36) + D.uid() + D.uid();
      await tx('readwrite', s => s.put(blob, id));
      return REF + id;
    } catch {
      return body;
    }
  };

  // Gives back the data URL to send. Rejects if the stored file is gone.
  const resolve = async body => {
    if (!isRef(body)) return body;
    const blob = await get(body);
    if (!blob) throw new Error('missing');
    return toURL(blob);
  };

  /* ---------- photos ---------- */
  const IMG = { max: 1280, floor: 480, goal: 120e3 };
  let webp;
  const hasWebp = () => {
    if (webp === undefined) webp = document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp');
    return webp;
  };

  async function squeezeImage(file) {
    if (!file || !/^image\//.test(file.type)) throw 'Choose a photo or a video.';
    if (file.type === 'image/gif') {
      // Re-encoding would stop the animation, so GIFs only get a size check.
      const url = await D.readImage(file, 800);
      return { url, before: file.size, after: file.size };
    }

    let pic, src;
    try {
      pic = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      src = URL.createObjectURL(file);
      pic = await new Promise((ok, no) => {
        const i = new Image();
        i.onload = () => ok(i);
        i.onerror = () => no('That file is not a readable image.');
        i.src = src;
      });
    }

    try {
      const W = pic.width, H = pic.height;
      const type = hasWebp() ? 'image/webp' : 'image/jpeg';
      const done = async b => ({ url: await toURL(b), before: file.size, after: b.size });
      let side = Math.min(IMG.max, Math.max(W, H)), best = null;
      for (;;) {
        const k = side / Math.max(W, H);
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(W * k));
        cv.height = Math.max(1, Math.round(H * k));
        const g = cv.getContext('2d');
        if (type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); }
        g.imageSmoothingQuality = 'high';
        g.drawImage(pic, 0, 0, cv.width, cv.height);
        for (const q of [0.8, 0.66, 0.52, 0.4]) {
          const b = await new Promise(ok => cv.toBlob(ok, type, q));
          if (!b) throw 'That file is not a readable image.';
          if (!best || b.size < best.size) best = b;
          if (b.size <= IMG.goal) return done(best);
        }
        if (side <= IMG.floor) return done(best);
        side = Math.max(IMG.floor, Math.round(side * 0.8));
      }
    } finally {
      if (src) URL.revokeObjectURL(src);
      if (pic.close) pic.close();
    }
  }

  /* ---------- videos ---------- */
  const VID = { maxSecs: 60, goal: 2.2e6, cap: 3.2e6, fps: 24, audio: 40e3 };

  const pickMime = () => {
    if (!window.MediaRecorder) return '';
    return ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm']
      .find(t => MediaRecorder.isTypeSupported(t)) || '';
  };
  const canVideo = () => !!(pickMime() && HTMLCanvasElement.prototype.captureStream);
  const even = n => Math.max(2, Math.round(n / 2) * 2);

  async function squeezeVideo(file, { onProgress = () => {}, signal } = {}) {
    if (!file || !/^video\//.test(file.type)) throw 'Choose a photo or a video.';
    const mime = pickMime();
    if (!mime || !HTMLCanvasElement.prototype.captureStream) throw 'This browser can’t compress videos, so it can’t send them.';
    const cancelled = () => signal && signal.aborted;

    const v = document.createElement('video');
    v.playsInline = true;
    v.preload = 'auto';
    // Kept in the page (invisible) so the browser keeps decoding and presenting its frames.
    v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none';
    document.body.appendChild(v);
    const objUrl = URL.createObjectURL(file);

    let ac, rec, dog, onVis, alive = false;
    const tracks = [];
    try {
      await new Promise((ok, no) => {
        const t = setTimeout(() => no('This browser can’t read that video.'), 15000);
        v.onloadeddata = () => { clearTimeout(t); ok(); };
        v.onerror = () => { clearTimeout(t); no('This browser can’t read that video.'); };
        v.src = objUrl;
      });
      const secs = v.duration;
      if (!isFinite(secs) || secs <= 0 || !v.videoWidth) throw 'This browser can’t read that video.';
      if (secs > VID.maxSecs) throw `Videos can be up to ${VID.maxSecs} seconds.`;
      if (cancelled()) throw CANCEL;

      // Longer clips get a lower bitrate (and 360p) so the result stays near the size goal.
      const vbps = Math.round(Math.min(650e3, Math.max(140e3, (VID.goal * 8) / secs - VID.audio)));
      const k = Math.min(1, (vbps < 260e3 ? 360 : 480) / Math.min(v.videoWidth, v.videoHeight));
      const cw = even(v.videoWidth * k), ch = even(v.videoHeight * k);

      const cv = document.createElement('canvas');
      cv.width = cw;
      cv.height = ch;
      const g = cv.getContext('2d', { alpha: false });
      g.drawImage(v, 0, 0, cw, ch);
      tracks.push(...cv.captureStream(VID.fps).getVideoTracks());

      // The sound goes into the recording through Web Audio and never to the speakers.
      let silent = false;
      try {
        ac = new (window.AudioContext || window.webkitAudioContext)();
        await Promise.race([ac.resume(), wait(1500)]);
        const dest = ac.createMediaStreamDestination();
        ac.createMediaElementSource(v).connect(dest);
        tracks.push(...dest.stream.getAudioTracks());
        if (ac.state !== 'running') silent = true;
      } catch {
        silent = true;
      }

      rec = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, videoBitsPerSecond: vbps, audioBitsPerSecond: VID.audio });
      const parts = [];
      rec.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
      const stopped = new Promise(ok => { rec.onstop = ok; });
      rec.start(500);

      // Pause while the page is in the background: the browser stops drawing frames there.
      onVis = () => {
        if (document.hidden) { v.pause(); if (rec.state === 'recording') rec.pause(); }
        else { if (rec.state === 'paused') rec.resume(); v.play().catch(() => {}); }
      };
      document.addEventListener('visibilitychange', onVis);

      try { await v.play(); } catch { v.muted = true; silent = true; await v.play(); }

      alive = true;
      let lastT = -1, lastP = -1;
      const tick = () => {
        if (!alive) return;
        if (v.currentTime !== lastT) { lastT = v.currentTime; g.drawImage(v, 0, 0, cw, ch); }
        const p = Math.min(99, Math.round((100 * v.currentTime) / secs));
        if (p !== lastP) { lastP = p; onProgress(p); }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);

      await new Promise((ok, no) => {
        v.onended = ok;
        v.onerror = () => no('Compression failed. Try another video.');
        if (signal) signal.addEventListener('abort', () => no(CANCEL), { once: true });
        let seen = -1, since = Date.now();
        dog = setInterval(() => {
          if (v.currentTime !== seen) { seen = v.currentTime; since = Date.now(); }
          else if (!document.hidden && Date.now() - since > 12000) no('Compression stalled. Try again.');
        }, 1000);
      });

      alive = false;
      g.drawImage(v, 0, 0, cw, ch);
      await wait(250);
      rec.stop();
      await stopped;

      // MediaRecorder reports a type like "video/webm;codecs=vp9,opus"; the comma would break a data URL.
      const blob = new Blob(parts, { type: /mp4/.test(mime) ? 'video/mp4' : 'video/webm' });
      if (!blob.size) throw 'Compression failed. Try another video.';
      if (blob.size > VID.cap) throw 'This video is still too large after compressing. Try a shorter clip.';
      onProgress(100);
      return { url: await toURL(blob), secs: Math.max(1, Math.round(secs)), before: file.size, after: blob.size, silent };
    } catch (e) {
      throw typeof e === 'string' ? e : 'Compression failed. Try another video.';
    } finally {
      alive = false;
      clearInterval(dog);
      if (onVis) document.removeEventListener('visibilitychange', onVis);
      try { if (rec && rec.state !== 'inactive') { rec.onstop = null; rec.stop(); } } catch { /* already stopped */ }
      tracks.forEach(t => t.stop());
      v.pause();
      v.onended = v.onerror = v.onloadeddata = null;
      v.removeAttribute('src');
      v.load();
      v.remove();
      URL.revokeObjectURL(objUrl);
      if (ac) ac.close().catch(() => {});
    }
  }

  /* ---------- showing stored photos and videos ---------- */
  const useSrc = body => {
    const [src, setSrc] = useState(isRef(body) ? '' : body);
    const [gone, setGone] = useState(false);
    useEffect(() => {
      setGone(false);
      if (!isRef(body)) { setSrc(body); return; }
      let dead = false, u = '';
      setSrc('');
      get(body).then(
        b => { if (dead) return; if (b) setSrc((u = URL.createObjectURL(b))); else setGone(true); },
        () => { if (!dead) setGone(true); }
      );
      return () => { dead = true; if (u) URL.revokeObjectURL(u); };
    }, [body]);
    return [src, gone];
  };

  // Recorded videos often report an unknown length, which breaks the seek bar. Seeking far ahead fixes it.
  const fixLength = v => {
    if (isFinite(v.duration)) return;
    const back = () => { v.removeEventListener('timeupdate', back); v.currentTime = 0; };
    v.addEventListener('timeupdate', back);
    v.currentTime = 1e101;
  };

  const Media = ({ m, onReady }) => {
    const [src, gone] = useSrc(m.body);
    if (gone) return h('span', { className: 'mu' }, 'This file is no longer on this device.');
    if (!src) return h('div', { className: 'mu', style: { minWidth: 160, minHeight: 90 } }, 'Loading…');
    return /^video:/.test(m.type)
      ? h('video', {
          src, controls: true, playsInline: true, preload: 'metadata',
          onClick: e => e.stopPropagation(),
          onLoadedMetadata: e => { fixLength(e.target); if (onReady) onReady(); },
        })
      : h('img', { src, loading: 'lazy', alt: m.type, onLoad: onReady });
  };

  const MediaUsage = () => {
    const [n, setN] = useState(null);
    useEffect(() => { used().then(setN); }, []);
    return h('p', null, 'Photos and videos: ', n === null ? '…' : kb(n), ' on this device');
  };

  Object.assign(D, {
    Media, MediaUsage, kb, useSrc, fixLength,
    media: { keep, resolve, drop, wipe, used, isRef },
    squeeze: { image: squeezeImage, video: squeezeVideo, canVideo, CANCEL, VID },
  });
})();
