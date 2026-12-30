const CACHE='stringhand-v020';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('stringhand-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
// No protected responses or credentials are persisted. An already loaded instrument
// keeps playing offline; a fresh page load deliberately requires server authorization.

