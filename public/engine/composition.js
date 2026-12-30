// Authored-score compiler. Input is validated by the strict server schema.
// All times are computed before rendering; no wall clock or model participates.
import { TUNINGS, NAMES, DYN, chooseFrets, parse } from './harmony.js';
import { arrangeScore } from './arranger.js';
import { metricalAccent } from './accompaniment.js';
export { TUNINGS, chooseFrets } from './harmony.js';
export function seededRandom(seed = 42) { return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }; }
export function compileComposition(score, style = 'gentle_strum', energy = .32, random = () => .5) {
    score = arrangeScore(score, style, random);
    const tuning = (TUNINGS[score.tuning ?? 'standard']);
    if (!tuning)
        throw Error('Unknown tuning');
    const open = tuning.map(x => x + (score.capo ?? 0)), notes = [], log = [], timelines = [];
    let at = 0, previous = [], lastPhrase = -1;
    for (const bar of score.bars) {
        const section = score.sections.find((s) => s.id === bar.sectionId);
        const opt = { style, energy, tone: .5, ...Object.fromEntries(Object.entries(section).filter(([, v]) => v != null)), ...Object.fromEntries(Object.entries(bar).filter(([, v]) => v != null)) };
        const sig = section.timeSignature ?? score.timeSignature, beats = sig[0] * 4 / sig[1];
        let bpm = section.bpm ?? score.bpm;
        const priorBars = score.bars.filter((b) => b.sectionId === bar.sectionId && b.index <= bar.index);
        const rit = priorBars.map((b) => b.rit).filter(Boolean).at(-1) ?? section.rit;
        if (rit && bar.index >= rit.from)
            bpm += (rit.target_bpm - bpm) * Math.min(1, (bar.index - rit.from) / Math.max(1, rit.to - rit.from));
        let dyn = DYN[priorBars.map((b) => b.dyn).filter(Boolean).at(-1) ?? section.dyn ?? 'mf'];
        const cresc = priorBars.map((b) => b.cresc).filter(Boolean).at(-1) ?? section.cresc;
        if (cresc && bar.index >= cresc.from)
            dyn += (DYN[cresc.target] - dyn) * Math.min(1, (bar.index - cresc.from) / Math.max(1, cresc.to - cresc.from));
        const beatMs = 60000 / bpm, extensions = [];
        for (const x of [...bar.chords.map((c) => ({ beat: c.beatStart, dur: c.beatLength, fermata: c.fermata })), ...(bar.notes ?? [])])
            if (x.fermata) {
                const found = extensions.find(y => y.beat === x.beat);
                if (found)
                    found.extra = Math.max(found.extra, x.dur);
                else
                    extensions.push({ beat: x.beat, extra: x.dur });
            }
        const swung = (b) => section.feel === 'swing' && Math.abs(b % 1 - .5) < .001 ? Math.floor(b) + (section.swing ?? .6) : b;
        const time = (b) => swung(b) * beatMs + extensions.filter(e => e.beat < b - 1e-6).reduce((n, e) => n + e.extra * beatMs, 0);
        for (const d of bar._decisions ?? [])
            log.push({ ...d, type: 'arrangement', at_ms: at + time(d.beat ?? 0), bar: bar.index });
        const length = time(beats);
        if (bar.phraseIndex !== lastPhrase) {
            log.push({ type: 'phrase_start', at_ms: at, phrase: bar.phraseIndex, section: section.id });
            lastPhrase = bar.phraseIndex;
        }
        log.push({ type: 'bar', at_ms: at, bar: bar.index, bpm, duration_ms: length, style: opt.style, energy: opt.energy, dyn: opt.dyn ?? 'mf', texture: opt.texture ?? null, beat_times: Array.from({ length: Math.ceil(beats) + 1 }, (_, i) => time(Math.min(beats, i))) });
        const explicit = [], automatic = [];
        const add = (target, n) => {
            const harmonic = { 12: 12, 7: 19, 5: 24 };
            const midi = open[6 - n.string] + (n.technique === 'nh' ? harmonic[n.fret] : n.fret);
            if (midi < 35 || midi > 88)
                throw Error('Note outside sample range');
            const velocity = Math.max(0, Math.min(1, (n.vel ?? { bass: .55, melody: .7, inner: .4 }[n.voice ?? 'inner'] * (n.voice === 'melody' ? (n.phrase_accent ?? (n.beat % 1 !== 0 && n.dur >= 1 - n.beat % 1 ? 1.16 : metricalAccent('melody', n.beat, sig))) : metricalAccent(n.voice ?? 'inner', n.beat, sig))) * dyn / DYN.mf * opt.energy / .32));
            target.push({ releaseMs: n._maxRingBeats !== undefined ? 20 : undefined, arranged: n._end !== undefined, maxSustainBeats: n._maxRingBeats, durBeats: n.dur, authored: !n._generated, string: n.string, midi, note: NAMES[midi % 12] + (Math.floor(midi / 12) - 1), offsetMs: 0, atMs: at + time(n.beat), velocity, durationMs: n.ring ? 1200000 : Math.max(1, time(n.beat + n.dur) - time(n.beat)), bar: bar.index, beat: n.beat, fret: n.fret, voice: n.voice ?? 'inner', ring: n.ring, pm: n.pm, technique: n.technique, fromMidi: n.from_fret === undefined ? undefined : open[6 - n.string] + n.from_fret, tone: n.tone ?? opt.tone });
        };
        for (const n of bar.notes ?? [])
            add(explicit, n);
        for (const chord of bar.chords) {
            const needsAuto = bar.notes === undefined || bar.notes === null || bar.notes_mode === 'overlay';
            // Authored notes are sovereign; harmony metadata need not have an automatic playable voicing.
            let frets;
            if (needsAuto) {
                frets = chooseFrets(chord.chord, open, previous, chord.frets);
                previous = frets;
            }
            log.push({ type: 'chord', at_ms: at + time(chord.beatStart), bar: bar.index, original: chord.chord, chord: chord.chord, style: opt.style, energy: opt.energy, ...(frets ? { frets } : {}) });
            if (!needsAuto)
                continue;
            const strings = frets.map((f, i) => ({ string: 6 - i, fret: f })).filter(x => x.fret >= 0), high = strings.slice(-3), low = strings[0], second = strings.find(s => (open[6 - s.string] + s.fret) % 12 === (parse(chord.chord).root + 7) % 12 && s !== low) ?? strings[1] ?? low;
            const put = (s, b, voice = 'inner', dur = 1) => { if (b < chord.beatLength - .001)
                add(automatic, { ...s, beat: chord.beatStart + b, dur, voice, vel: (voice === 'bass' ? .55 : voice === 'melody' ? .7 : .4) * (sig[1] === 8 && Math.abs(b % 1.5) < .001 ? 1.12 : 1), pm: opt.style === 'muted_strum' }); };
            const pinch = (b) => { put(low, b, 'bass'); high.forEach(s => put(s, b, 'melody')); };
            const texture = opt.texture ?? (opt.style === 'fingerpick' ? 'arp_pima' : null);
            if (texture === 'travis' || texture === 'monotonic')
                for (let b = 0; b < chord.beatLength; b++) {
                    put(texture === 'monotonic' || opt.bass === 'root' || b % 2 === 0 ? low : second, b, 'bass');
                    if (b === 0)
                        put(high[high.length - 1], b, 'melody');
                    put(high[b % high.length], b + .5, b % high.length === high.length - 1 ? 'melody' : 'inner');
                }
            else if (texture === 'block')
                for (let b = 0; b < chord.beatLength; b += 2)
                    pinch(b);
            else if (texture === 'sparse') {
                put(low, 0, 'bass');
                if (chord.beatLength > 2)
                    high.forEach(s => put(s, 2, 'melody', 2));
            }
            else if (texture === 'waltz') {
                put(low, 0, 'bass');
                for (let b = 1; b < chord.beatLength; b++)
                    high.forEach(s => put(s, b, 'inner'));
            }
            else if (texture) {
                const pattern = texture === 'arp_pimi' ? [low, high[0], high[2] ?? high.at(-1), high[0]] : texture === 'arp_pimami' || texture === 'barcarolle' ? [low, high[0], high[1] ?? high[0], high.at(-1), high[1] ?? high[0], high[0]] : [low, ...high];
                const step = texture === 'arp_pimami' ? 1 / 3 : .5;
                for (let b = 0, i = 0; b < chord.beatLength; b += step, i++)
                    put(pattern[i % pattern.length], b, i % pattern.length === 0 ? 'bass' : i % pattern.length === pattern.length - 1 ? 'melody' : 'inner', 1.5);
            }
            else {
                const pattern = opt.style === 'gentle_strum' ? [0, 1.5, 2, 3.5] : opt.style === 'open_strum' ? [0, 1.5, 2, 3, 3.5] : [0, 1, 1.5, 2.5, 3, 3.5];
                for (const b of pattern)
                    if (b < chord.beatLength) {
                        const ordered = b % 1 ? [...strings].reverse().slice(0, opt.style === 'open_strum' ? 4 : 3) : strings;
                        ordered.forEach((s, i) => put(s, b + i * .015, s === low ? 'bass' : 'inner', opt.style === 'open_strum' ? 3.8 : 2));
                    }
            }
            if (opt.bass === 'approach' && chord === bar.chords.at(-1)) {
                const next = score.bars[bar.index + 1]?.chords[0];
                if (next) {
                    const root = parse(next.chord).bass;
                    let pitch = open[6 - low.string] + low.fret;
                    while ((pitch + 1) % 12 !== root)
                        pitch++;
                    if (pitch - open[6 - low.string] <= 19) {
                        const approachBeat = chord.beatStart + Math.max(0, chord.beatLength - 1);
                        for (let k = automatic.length - 1; k >= 0; k--)
                            if (automatic[k].string === low.string && automatic[k].beat === approachBeat)
                                automatic.splice(k, 1);
                        put({ ...low, fret: pitch - open[6 - low.string] }, Math.max(0, chord.beatLength - 1), 'bass');
                    }
                }
            }
        }
        const survivors = automatic; // Global reservation below resolves cross-bar timing and let-ring first.
        notes.push(...survivors, ...explicit);
        timelines.push({ start: at, beats, time });
        at += length;
    }
    for (const n of notes) {
        if (n.ring)
            continue;
        let j = n.bar, endBeat = n.beat + n.durBeats;
        while (j < timelines.length - 1 && endBeat > timelines[j].beats) {
            endBeat -= timelines[j].beats;
            j++;
        }
        n.durationMs = Math.max(1, timelines[j].start + timelines[j].time(endBeat) - n.atMs);
    }
    for (const n of notes)
        if (n.maxSustainBeats !== undefined) {
            let j = n.bar, b = n.beat + n.maxSustainBeats;
            while (j < timelines.length - 1 && b > timelines[j].beats) {
                b -= timelines[j].beats;
                j++;
            }
            n.maxSustainMs = Math.max(1, timelines[j].start + timelines[j].time(b) - n.atMs);
        }
    notes.sort((a, b) => a.atMs - b.atMs || a.string - b.string);
    // Let-ring and overlay reservations are bounded per string, including across bar lines.
    const nextAuthored = new Map();
    for (let i = notes.length - 1; i >= 0; i--) {
        const n = notes[i];
        if (n.ring)
            n.durationMs = Math.max(1, (nextAuthored.get(n.string) ?? at + 3000) - n.atMs);
        if (n.authored)
            nextAuthored.set(n.string, n.atMs);
    }
    const reserved = new Map();
    for (const n of notes.filter(n => n.authored)) {
        const list = reserved.get(n.string) ?? [], end = n.atMs + n.durationMs, last = list.at(-1);
        if (last && last.end >= n.atMs)
            last.end = Math.max(last.end, end);
        else
            list.push({ start: n.atMs, end });
        reserved.set(n.string, list);
    }
    const audible = notes.filter(n => { if (n.authored || n.arranged)
        return true; const spans = reserved.get(n.string) ?? []; let lo = 0, hi = spans.length; while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (spans[mid].end <= n.atMs)
            lo = mid + 1;
        else
            hi = mid;
    } return !spans[lo] || spans[lo].start >= n.atMs + n.durationMs; });
    const jitter = new Map();
    const fixedTimes = new Set(audible.filter(n => n.authored).map(n => n.atMs));
    for (const n of audible) {
        const bar = score.bars[n.bar], sec = score.sections.find((s) => s.id === bar.sectionId);
        if (!n.authored && (bar.arrangement?.humanize ?? sec.arrangement?.humanize ?? score.arrangement?.humanize)) {
            n.velocity = Math.max(0, Math.min(1, n.velocity + (random() - .5) * .025));
            if (!fixedTimes.has(n.atMs)) {
                const shift = jitter.get(n.atMs) ?? random() * 3;
                jitter.set(n.atMs, shift);
                n.atMs += shift;
                n.durationMs = Math.max(1, n.durationMs - shift);
                if (n.maxSustainMs !== undefined)
                    n.maxSustainMs = Math.max(1, n.maxSustainMs - shift);
            }
        }
    }
    audible.sort((a, b) => a.atMs - b.atMs || a.string - b.string);
    // Acoustic lifetime is separate from the written rhythm and overlay reservation.
    // A chord label never forces an open-position grip onto an authored high-position score.
    const changes = log.filter(x => x.type === 'chord').sort((a, b) => a.at_ms - b.at_ms);
    const grips = changes.map((c, i) => {
        const end = changes[i + 1]?.at_ms ?? at;
        const grip = new Map();
        for (const n of audible)
            if (n.atMs >= c.at_ms - 1e-6 && n.atMs < end && !grip.has(n.string))
                grip.set(n.string, n.fret);
        return { at: c.at_ms, chord: c.chord, grip };
    });
    const nextString = new Map();
    for (let i = audible.length - 1; i >= 0; i--) {
        const n = audible[i];
        let end = nextString.get(n.string) ?? at + 8000;
        if (n.fret > 0)
            for (let j = 1; j < grips.length; j++) {
                const g = grips[j];
                if (g.at > n.atMs + 1e-6 && g.at < end && g.chord !== grips[j - 1].chord && g.grip.get(n.string) !== n.fret) {
                    end = g.at;
                    break;
                }
            }
        n.durationMs = n.pm ? Math.min(110, n.durationMs) : Math.max(1, Math.min(end - n.atMs, n.maxSustainMs === undefined ? Infinity : Math.max(1, n.maxSustainMs - (n.releaseMs ?? 0))));
        nextString.set(n.string, n.atMs);
    }
    const durationMs = Math.max(at, ...audible.map(n => n.atMs + n.durationMs)) + 1000;
    for (const n of audible)
        log.push({ type: 'note', at_ms: n.atMs, bar: n.bar, beat: n.beat, string: n.string, fret: n.fret, midi: n.midi, voice: n.voice, velocity: n.velocity, duration_ms: n.durationMs, technique: n.technique ?? null });
    log.push({ type: 'finished', at_ms: durationMs, reason: 'score_end' });
    log.sort((a, b) => a.at_ms - b.at_ms);
    return { notes: audible, log, durationMs };
}
