/** Bounded harmonic view only: no lyric, title, section display names, audio or full score. */
export function agentProjection(state) { const s = state.session; return s ? { sessionId: s.sessionId, songId: s.songId, playback: s.playback, mode: s.mode ?? 'score', pendingIntents: s.pendingIntents ?? [], finishReason: s.finishReason, lastAcoustics: s.lastAcoustics, pausedReason: s.pausedReason, position: { sectionId: s.position.sectionId, phraseIndex: s.position.phraseIndex }, guitar: { style: s.guitar.style, energy: s.guitar.energy, currentChord: s.guitar.currentChord }, harmony: (state.harmony ?? []).filter(p => p.phraseIndex >= s.position.phraseIndex && p.phraseIndex <= s.position.phraseIndex + 2).slice(0, 3).map(p => ({ phraseIndex: p.phraseIndex, sectionId: p.sectionId, mode: p.mode, bars: p.bars.map(b => ({ barOffset: b.barOffset, chords: b.chords.map(c => ({ chordIndex: c.chordIndex, chord: c.chord, originalChord: c.originalChord, beatLength: c.beatLength })) })) })), pendingIntent: s.pendingIntent ?? null, eventCursor: s.eventCursor, listening: s.listening ? { enabled: s.listening.enabled, active: s.listening.active, longSilence: s.listening.longSilence, mode: s.listening.mode } : undefined } : null; }
export class GuitarBridge {
    runtime;
    ws;
    timer;
    retry;
    closed = false;
    hello;
    reject;
    lastMessage = 0;
    online = () => { if (this.closed)
        return; if (this.ws) {
        this.ws.onclose = null;
        this.ws.close();
    } this.open(); };
    owner = crypto.randomUUID();
    sessionId = '';
    lastSent = 0;
    lastEvent = 0;
    heartbeat = new Map();
    firstAck;
    acknowledgeReady;
    onConnection = () => { };
    constructor(runtime) {
        this.runtime = runtime;
        addEventListener('online', this.online);
        this.firstAck = new Promise(resolve => { this.acknowledgeReady = resolve; });
    }
    async connect() { return new Promise((resolve, reject) => { const timer = setTimeout(() => { this.closed = true; this.ws?.close(); reject(new Error('连接超时，请重新递琴')); }, 20000); this.hello = x => { clearTimeout(timer); resolve(x); }; this.reject = e => { clearTimeout(timer); reject(e); }; this.open(); }); }
    send(value) { if (this.ws?.readyState === WebSocket.OPEN)
        this.ws.send(JSON.stringify(value)); }
    ping() { const nonce = crypto.randomUUID(); this.heartbeat.set(nonce, Date.now()); if (this.heartbeat.size > 20)
        this.heartbeat.delete(this.heartbeat.keys().next().value); this.send({ type: 'heartbeat', nonce }); }
    open() {
        if (this.closed)
            return;
        const url = new URL('./api/ws', location.href);
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = this.ws = new WebSocket(url);
        const timeout = setTimeout(() => ws.close(), 12000);
        ws.onopen = () => { if (ws !== this.ws) {
            ws.close();
            return;
        } this.lastMessage = Date.now(); clearTimeout(timeout); this.send({ type: 'hello', owner: this.owner, sessionId: this.sessionId || null }); this.ping(); };
        ws.onmessage = async ({ data }) => {
            if (ws !== this.ws)
                return;
            this.lastMessage = Date.now();
            const d = JSON.parse(data);
            if (d.type === 'hello') {
                this.sessionId = d.sessionId;
                this.hello?.({ sessionId: d.sessionId, cursor: d.cursor });
                this.hello = undefined;
                this.reject = undefined;
                this.onConnection(true, '吉他已连接');
                this.publish(this.runtime.state, true);
            }
            else if (d.type === 'lease') {
                const sent = this.heartbeat.get(d.nonce);
                if (sent !== undefined) {
                    this.runtime.lease(sent + 30000);
                    this.heartbeat.delete(d.nonce);
                }
            }
            else if (d.type === 'ack') {
                this.runtime.ack(d.localSeq, d.cursor);
                this.acknowledgeReady();
            }
            else if (d.type === 'command') {
                try {
                    if (d.sessionId !== this.runtime.state.session?.sessionId)
                        throw new Error('session 已改变');
                    await this.runtime.command(d.op, { ...d.args, id: d.id, source: 'agent' });
                    this.send({ type: 'command_ack', id: d.id, ok: true });
                }
                catch (e) {
                    this.send({ type: 'command_ack', id: d.id, ok: false, error: e instanceof Error ? e.message : '命令未执行' });
                }
            }
            else if (d.type === 'error') {
                this.onConnection(false, d.message);
                this.reject?.(new Error(d.message));
                this.reject = undefined;
                if (d.fatal) {
                    this.closed = true;
                    this.runtime.lease(0);
                    ws.close();
                }
            }
        };
        ws.onclose = () => { clearTimeout(timeout); if (ws !== this.ws)
            return; if (this.timer)
            clearInterval(this.timer); if (!this.closed) {
            this.onConnection(false, '连接暂断，吉他会短暂继续；超时后安全暂停');
            this.retry = setTimeout(() => this.open(), 2000);
        } };
        if (this.timer)
            clearInterval(this.timer);
        this.timer = setInterval(() => { if (ws.readyState === WebSocket.OPEN && Date.now() - this.lastMessage > 12000) {
            ws.onclose = null;
            ws.close();
            this.onConnection(false, '连接没有回执，正在重新接上');
            this.open();
            return;
        } this.ping(); this.publish(this.runtime.state, true); }, 5000);
    }
    publish(state, force = false) { if (!state.session || state.session.sessionId !== this.sessionId)
        return; const event = state.events.at(-1)?.localSeq ?? 0; if (force || Date.now() - this.lastSent > 950 || event !== this.lastEvent) {
        this.lastSent = Date.now();
        this.lastEvent = event;
        this.send({ type: 'snapshot', state: agentProjection(state), events: state.events.slice(0, 128) });
    } }
    async handoff() { let timeout; try {
        await Promise.race([this.firstAck, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('吉他状态尚未确认，请重试')), 8000); })]);
    }
    finally {
        clearTimeout(timeout);
    } const r = await fetch('./api/handoff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ owner: this.owner, sessionId: this.sessionId }) }); const data = await r.json(); if (!r.ok)
        throw new Error(data.detail || '递琴失败'); return data; }
    async close() { this.closed = true; removeEventListener('online', this.online); if (this.timer)
        clearInterval(this.timer); if (this.retry)
        clearTimeout(this.retry); await this.runtime.close(); this.send({ type: 'release' }); this.ws?.close(); }
}
