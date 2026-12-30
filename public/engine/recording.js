import { AuditWriter } from './audit.js';
const database = () => new Promise((resolve, reject) => { const r = indexedDB.open('stringhand-recordings', 1); r.onupgradeneeded = () => r.result.createObjectStore('takes', { keyPath: 'id' }); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
export async function saveTake(take) { const db = await database(); try {
    await new Promise((resolve, reject) => { const t = db.transaction('takes', 'readwrite'); t.objectStore('takes').put(take); t.oncomplete = () => resolve(); t.onerror = () => reject(t.error); });
}
finally {
    db.close();
} }
export async function listTakes() { const db = await database(); try {
    return await new Promise((resolve, reject) => { const r = db.transaction('takes').objectStore('takes').getAll(); r.onsuccess = () => resolve(r.result.sort((a, b) => b.created - a.created)); r.onerror = () => reject(r.error); });
}
finally {
    db.close();
} }
export function wav(parts, rate = 24000) { const size = parts.reduce((n, p) => n + p.byteLength, 0), h = new ArrayBuffer(44), v = new DataView(h); const text = (s, n) => { for (let i = 0; i < s.length; i++)
    v.setUint8(n + i, s.charCodeAt(i)); }; text('RIFF', 0); v.setUint32(4, size + 36, true); text('WAVEfmt ', 8); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text('data', 36); v.setUint32(40, size, true); return new Blob([h, ...parts.map(p => p.buffer)], { type: 'audio/wav' }); }
export class Recorder {
    uploadVocal;
    audit = new AuditWriter();
    g = [];
    v = [];
    logs = [];
    id = '';
    song = '';
    onSaved = () => { };
    onError = () => { };
    constructor(uploadVocal) {
        this.uploadVocal = uploadVocal;
    }
    message(d) {
        if (d.sessionId && d.songId && (d.type === 'telemetry' || d.type === 'record_done'))
            this.audit.append(d.sessionId, d.songId, d.log ?? [], d.type === 'record_done');
        if (d.type === 'record_start') {
            this.id = d.sessionId;
            this.song = d.songId;
            this.g = [];
            this.v = [];
            this.logs = [];
        }
        if (d.type === 'pcm') {
            this.g.push(d.g);
            if (d.v)
                this.v.push(d.v);
        }
        if (d.type === 'telemetry' || d.type === 'record_done')
            for (const row of d.log ?? [])
                if (this.logs.length < 24000)
                    this.logs.push(row);
        if (d.type === 'record_done')
            void this.finish(d.truncated).catch(() => this.onError('录音未能写入设备存储，请检查剩余空间。'));
    }
    async finish(truncated) {
        if (!this.id || !this.g.length)
            return;
        const take = { id: this.id, songId: this.song, created: Date.now(), guitar: wav(this.g), ...(this.v.length ? { vocal: wav(this.v) } : {}), log: new Blob([JSON.stringify({ version: 1, session_id: this.id, song_id: this.song, sample_rate: 24000, truncated, entries: this.logs })], { type: 'application/json' }), uploadVocal: this.uploadVocal, truncated };
        await saveTake(take);
        this.g = [];
        this.v = [];
        this.logs = [];
        this.onSaved(take);
    }
}
const uploading = new Set();
export async function uploadTake(t) {
    if (uploading.has(t.id) || t.uploaded)
        return;
    uploading.add(t.id);
    const base = './api/recordings/' + encodeURIComponent(t.id);
    const request = async (url, init) => { const r = await fetch(url, init); if (!r.ok)
        throw new Error('录音上传未完成，已保留本地副本'); return r; };
    try {
        await request(base + '/begin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ song_id: t.songId, upload_vocal: !!(t.vocal && t.uploadVocal) }) });
        await request(base + '/engine-log.json', { method: 'PUT', body: t.log });
        await request(base + '/guitar.wav', { method: 'PUT', body: t.guitar });
        if (t.vocal && t.uploadVocal)
            await request(base + '/vocal.wav', { method: 'PUT', body: t.vocal });
        const r = await request(base + '/finish', { method: 'POST' }), data = await r.json();
        t.remote = data.path;
        t.uploaded = true;
        await saveTake(t);
        return data;
    }
    finally {
        uploading.delete(t.id);
    }
}
