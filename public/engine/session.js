import { compileComposition, seededRandom } from './composition.js';
import { makeBar, VOICINGS, chordRoot } from './brain.js';
import { GuitarSynth } from './synth.js';
import { validateScore, validateIntent, sectionMode, STYLES } from './score.js';
export class SessionRuntime {
    sampleRate;
    random;
    now;
    synth;
    score = null;
    session = null;
    clock = 0;
    boundary = 0;
    barStart = 0;
    notes = [];
    noteIndex = 0;
    current = null;
    next = null;
    resumeBar = 0;
    endingStarted = false;
    endFrame = 0;
    localSeq = 0;
    outbox = [];
    queued = new Map();
    intentIds = new Map();
    afterNext = null;
    compilationCache = new Map();
    arrangement = undefined;
    seed = 42;
    improvMaterials = null;
    improvBars = null;
    improvLength = 4;
    busy = false;
    log = [];
    startedFrame = 0;
    lastChordBar = -1;
    lastChordValue = '';
    lastChordPlayback = '';
    stats = { frames: 0, squares: 0, voiced: 0, pauses: 0, quiet: 0, wasVoiced: false };
    record(type, data = {}) { if (this.log.length < 8192)
        this.log.push({ type, at_ms: Math.max(0, (this.clock - this.startedFrame) * 1000 / this.sampleRate), ...data }); }
    drainLog() { const rows = this.log; this.log = []; return rows; }
    barAt(index) {
        if (!this.improvBars)
            return this.score?.bars[index];
        const phrase = Math.floor(index / this.improvLength);
        let base = this.improvBars, material = this.improvMaterials;
        for (const [p, intent] of [...this.queued].sort((a, b) => a[0] - b[0]))
            if (p <= phrase && intent.progression) {
                material = intent.progression;
                base = intent.progression.map(b => { let beatStart = 0; return b.chords.map(c => { const x = { ...c, beatStart }; beatStart += c.beatLength; return x; }); });
            }
        return { ...(material?.[index % this.improvLength] ?? {}), index, sectionId: 'improv', phraseIndex: phrase, chords: base[index % this.improvLength].map(c => ({ ...c })) };
    }
    configureImprov(bpm, barsPerPhrase, sessionId, cursor = 0) {
        if (!Number.isInteger(barsPerPhrase) || barsPerPhrase < 1 || barsPerPhrase > 16)
            throw new Error('每句须为1–16小节');
        const bars = Array.from({ length: barsPerPhrase }, (_, index) => ({ index, sectionId: 'improv', phraseIndex: 0, chords: [{ chord: 'C', beatStart: 0, beatLength: 4 }] }));
        this.configure({ id: 'improv', title: '即兴', bpm, key: 'C', timeSignature: [4, 4], sections: [{ id: 'improv', name: '即兴', startBar: 0, endBar: barsPerPhrase - 1, mode: 'vocal' }], bars }, sessionId, cursor);
        this.improvLength = barsPerPhrase;
        this.improvBars = bars.map(b => b.chords);
        this.session.mode = 'improv';
    }
    finishStats() {
        const s = this.session;
        if (s.listening.mode === 'vocal' && this.stats.frames) {
            const a = this.stats;
            s.lastAcoustics = { phraseIndex: s.position.phraseIndex, duration_ms: Math.round(a.frames * 1000 / this.sampleRate), rms: Math.sqrt(a.squares / a.frames), voiced_fraction: a.voiced / a.frames, pause_count: a.pauses };
            this.record('acoustics', { ...s.lastAcoustics });
        }
        this.stats = { frames: 0, squares: 0, voiced: 0, pauses: 0, quiet: 0, wasVoiced: false };
    }
    silentFrames = 0;
    acousticEvents = 0;
    sectionEvents = 0;
    duck = 1;
    expressionChord = null;
    constructor(sampleRate, regions, random = Math.random, now = Date.now) {
        this.sampleRate = sampleRate;
        this.random = random;
        this.now = now;
        this.synth = new GuitarSynth(sampleRate, regions);
    }
    configure(score, sessionId, cursor = 0) {
        if (this.session && !['idle', 'ended'].includes(this.session.playback))
            throw new Error('已有演奏正在进行');
        this.compilationCache.clear();
        this.improvBars = null;
        this.improvMaterials = null;
        this.arrangement = undefined;
        this.seed = score.seed ?? 42;
        this.queued.clear();
        this.intentIds.clear();
        this.afterNext = null;
        this.log = [];
        this.lastChordBar = -1;
        this.lastChordValue = '';
        this.lastChordPlayback = '';
        this.stats = { frames: 0, squares: 0, voiced: 0, pauses: 0, quiet: 0, wasVoiced: false };
        this.score = validateScore(score);
        const b = this.score.bars[0];
        this.current = null;
        this.next = null;
        this.outbox = [];
        this.localSeq = 0;
        this.silentFrames = 0;
        this.acousticEvents = 0;
        this.sectionEvents = 0;
        this.duck = 1;
        this.expressionChord = null;
        this.session = { mode: 'score', pendingIntents: [], sessionId, songId: score.id, playback: 'idle', position: { sectionId: b.sectionId, phraseIndex: b.phraseIndex, barIndex: 0, beat: 0 }, guitar: { style: 'gentle_strum', energy: .32, currentChord: b.chords[0].chord }, phraseQueue: { current: null, next: null }, eventCursor: cursor, waitPending: false, resumePending: false, listening: { enabled: false, active: false, heard: false, longSilence: false, mode: sectionMode(this.score.sections.find(x => x.id === b.sectionId)) }, waitReason: null };
    }
    acknowledge(seq, cursor) { this.outbox = this.outbox.filter(e => e.localSeq > seq); if (this.session)
        this.session.eventCursor = Math.max(this.session.eventCursor, cursor); }
    events() { return this.outbox.map(e => ({ ...e })); }
    emit(type) {
        const s = this.session;
        // A session has at most 8 section events + 7 acoustic edges + one finish.
        // Suppression never suppresses local reflexes or state updates.
        if (type === 'section_started') {
            if (this.sectionEvents++ >= 8)
                return;
        }
        else if (type !== 'song_finished') {
            if (this.acousticEvents >= 7)
                return;
            this.acousticEvents++;
        }
        this.outbox.push({ localSeq: ++this.localSeq, type, session_id: s.sessionId, phrase: s.position.phraseIndex, section: s.position.sectionId, timestamp: this.now(), ...(type === 'song_finished' ? { reason: s.finishReason } : {}) });
    }
    plan(startBar, style, energy, intent) {
        const score = this.score;
        if (!this.barAt(startBar))
            return null;
        const phraseIndex = this.barAt(startBar).phraseIndex;
        let endBar = startBar;
        while (this.barAt(endBar + 1)?.phraseIndex === phraseIndex)
            endBar++;
        const bars = new Map(), chords = new Map(), timings = new Map(), decisions = new Map();
        let material, offset = 0;
        if (this.improvBars) {
            let arrangement = this.arrangement;
            for (const [p, q] of [...this.queued].sort((a, b) => a[0] - b[0]))
                if (p <= phraseIndex && q.arrangement)
                    arrangement = q.arrangement;
            const authored = Array.from({ length: endBar - startBar + 1 }, (_, j) => { const b = this.barAt(startBar + j); return { ...b, index: j, phraseIndex: 0, chords: b.chords.map((c, k) => ({ ...c, chord: intent?.harmony?.find(h => h.bar_offset === j && h.chord_index === k)?.chord ?? c.chord })) }; });
            material = { bpm: score.bpm, key: score.key, timeSignature: score.timeSignature, arrangement, sections: [{ id: 'improv', name: 'improv', startBar: 0, endBar: authored.length - 1 }], bars: authored };
            offset = startBar;
        }
        else {
            material = JSON.parse(JSON.stringify(score));
            for (let i = startBar; i <= endBar; i++) {
                material.bars[i].chords = material.bars[i].chords.map((c, k) => ({ ...c, chord: intent?.harmony?.find(h => h.bar_offset === i - startBar && h.chord_index === k)?.chord ?? c.chord }));
                if (intent?.arrangement)
                    material.bars[i].arrangement = { ...intent.arrangement, ...Object.fromEntries(['melody', 'melody_targets', 'breath', 'fill'].filter(k => intent.arrangement[k]).map(k => [k, intent.arrangement[k].filter((n) => (n.bar ?? 0) === i - startBar).map((n) => ({ ...n, bar: 0 }))])) };
            }
        }
        const key = JSON.stringify([material, style, energy, this.seed]);
        let compiled = this.compilationCache.get(key);
        if (!compiled) {
            compiled = compileComposition(material, style, energy, seededRandom(this.seed));
            if (this.compilationCache.size >= 16)
                this.compilationCache.delete(this.compilationCache.keys().next().value);
            this.compilationCache.set(key, compiled);
        }
        for (let i = startBar; i <= endBar; i++) {
            const j = i - offset, t = compiled.log.find(x => x.type === 'bar' && x.bar === j);
            timings.set(i, t);
            bars.set(i, compiled.notes.filter(n => n.bar === j).map(n => ({ ...n, offsetMs: n.atMs - t.at_ms })));
            chords.set(i, material.bars[j].chords);
            decisions.set(i, compiled.log.filter(x => x.type === 'arrangement' && x.bar === j).map(x => ({ ...x, bar: i, offsetMs: x.at_ms - t.at_ms })));
        }
        return { phraseIndex, startBar, endBar, bars, chords, timings, decisions };
    }
    publishQueue() { const view = (p) => p ? { phraseIndex: p.phraseIndex, startBar: p.startBar, endBar: p.endBar } : null; this.session.phraseQueue = { current: view(this.current), next: view(this.next) }; }
    prepareNext() {
        const s = this.session;
        let style = s.guitar.style, energy = s.guitar.energy;
        const build = (start) => { const p = this.barAt(start)?.phraseIndex; if (p === undefined)
            return null; const intent = this.queued.get(p); style = intent?.style ?? style; energy = intent?.energy ?? energy; return this.plan(start, style, energy, intent); };
        this.next = build(this.current.endBar + 1);
        this.afterNext = this.next ? build(this.next.endBar + 1) : null;
        s.pendingIntent = this.next ? this.queued.get(this.next.phraseIndex) : undefined;
        s.pendingIntents = [...this.queued.values()].map(x => JSON.parse(JSON.stringify(x)));
        this.publishQueue();
    }
    currentChords() { return this.current?.chords.get(this.session.position.barIndex) ?? this.barAt(this.session.position.barIndex).chords; }
    harmonyPreview() {
        if (!this.session || !this.score || ['ending', 'ended'].includes(this.session.playback))
            return [];
        const phrase = this.session.position.phraseIndex, plans = [this.current, this.next, this.afterNext];
        return [phrase, phrase + 1, phrase + 2].flatMap(p => {
            const start = this.improvBars ? p * this.improvLength : this.score.bars.findIndex(b => b.phraseIndex === p);
            if (start < 0)
                return [];
            const bars = [];
            for (let i = start; this.barAt(i)?.phraseIndex === p; i++)
                bars.push(this.barAt(i));
            const plan = plans.find(x => x?.phraseIndex === p), section = this.score.sections.find(s => s.id === bars[0].sectionId);
            return [{ phraseIndex: p, sectionId: section.id, mode: sectionMode(section), bars: bars.map((b, i) => ({ barOffset: i, chords: (plan?.chords.get(b.index) ?? b.chords).map((c, k) => ({ chordIndex: k, chord: c.chord, originalChord: b.chords[k]?.chord ?? c.chord, beatLength: c.beatLength })) })) }];
        });
    }
    start(style = 'gentle_strum', energy = .32, bpm, barsPerPhrase, timeSignature, progression, arrangement, seed) {
        const s = this.session;
        if (!s || !this.score)
            throw new Error('请先在页面递出吉他');
        if (s.playback !== 'idle')
            throw new Error('此 session 已开始；重播需在页面重新递琴');
        if (progression) {
            if (s.mode !== 'improv' || progression.length !== (barsPerPhrase ?? this.improvLength))
                throw new Error('开场 progression 仅用于即兴，长度须等于每句小节数');
            validateIntent({ apply_at: 'next_phrase', session_id: s.sessionId, target_phrase: 0, progression, arrangement });
            compileComposition({ arrangement, bpm: bpm ?? this.score.bpm, timeSignature: [4, 4], sections: [{ id: 'improv', name: 'improv', startBar: 0, endBar: progression.length - 1 }], bars: progression.map((b, i) => { let beatStart = 0; return { ...b, index: i, sectionId: 'improv', phraseIndex: 0, chords: b.chords.map(c => { const x = { ...c, beatStart }; beatStart += c.beatLength; return x; }) }; }) }, style, energy);
        }
        if (bpm !== undefined || barsPerPhrase !== undefined || timeSignature !== undefined) {
            if (s.mode !== 'improv' || timeSignature && JSON.stringify(timeSignature) !== '[4,4]')
                throw new Error('即兴启动参数仅支持4/4');
            const listening = s.listening.enabled;
            this.configureImprov(bpm ?? this.score.bpm, barsPerPhrase ?? this.improvLength, s.sessionId, s.eventCursor);
            this.microphone(listening);
            return this.start(style, energy, undefined, undefined, undefined, progression, arrangement, seed);
        }
        if (!STYLES.includes(style) || !Number.isFinite(energy) || energy < 0 || energy > 1)
            throw new Error('弹法或力度无效');
        if (progression) {
            this.improvMaterials = JSON.parse(JSON.stringify(progression));
            this.improvBars = progression.map(b => { let beatStart = 0; return b.chords.map(c => { const x = { ...c, beatStart }; beatStart += c.beatLength; return x; }); });
        }
        this.arrangement = arrangement;
        this.seed = seed ?? this.score.seed ?? 42;
        this.current = this.plan(0, style, energy);
        s.guitar.style = style;
        s.guitar.energy = energy;
        this.prepareNext();
        this.startedFrame = this.clock;
        this.record('start', { song_id: s.songId, mode: s.mode, bpm: this.score.bpm, bars: this.improvBars ? null : this.score.bars.length });
        s.playback = 'playing';
        this.boundary = this.clock;
        this.endingStarted = false;
        this.enterBar(0, true);
    }
    intent(intent, commandId) {
        const s = this.session;
        if (!s || !['playing', 'vamping', 'paused'].includes(s.playback))
            throw new Error('当前不能排演奏意图');
        const valid = validateIntent(intent);
        if (valid.arrangement && valid.arrangement.variation === undefined)
            valid.arrangement.variation = (valid.target_phrase ?? this.next?.phraseIndex ?? 0) % 2 ? 'A_prime' : 'contrast';
        const target = valid.target_phrase ?? this.next?.phraseIndex;
        const plan = [this.next, this.afterNext].find(p => p && p.phraseIndex === target);
        if (!plan)
            throw new Error('目标已错过或不在未来两句，请重新读取 state');
        if (valid.session_id !== undefined && valid.session_id !== s.sessionId)
            throw new Error('session 已改变，请重新读取 state');
        if (valid.progression && (!this.improvBars || valid.progression.length !== this.improvLength))
            throw new Error('整句 progression 仅用于即兴，长度须等于每句小节数');
        const seen = new Set();
        for (const h of valid.harmony ?? []) {
            const bar = this.barAt(plan.startBar + h.bar_offset), base = bar?.chords[h.chord_index], key = h.bar_offset + ':' + h.chord_index;
            if (!base || bar.phraseIndex !== plan.phraseIndex || seen.has(key))
                throw new Error('替换位置不存在或重复');
            if (!this.improvBars && chordRoot(base.chord) !== chordRoot(h.chord))
                throw new Error('曲谱模式只允许同根和声换色');
            seen.add(key);
        }
        if (valid.progression)
            compileComposition({ arrangement: valid.arrangement ?? this.arrangement, bpm: this.score.bpm, timeSignature: [4, 4], sections: [{ id: 'improv', name: 'improv', startBar: 0, endBar: valid.progression.length - 1 }], bars: valid.progression.map((b, i) => { let beatStart = 0; return { ...b, index: i, sectionId: 'improv', phraseIndex: 0, chords: b.chords.map(c => { const x = { ...c, beatStart }; beatStart += c.beatLength; return x; }) }; }) }, valid.style ?? s.guitar.style, valid.energy ?? s.guitar.energy);
        if (this.intentIds.has(plan.phraseIndex))
            this.record('intent', { status: 'rejected', target_phrase: plan.phraseIndex, command_id: this.intentIds.get(plan.phraseIndex), reason: 'superseded' });
        const old = this.queued.get(plan.phraseIndex);
        this.queued.set(plan.phraseIndex, { ...old, ...valid, target_phrase: plan.phraseIndex });
        try {
            this.prepareNext();
        }
        catch (e) {
            if (old)
                this.queued.set(plan.phraseIndex, old);
            else
                this.queued.delete(plan.phraseIndex);
            this.prepareNext();
            throw e;
        }
        if (commandId)
            this.intentIds.set(plan.phraseIndex, commandId);
        this.record('intent', { status: 'queued', target_phrase: plan.phraseIndex, intent: valid, ...(commandId ? { command_id: commandId } : {}) });
        this.prepareNext();
    }
    wait() { const s = this.session; if (!s || !['playing', 'vamping'].includes(s.playback))
        return; s.waitReason = 'manual'; if (s.playback === 'playing')
        s.waitPending = true; s.resumePending = false; }
    resume() { const s = this.session; if (!s)
        return; s.waitReason = null; s.listening.longSilence = false; this.silentFrames = 0; if (s.playback === 'playing' && s.waitPending) {
        s.waitPending = false;
        return;
    } if (s.playback === 'vamping')
        s.resumePending = true;
    else if (s.playback === 'paused') {
        s.playback = 'playing';
        this.boundary = this.clock;
        this.enterBar(this.resumeBar, false);
    } }
    microphone(enabled) {
        const s = this.session;
        if (!s)
            return;
        s.listening.enabled = enabled;
        s.listening.active = false;
        this.silentFrames = 0;
        if (!enabled) {
            if (s.waitReason === 'silence')
                this.resume();
            s.listening.longSilence = false;
        }
    }
    acoustic(active, frames, rms = 0) {
        const s = this.session;
        if (!s || !s.listening.enabled || !['playing', 'vamping'].includes(s.playback))
            return;
        if (s.listening.mode === 'instrumental') {
            s.listening.active = false;
            this.silentFrames = 0;
            return;
        }
        s.listening.active = active;
        if (s.playback === 'playing') {
            const a = this.stats;
            a.frames += frames;
            a.squares += rms * rms * frames;
            if (active) {
                a.voiced += frames;
                a.wasVoiced = true;
                a.quiet = 0;
            }
            else if (a.wasVoiced) {
                a.quiet += frames;
                if (a.quiet >= this.sampleRate * .4) {
                    a.pauses++;
                    a.wasVoiced = false;
                }
            }
        }
        if (active) {
            this.silentFrames = 0;
            if (!s.listening.heard) {
                s.listening.heard = true;
                this.emit('user_started_singing');
            }
            else if (s.listening.longSilence) {
                s.listening.longSilence = false;
                this.emit('user_resumed_singing');
            }
            if (s.waitReason === 'silence')
                this.resume();
        }
        else if (s.listening.heard && !s.listening.longSilence) {
            this.silentFrames += frames;
            if (this.silentFrames >= this.sampleRate * 8) {
                s.listening.longSilence = true;
                this.emit('user_stopped_for_long');
                if (s.playback === 'playing' && s.waitReason !== 'manual') {
                    s.waitReason = 'silence';
                    s.waitPending = true;
                }
            }
        }
    }
    action(type) {
        const s = this.session;
        if (!s || s.playback !== 'playing' || !this.current)
            throw new Error('演奏中才接受表情动作');
        if (s.pendingAction)
            throw new Error('已有一个表情动作等待演奏');
        const endStart = this.barStart + Array.from({ length: this.current.endBar - s.position.barIndex }, (_, j) => this.current.timings.get(s.position.barIndex + j).duration_ms).reduce((a, b) => a + b, 0) * this.sampleRate / 1000;
        const endTiming = this.current.timings.get(this.current.endBar);
        const lastBeat = endTiming.beat_times.at(-2);
        // A late request belongs to the following phrase, never behind the audio cursor.
        const phrase = this.clock >= endStart + this.sampleRate * lastBeat / 1000 ? this.next?.phraseIndex : this.current.phraseIndex;
        if (phrase === undefined)
            throw new Error('尾声已经来不及加入动作');
        s.pendingAction = { type, phrase };
    }
    pause(reason = 'manual') { const s = this.session; if (!s || !['playing', 'vamping', 'ending'].includes(s.playback))
        return; this.resumeBar = s.position.barIndex; s.pausedReason = reason; this.record('pause', { reason }); s.playback = 'paused'; s.waitPending = false; s.resumePending = false; this.notes = []; this.noteIndex = 0; this.synth.release(.12); }
    stop(reason = 'user_stop') { const s = this.session; if (!s || s.playback === 'ended' || s.playback === 'ending')
        return; s.finishReason = reason; this.record('stop', { reason }); this.finishStats(); s.pendingAction = undefined; if (s.playback === 'idle') {
        s.playback = 'ended';
        this.emit('song_finished');
        return;
    } const wasPaused = s.playback === 'paused'; s.playback = 'ending'; s.waitPending = false; s.resumePending = false; s.pendingIntent = undefined; this.endingStarted = false; if (wasPaused)
        this.boundary = this.clock; }
    enterBar(index, first = false) {
        this.expressionChord = null;
        const s = this.session, score = this.score;
        if (!this.barAt(index)) {
            s.finishReason = 'score_end';
            this.finishStats();
            s.playback = 'ending';
            this.beginEnding();
            return;
        }
        const bar = this.barAt(index), oldSection = s.position.sectionId;
        if (this.current?.phraseIndex !== bar.phraseIndex) {
            this.finishStats();
            const intent = this.queued.get(bar.phraseIndex);
            if (intent) {
                s.guitar.style = intent.style ?? s.guitar.style;
                s.guitar.energy = intent.energy ?? s.guitar.energy;
                this.record('intent', { status: 'applied', target_phrase: bar.phraseIndex, intent, ...(this.intentIds.has(bar.phraseIndex) ? { command_id: this.intentIds.get(bar.phraseIndex) } : {}) });
            }
            if (intent?.arrangement)
                this.arrangement = intent.arrangement;
            this.current = this.next?.phraseIndex === bar.phraseIndex ? this.next : this.plan(index, s.guitar.style, s.guitar.energy, intent);
            if (this.improvBars) {
                this.improvMaterials = Array.from({ length: this.improvLength }, (_, j) => ({ ...this.barAt(index + j) }));
                this.improvBars = [...this.current.chords.values()].map(cs => cs.map(c => ({ ...c })));
            }
            this.queued.delete(bar.phraseIndex);
            this.intentIds.delete(bar.phraseIndex);
            this.prepareNext();
        }
        s.position = { sectionId: bar.sectionId, phraseIndex: bar.phraseIndex, barIndex: index, beat: 0 };
        s.guitar.currentChord = this.currentChords()[0].chord;
        const mode = sectionMode(score.sections.find(x => x.id === bar.sectionId));
        if (first || mode !== s.listening.mode) {
            s.listening.mode = mode;
            this.silentFrames = 0;
            s.listening.active = false;
            s.listening.longSilence = false;
            if (s.waitReason === 'silence') {
                s.waitReason = null;
                s.waitPending = false;
            }
        }
        this.notes = this.current.bars.get(index).map(e => ({ ...e }));
        this.noteIndex = 0;
        this.barStart = this.boundary;
        this.boundary += this.sampleRate * this.current.timings.get(index).duration_ms / 1000;
        for (const d of this.current.decisions.get(index) ?? []) {
            const { offsetMs, at_ms, ...data } = d;
            this.record('arrangement', { ...data, at_ms: (this.barStart - this.startedFrame) * 1000 / this.sampleRate + offsetMs });
        }
        if (!first && this.barAt(index - 1)?.chords.at(-1)?.chord !== bar.chords[0].chord)
            this.synth.noise('noise', .035);
        // Compiled string lifetimes carry ringing notes through empty bars.
        if (first || this.current.startBar === index)
            this.record('phrase_start', { phrase: bar.phraseIndex, section: bar.sectionId, style: s.guitar.style, energy: s.guitar.energy });
        if (first || oldSection !== bar.sectionId)
            this.emit('section_started');
    }
    gesture(chord, pattern, energy) {
        if (Object.hasOwn(VOICINGS, chord))
            return makeBar({ chord, pattern, energy }, this.score.bpm, this.random);
        const p = compileComposition({ bpm: this.score.bpm, timeSignature: [4, 4], sections: [{ id: 'a', name: 'a', startBar: 0, endBar: 0 }], bars: [{ index: 0, sectionId: 'a', phraseIndex: 0, chords: [{ chord, beatStart: 0, beatLength: 4 }] }] }, pattern, energy, this.random);
        return p.notes.map(n => ({ ...n, offsetMs: n.atMs }));
    }
    beginVamp() {
        const s = this.session;
        s.playback = 'vamping';
        s.waitPending = false;
        if (this.expressionChord) {
            s.guitar.currentChord = this.currentChords().at(-1).chord;
            this.expressionChord = null;
        }
        this.notes = this.gesture(s.guitar.currentChord, 'fingerpick', s.waitReason === 'silence' ? .06 : .12);
        this.noteIndex = 0;
        this.barStart = this.boundary;
        this.boundary += this.sampleRate * 240 / this.score.bpm;
    }
    beginEnding() {
        const s = this.session;
        s.playback = 'ending';
        s.pendingIntent = undefined;
        s.pendingIntents = [];
        for (const [target_phrase, command_id] of this.intentIds)
            this.record('intent', { status: 'rejected', target_phrase, command_id, reason: 'session_ended' });
        this.intentIds.clear();
        this.queued.clear();
        this.endingStarted = true;
        if (s.finishReason === 'score_end') {
            this.notes = [];
            this.noteIndex = 0;
            this.barStart = this.boundary;
            this.endFrame = this.barStart + this.sampleRate * 3;
            return;
        }
        this.synth.release(.12); // Explicit stop also damps strings absent from the closing grip.
        this.notes = this.gesture(s.guitar.currentChord, 'gentle_strum', Math.min(.38, s.guitar.energy)).filter(e => e.offsetMs < 100).map(e => ({ ...e, durationMs: 1900 }));
        this.noteIndex = 0;
        this.barStart = this.boundary;
        this.endFrame = this.barStart + this.sampleRate * 2.8;
    }
    advance() {
        const s = this.session;
        if (s.playback === 'ending') {
            if (!this.endingStarted)
                this.beginEnding();
            return;
        }
        if (s.playback === 'vamping') {
            if (s.resumePending) {
                s.resumePending = false;
                s.playback = 'playing';
                this.enterBar(this.resumeBar);
            }
            else
                this.beginVamp();
            return;
        }
        const upcoming = this.barAt(s.position.barIndex + 1);
        if (s.waitReason === 'silence' && (!upcoming || sectionMode(this.score.sections.find(x => x.id === upcoming.sectionId)) === 'instrumental')) {
            s.waitPending = false;
            s.waitReason = null;
        }
        if (s.waitPending) {
            this.resumeBar = s.position.barIndex + 1;
            s.position.beat = 4;
            this.beginVamp();
        }
        else
            this.enterBar(s.position.barIndex + 1);
    }
    render(out) {
        for (let i = 0; i < out.length; i++) {
            const s = this.session;
            if (s && ['playing', 'vamping', 'ending'].includes(s.playback)) {
                if (this.clock >= Math.round(this.boundary))
                    this.advance();
                const action = s.pendingAction;
                if (action && s.playback === 'playing' && this.current?.endBar === s.position.barIndex && action.phrase === s.position.phraseIndex && this.clock >= this.barStart + this.sampleRate * this.current.timings.get(s.position.barIndex).beat_times.at(-2) / 1000) {
                    const timing = this.current.timings.get(s.position.barIndex), lastBeat = timing.beat_times.at(-2), beatMs = timing.duration_ms - lastBeat;
                    this.notes = this.notes.slice(0, this.noteIndex);
                    let chord = this.currentChords().at(-1).chord;
                    if (action.type === 'tease') {
                        const minor = chordRoot(chord.match(/^[A-G][#b]?/)[0]) + 'm';
                        if (VOICINGS[minor])
                            chord = minor;
                    }
                    this.expressionChord = chord;
                    const tail = this.gesture(chord, action.type === 'fill' ? 'fingerpick' : 'gentle_strum', s.guitar.energy * .8).filter(e => e.offsetMs < (action.type === 'fill' ? beatMs : 100));
                    this.notes.push(...tail.map(e => ({ ...e, offsetMs: lastBeat + e.offsetMs, durationMs: action.type === 'hold' ? beatMs * 2 : e.durationMs })));
                    this.record('action', { action: action.type, phrase: s.position.phraseIndex, chord });
                    s.pendingAction = undefined;
                }
                while (this.noteIndex < this.notes.length && this.clock >= Math.round(this.barStart + this.notes[this.noteIndex].offsetMs * this.sampleRate / 1000)) {
                    const n = this.notes[this.noteIndex++];
                    this.synth.pluck(n);
                    if (n.string)
                        this.record('note', { bar: s.position.barIndex, beat: n.beat ?? n.offsetMs / (60000 / this.score.bpm), string: n.string, fret: n.fret ?? 0, midi: n.midi, voice: n.voice ?? 'inner', velocity: n.velocity, duration_ms: n.durationMs, technique: n.technique ?? null });
                }
                if (s.playback === 'playing' || (s.playback === 'ending' && !this.endingStarted)) {
                    const t = this.current?.timings.get(s.position.barIndex);
                    const elapsed = (this.clock - this.barStart) * 1000 / this.sampleRate;
                    const points = t?.beat_times ?? [0, 60000 / this.score.bpm, 120000 / this.score.bpm, 180000 / this.score.bpm, 240000 / this.score.bpm];
                    let bi = 0;
                    while (bi < points.length - 2 && elapsed >= points[bi + 1])
                        bi++;
                    const beat = Math.min(points.length - 1 - .000001, bi + (elapsed - points[bi]) / (points[bi + 1] - points[bi]));
                    s.position.beat = beat;
                    const chords = this.currentChords();
                    s.guitar.currentChord = this.expressionChord ?? chords.find(c => beat >= c.beatStart && beat < c.beatStart + c.beatLength)?.chord ?? chords[0].chord;
                }
                if (s.playback === 'ending' && this.endingStarted && this.clock >= this.endFrame && this.synth.activeVoices === 0) {
                    s.playback = 'ended';
                    this.notes = [];
                    this.record('finished', { reason: s.finishReason });
                    this.emit('song_finished');
                }
            }
            if (s && ['playing', 'vamping', 'ending'].includes(s.playback)) {
                if (s.position.barIndex !== this.lastChordBar || s.guitar.currentChord !== this.lastChordValue || s.playback !== this.lastChordPlayback) {
                    this.lastChordBar = s.position.barIndex;
                    this.lastChordValue = s.guitar.currentChord;
                    this.lastChordPlayback = s.playback;
                    this.record('chord', { phrase: s.position.phraseIndex, bar: s.position.barIndex, original: this.barAt(s.position.barIndex).chords.find(c => s.position.beat >= c.beatStart && s.position.beat < c.beatStart + c.beatLength)?.chord ?? null, chord: s.guitar.currentChord, style: s.guitar.style, energy: s.guitar.energy });
                }
            }
            const target = s?.listening.active ? .85 : 1;
            this.duck += (target - this.duck) / (this.sampleRate * .035);
            out[i] = this.synth.sample() * this.duck;
            this.clock++;
        }
    }
    snapshot() { return { session: this.session, harmony: this.harmonyPreview(), diagnostics: { frame: this.clock, played: this.synth.played, activeVoices: this.synth.activeVoices, peak: this.synth.peak, maxVoices: this.synth.maxVoices }, events: this.events() }; }
}
