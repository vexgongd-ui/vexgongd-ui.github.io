# vexgongd-ui.github.io
DIH - private peer-to-peer messenger (static site)

## Mobile data and calls
Phones on mobile data usually need a TURN relay. Either:
- deploy `server/worker.js`, add the secrets `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` (Cloudflare Realtime TURN), and set `server` in `js/config.js`; or
- paste a relay from any TURN provider into `turn` in `js/config.js`.
