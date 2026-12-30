export class GuitarSynth {
    sampleRate;
    regions;
    voices = [];
    rr = new Map();
    played = 0;
    peak = 0;
    maxVoices = 0;
    constructor(sampleRate, regions) {
        this.sampleRate = sampleRate;
        this.regions = regions;
    }
    get activeVoices() { return this.voices.length; }
    dampAbsent(strings) { for (const v of this.voices)
        if (!strings.has(v.string) && v.releasing < 0) {
            v.releasing = 0;
            v.release = this.sampleRate * .12;
        } }
    release(seconds = .12) { for (const v of this.voices) {
        v.release = Math.min(v.release, this.sampleRate * seconds);
        v.releasing = Math.max(0, v.releasing);
    } }
    noise(kind, velocity, midi = 60) { if (this.regions.some(r => r.articulation === kind))
        this.pluck({ string: 0, midi, note: kind, offsetMs: 0, velocity, durationMs: kind === 'release' ? 180 : 130, articulation: kind === 'release' ? undefined : kind }, kind); }
    pluck(e, kind = e.articulation ?? 'pluck') {
        const legato = kind === 'pluck' && (e.technique === 'h' || e.technique === 'p' || e.technique === 'sl');
        const fret = Math.max(0, e.fret ?? 0), cutoff = (e.tone === undefined ? 1700 + e.velocity * 6500 : 600 + e.tone * 8000) / (1 + fret * .055) * (legato ? (e.technique === 'p' ? .72 : .82) : 1);
        const alpha = 1 - Math.exp(-2 * Math.PI * (e.pm ? 700 : cutoff) / this.sampleRate);
        if (e.technique === 'sl') {
            const held = this.voices.find(v => v.string === e.string && v.releasing < 0 && (e.fromMidi === undefined || v.midi === e.fromMidi));
            if (held) {
                const distance = Math.abs(e.midi - held.midi);
                held.midi = e.midi;
                held.targetRate = 2 ** ((e.midi - held.region.rootMidi) / 12) * held.region.sampleRate / this.sampleRate;
                held.glideStart = held.rate;
                held.glide = held.glideTotal = Math.round(this.sampleRate * Math.min(.1, .05 + distance * .012));
                held.targetAlpha = alpha;
                held.targetGain = Math.min(held.gain, e.velocity * .43 * (held.region.gain ?? 1) * .82);
                held.gate = held.age + e.durationMs * this.sampleRate / 1000;
                this.played++;
                return;
            }
        }
        const sampleVelocity = e.velocity * (legato ? (e.technique === 'p' ? .72 : .82) : 1);
        const candidates = this.regions.filter(r => (r.articulation ?? 'pluck') === kind && e.midi >= r.lowMidi && e.midi <= r.highMidi && sampleVelocity >= (r.lowVelocity ?? 0) && sampleVelocity < (r.highVelocity ?? 1.001));
        if (!candidates.length && kind !== 'pluck')
            return;
        if (!candidates.length)
            throw new Error('No sample for note');
        const root = candidates.reduce((a, b) => Math.abs(a.rootMidi - e.midi) <= Math.abs(b.rootMidi - e.midi) ? a : b).rootMidi;
        const pool = candidates.filter(r => r.rootMidi === root).sort((a, b) => (a.roundRobin ?? 0) - (b.roundRobin ?? 0));
        const key = pool.map(r => r.path).join('|'), sequence = this.rr.get(key) ?? 0;
        const region = pool[sequence % pool.length];
        this.rr.set(key, sequence + 1);
        for (const v of this.voices)
            if (e.string > 0 && v.string === e.string && v.releasing < 0) {
                v.releasing = 0;
                v.release = this.sampleRate * (legato ? .018 : .035);
            }
        if (this.voices.length >= 64)
            this.voices.shift();
        this.voices.push({ targetAlpha: alpha, targetGain: 0, glideStart: 0, glideTotal: 0, decay: kind === 'pluck' && fret > 0 ? .07 + fret * .003 : 0, region, midi: e.midi, released: kind !== 'pluck', pos: legato ? region.sampleRate * (e.technique === 'p' ? .035 : .025) : 0, rate: (kind === 'noise' || kind === 'mute' ? 1 : 2 ** ((e.midi - region.rootMidi) / 12)) * region.sampleRate / this.sampleRate, string: e.string, gain: e.velocity * .43 * (region.gain ?? 1) * (legato ? (e.technique === 'p' ? .52 : e.technique === 'h' ? .6 : .82) : 1), age: 0, gate: (e.pm ? Math.min(110, e.durationMs) : e.durationMs) * this.sampleRate / 1000, release: (e.pm ? .06 : e.releaseMs === undefined ? region.release : e.releaseMs / 1000) * this.sampleRate, releasing: -1, filter: 0, alpha, targetRate: 2 ** ((e.midi - region.rootMidi) / 12) * region.sampleRate / this.sampleRate, glide: 0, attack: legato ? .018 : .0015, harmonic: e.technique === 'nh', phase: 0, frequency: 440 * 2 ** ((e.midi - 69) / 12) });
        const added = this.voices[this.voices.length - 1];
        added.targetGain = added.gain;
        if (e.technique === 'sl' && e.fromMidi !== undefined) {
            added.rate = added.glideStart = 2 ** ((e.fromMidi - region.rootMidi) / 12) * region.sampleRate / this.sampleRate;
            added.glide = added.glideTotal = Math.round(this.sampleRate * Math.min(.1, .05 + Math.abs(e.midi - e.fromMidi) * .012));
        }
        this.maxVoices = Math.max(this.maxVoices, this.voices.length);
        this.played++;
    }
    sample() {
        let sum = 0;
        for (let j = this.voices.length - 1; j >= 0; j--) {
            const v = this.voices[j];
            if (v.age >= v.gate && v.releasing < 0)
                v.releasing = 0;
            if (v.releasing >= 0 && !v.released) {
                v.released = true;
                this.noise('release', Math.min(.1, v.gain * .18), v.midi);
            }
            const k = Math.floor(v.pos);
            if (k >= v.region.pcm.length - 1 || v.releasing >= v.release) {
                this.voices.splice(j, 1);
                continue;
            }
            const fraction = v.pos - k, raw = v.harmonic ? Math.sin(v.phase) * .6 + Math.sin(v.phase * 2) * .06 : v.region.pcm[k] * (1 - fraction) + v.region.pcm[k + 1] * fraction;
            v.alpha += (v.targetAlpha - v.alpha) / (this.sampleRate * .012);
            v.gain += (v.targetGain - v.gain) / (this.sampleRate * .018);
            v.filter += v.alpha * (raw - v.filter);
            const envelope = Math.exp(-v.decay * v.age / this.sampleRate) * (v.harmonic ? Math.exp(-v.age / (this.sampleRate * 1.2)) : 1) * Math.min(1, v.age / (this.sampleRate * v.attack)) * Math.min(1, (v.region.pcm.length - v.pos) / (this.sampleRate * .008 * v.rate)) * (v.releasing < 0 ? 1 : 1 - v.releasing / v.release);
            sum += v.filter * v.gain * envelope;
            v.phase += 2 * Math.PI * v.frequency / this.sampleRate;
            if (v.glide > 0) {
                const t = 1 - (v.glide - 1) / v.glideTotal, ease = t * t * (3 - 2 * t);
                v.rate = v.glideStart * (v.targetRate / v.glideStart) ** ease;
                v.glide--;
            }
            v.age++;
            v.pos += v.rate;
            if (v.releasing >= 0)
                v.releasing++;
        }
        const value = Math.tanh(sum);
        this.peak = Math.max(this.peak, Math.abs(value));
        return value;
    }
}
