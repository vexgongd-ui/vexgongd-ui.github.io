// Run once:  node gen-keys.mjs   then save the printed line as the VAPID_JWK secret on your Worker.
const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
console.log(JSON.stringify(await crypto.subtle.exportKey('jwk', k.privateKey)));
