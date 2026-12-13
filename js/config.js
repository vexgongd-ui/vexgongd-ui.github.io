/* DIH: network settings. A TURN relay is what lets two phones on mobile data reach each other. */
(() => {
  const D = (window.DIH = window.DIH || {});
  D.config = {
    server: '', // your DIH worker, e.g. 'https://dih.yourname.workers.dev'
    turn: [],   // or a provider's relay: [{ urls: ['turn:HOST:3478', 'turns:HOST:443?transport=tcp'], username: '', credential: '' }]
  };
  D.ice = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }, ...D.config.turn];
})();
