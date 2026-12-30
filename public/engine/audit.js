const db = () => new Promise((ok, no) => { const r = indexedDB.open('stringhand-audits', 1); r.onupgradeneeded = () => r.result.createObjectStore('logs', { keyPath: 'session_id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function save(log) { const d = await db(); try {
    await new Promise((ok, no) => { const t = d.transaction('logs', 'readwrite'); t.objectStore('logs').put(log); t.oncomplete = () => ok(); t.onerror = () => no(t.error); });
}
finally {
    d.close();
} }
async function send(log) { const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 8000); try {
    const r = await fetch('./api/recordings/' + log.session_id + '/log', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(log), signal: controller.signal });
    if (!r.ok)
        throw Error('日志尚未同步');
}
finally {
    clearTimeout(timer);
} }
export class AuditWriter {
    log;
    last = 0;
    acknowledged = -1;
    busy = false;
    append(sessionId, songId, entries, done = false) {
        if (!this.log || this.log.session_id !== sessionId) {
            this.log = { version: 1, session_id: sessionId, song_id: songId, sample_rate: 24000, truncated: false, entries: [] };
            this.acknowledged = -1;
            this.last = 0;
        }
        for (const row of entries)
            if (this.log.entries.length < 24000)
                this.log.entries.push(row);
            else
                this.log.truncated = true;
        if (done || Date.now() - this.last >= 5000)
            void this.flush();
    }
    async flush() {
        if (this.busy || !this.log || !this.log.entries.length || this.acknowledged === this.log.entries.length)
            return;
        this.busy = true;
        this.last = Date.now();
        const snapshot = structuredClone(this.log);
        try {
            await save(snapshot);
            await send(snapshot);
            this.acknowledged = snapshot.entries.length;
        }
        catch { /* Durable local copy is retried by subsequent telemetry, reload or online. */ }
        finally {
            this.busy = false;
            if (this.log.entries.length > snapshot.entries.length)
                void this.flush();
        }
    }
}
// No microphone bytes, titles, or lyrics enter this store or endpoint.
export async function retryAudits() { const d = await db(); try {
    const all = await new Promise((ok, no) => { const r = d.transaction('logs').objectStore('logs').getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    for (const log of all)
        await send(log).catch(() => { });
}
finally {
    d.close();
} }
if (typeof window !== 'undefined') {
    addEventListener('online', () => void retryAudits().catch(() => { }));
    void retryAudits().catch(() => { });
}
