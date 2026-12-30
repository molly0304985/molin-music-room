import { parse, QUALITIES } from './harmony.js';
import { decay18Seconds } from './sample_decay.js';
const EPS = 1e-6;
const name = (p) => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][p % 12] + (Math.floor(p / 12) - 1);
export function openHarmonyPcs(symbol) {
    const c = parse(symbol), intervals = [...QUALITIES[c.quality]];
    if (intervals.includes(4))
        intervals.push(2, 9, 11);
    else if (intervals.includes(3))
        intervals.push(2, 5);
    return [...new Set(intervals.map(x => (c.root + x) % 12))];
}
export function metricalAccent(voice, beat, sig) {
    const b = ((beat % (sig[0] * 4 / sig[1])) + 24) % 24;
    if (voice === 'bass')
        return Math.abs(b) < EPS ? 1.12 : sig[1] === 8 && Math.abs(b % 1.5) < EPS ? 1.04 : Math.abs(b - 2) < EPS && sig[0] === 4 ? 1.04 : .88;
    if (voice === 'inner')
        return Math.abs(b) < EPS ? .93 : Math.abs(b % 1) < EPS ? .87 : .82;
    return Math.abs(b) < EPS ? 1.06 : Math.abs(b - 2) < EPS && sig[0] === 4 ? 1.02 : .96;
}
// Same BPM, swing, ritardando and fermata timing as the composition compiler.
export function scoreClock(score) {
    let at = 0;
    const clocks = score.bars.map((bar) => {
        const sec = score.sections.find((s) => s.id === bar.sectionId), sig = sec.timeSignature ?? score.timeSignature, beats = sig[0] * 4 / sig[1];
        let bpm = sec.bpm ?? score.bpm;
        const prior = score.bars.filter((b) => b.sectionId === bar.sectionId && b.index <= bar.index), rit = prior.map((b) => b.rit).filter(Boolean).at(-1) ?? sec.rit;
        if (rit && bar.index >= rit.from)
            bpm += (rit.target_bpm - bpm) * Math.min(1, (bar.index - rit.from) / Math.max(1, rit.to - rit.from));
        const ext = new Map();
        for (const n of [...bar.chords.map((c) => ({ beat: c.beatStart, dur: c.beatLength, fermata: c.fermata })), ...(bar.notes ?? [])])
            if (n.fermata)
                ext.set(n.beat, Math.max(ext.get(n.beat) ?? 0, n.dur));
        const time = (b) => ((sec.feel === 'swing' && Math.abs(b % 1 - .5) < .001 ? Math.floor(b) + (sec.swing ?? .6) : b) + [...ext].filter(([k]) => k < b - EPS).reduce((a, [, v]) => a + v, 0)) * 60 / bpm;
        const start = at;
        at += time(beats);
        return (b) => start + time(b);
    });
    return (bar, beat) => clocks[bar](beat);
}
// Candidate count is independent of melody activity. Density grows a nested, nonuniform rhythm.
export function innerMoments(beats, density, upper) {
    if (density <= 0)
        return [];
    const template = upper === 'drone' ? [.5, 1.5, 2.5, 3.5, .75, 2.75, 1.25, 3.25, .25, 2.25, 1.75, 3.75, 1, 3] : upper === 'open_resonance' ? [.5, 2.5, 1.75, 3.25] : upper === 'chord_melody' ? [0, 2, 1.5, 3.5, 1, 3] : [.5, 2.5, 1.5, 3.5, .75, 2.75, 1.25, 3.25];
    const all = Array.from({ length: Math.ceil(beats / 4) }, (_, i) => template.map(b => b + i * 4)).flat().filter(b => b < beats);
    const cap = upper === 'sparse' ? Math.min(2, all.length) : all.length;
    return all.slice(0, Math.ceil(density * cap)).sort((a, b) => a - b);
}
export function accompanyPhrase(events, meta, starts, total, open, clock, placeCore, midi, decide) {
    const time = (n) => starts[n.bar ?? 0] + n.beat;
    const chords = meta.flatMap(m => m.bar.chords.map((c) => ({ ...c, t: starts[m.j] + c.beatStart, bar: m.j })));
    const chordAt = (t) => chords.filter(c => c.t <= t + EPS).at(-1);
    const harmony = (t) => { const c = parse(chordAt(t).chord); return QUALITIES[c.quality].map(x => (c.root + x) % 12); };
    // Sovereign melody is placed first. Only accompaniment may yield to it.
    const core = placeCore(events.map(n => ({ ...n, _generated: n.voice === 'melody' ? false : n._generated, _wasGenerated: n._generated }))).map(n => ({ ...n, _generated: n._wasGenerated }));
    const melody = core.filter(n => n.voice === 'melody').sort((a, b) => time(a) - time(b));
    for (const n of core) {
        const t = time(n), next = core.filter(x => x.string === n.string && time(x) > t + EPS).sort((a, b) => time(a) - time(b))[0];
        n._end = next ? time(next) : total;
        if (n.fret > 0)
            for (const c of chords) {
                if (c.t <= t + EPS || c.t >= n._end)
                    continue;
                const prev = chordAt(c.t - EPS * 2);
                const first = core.find(x => x.string === n.string && time(x) >= c.t - EPS);
                if (c.chord !== prev.chord && first?.fret !== n.fret) {
                    n._end = c.t;
                    break;
                }
            }
        if (n.pm)
            n._end = Math.min(n._end, t + .15);
    }
    const candidates = [];
    const owned = (m, voice) => (m.bar.notes ?? []).some((n) => (n.voice ?? 'inner') === voice);
    const pitchNear = (pcs, near, low, high) => Array.from({ length: Math.max(0, high - low + 1) }, (_, i) => low + i).filter(p => pcs.includes(p % 12)).sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || a - b)[0];
    const add = (m, beat, pitch, voice, reason, extra = {}) => {
        if (!Number.isFinite(pitch))
            return;
        candidates.push({ bar: m.j, beat, pitch, voice, dur: Math.min(voice === 'bass' ? 1 : .5, m.beats - beat), _generated: true, _reason: reason, ...extra });
        decide(m.j, { beat, decision: 'candidate', reason, voice, pitch: name(pitch) });
    };
    for (const m of meta) {
        if (!m.enabled)
            continue;
        const a = m.a, density = a.density ?? .5, upper = a.upper_motion ?? 'arpeggio', motion = a.bass_motion ?? (m.bar.bass === 'walk' || m.sec.bass === 'walk' ? 'walk' : m.bar.bass === 'approach' || m.sec.bass === 'approach' ? 'approach' : 'pedal');
        if (!owned(m, 'bass')) {
            const moments = [...new Set([0, ...m.bar.chords.map((c) => c.beatStart), ...Array.from({ length: Math.ceil(m.beats) }, (_, i) => i).filter(b => b < m.beats)])].sort((a, b) => a - b);
            let last = 45;
            for (const beat of moments) {
                const t = starts[m.j] + beat, ch = chordAt(t), c = parse(ch.chord), end = ch.t + ch.beatLength, next = chords.find(x => x.t >= end - EPS), nextBass = next ? parse(next.chord).bass : c.bass;
                let pitch = pitchNear([motion === 'alternate' && beat % 2 !== 0 ? (c.root + 7) % 12 : c.bass], last, Math.min(...open), 55);
                if ((motion === 'approach' || motion === 'walk') && Math.abs(t - (end - 1)) < EPS && nextBass !== c.bass) {
                    const target = pitchNear([nextBass], pitch, Math.min(...open), 55);
                    pitch = target - 1;
                }
                else if (motion === 'walk' && beat % 2 !== 0)
                    pitch = pitchNear([(c.root + 7) % 12], last, Math.min(...open), 55);
                const alternatives = open.slice(0, 3).filter(p => harmony(t).includes(p % 12));
                add(m, beat, pitch, 'bass', motion, { _pedal: motion === 'pedal', _alternatives: alternatives, _chord: ch.chord, _chordChange: ch.t === t && chords.indexOf(ch) > 0 && chords[chords.indexOf(ch) - 1].chord !== ch.chord });
                last = pitch;
            }
        }
        if (!owned(m, 'inner')) {
            let previousDrone;
            for (const beat of innerMoments(m.beats, density, upper)) {
                const t = starts[m.j] + beat, mel = melody.filter(n => time(n) <= t + EPS).at(-1) ?? melody[0], limit = mel ? midi(mel) : 76;
                if (upper === 'drone' || upper === 'open_resonance') {
                    const pcs = openHarmonyPcs(chordAt(t).chord), choices = open.map((p, i) => ({ p, string: 6 - i })).filter(x => x.string <= 4 && pcs.includes(x.p % 12));
                    choices.sort((a, b) => Number(b.p === previousDrone) - Number(a.p === previousDrone) || Math.abs(a.p - 57) - Math.abs(b.p - 57));
                    if (!choices.length) {
                        decide(m.j, { beat, decision: 'rest', reason: 'no_compatible_open_string', voice: 'inner' });
                        continue;
                    }
                    // One candidate, with alternate eligible open strings tried locally on conflict.
                    add(m, beat, choices[0].p, 'inner', upper, { _open: true, _openChoices: choices });
                    previousDrone = choices[0].p;
                }
                else {
                    const near = upper === 'counterline' ? limit - 7 : limit - 5;
                    add(m, beat, pitchNear(harmony(t), near, Math.max(Math.min(...open), 48), Math.min(72, limit)), 'inner', upper);
                }
            }
            for (const fill of m.local('fill')) {
                decide(m.j, { beat: fill.beat, decision: 'fill', reason: 'requested_fill' });
                let previous = -1;
                for (let beat = fill.beat, k = 0; beat < Math.min(m.beats, fill.beat + fill.dur); beat += .5, k++) {
                    const t = starts[m.j] + beat, mel = melody.filter(n => time(n) <= t).at(-1), limit = mel ? midi(mel) : 72;
                    const pitches = Array.from({ length: Math.max(0, limit - 49) }, (_, i) => 50 + i).filter(p => harmony(t).includes(p % 12) && p !== previous);
                    const p = pitches.sort((a, b) => Math.abs(a - (limit - 5 - k * 2)) - Math.abs(b - (limit - 5 - k * 2)))[0];
                    add(m, beat, p, 'inner', 'requested_fill');
                    previous = p;
                }
            }
        }
    }
    const placed = [...core];
    let pedal;
    for (const n of candidates.sort((a, b) => time(a) - time(b) || (a.voice === 'bass' ? -1 : 1))) {
        const m = meta[n.bar], t = time(n), now = clock(m.bar.index, n.beat);
        const omit = (reason, pitch = midi(n)) => decide(n.bar, { beat: n.beat, decision: 'omit', reason, voice: n.voice, pitch: name(pitch) });
        if (m.local('breath').some((b) => n.beat >= b.beat && n.beat < b.beat + b.dur)) {
            omit('breath');
            continue;
        }
        let pedalReason = '';
        if (n._pedal) {
            pedalReason = t === 0 ? 'phrase_start' : n._chordChange ? 'chord_change' : pedal && now - pedal.at >= decay18Seconds(pedal.midi) - EPS ? 'decayed_18db' : '';
            if (!pedalReason) {
                decide(n.bar, { beat: n.beat, decision: 'sustain', reason: 'pedal_hold', voice: 'bass' });
                continue;
            }
        }
        if (n._pedal && pedalReason === 'decayed_18db' && pedal) {
            n.pitch = pedal.midi;
            n._alternatives = [];
        } // Decay refresh preserves the actual pedal identity, including inversions.
        const atMel = melody.filter(x => time(x) <= t + EPS && x._end > t + EPS);
        const pitchList = n._open ? n._openChoices.map((c) => c.p) : [midi(n), ...(n._alternatives ?? []).filter((p) => p !== midi(n))];
        const failures = [];
        let chosen;
        for (const p of pitchList) {
            if (melody.some(x => Math.abs(time(x) - t) < EPS && p > midi(x))) {
                failures.push('above_melody_onset');
                continue;
            }
            if (atMel.some(x => Math.abs(p - midi(x)) === 1)) {
                failures.push('minor_second');
                continue;
            }
            if (placed.some(x => Math.abs(time(x) - t) < EPS && midi(x) === p)) {
                failures.push('duplicate_unison');
                continue;
            }
            const positions = open.flatMap((o, i) => p - o >= 0 && p - o <= 19 && (!n._open || p === o) ? [{ string: 6 - i, fret: p - o }] : []).sort((a, b) => a.fret - b.fret);
            for (const pos of positions) {
                const sounding = placed.filter(x => time(x) <= t + EPS && x._end > t + EPS);
                if (sounding.some(x => x.string === pos.string && (!x._generated || x.voice === 'bass' && n.voice !== 'bass' || Math.abs(time(x) - t) < EPS))) {
                    failures.push('same_string');
                    continue;
                }
                const held = [...sounding.filter(x => x.string !== pos.string).map(x => x.fret), pos.fret].filter(f => f > 0);
                if (held.length && Math.max(...held) - Math.min(...held) > 5) {
                    failures.push('hand_span');
                    continue;
                }
                let end = total;
                const futureCore = core.filter(x => time(x) > t + EPS && x.string === pos.string).sort((a, b) => time(a) - time(b))[0];
                if (futureCore)
                    end = Math.min(end, time(futureCore));
                let dampReason = '';
                for (const later of melody.filter(x => time(x) > t + EPS && time(x) < end))
                    if (Math.abs(p - midi(later)) === 1) {
                        end = time(later);
                        dampReason = 'minor_second';
                        break;
                    }
                for (const c of chords.filter(c => c.t > t + EPS && c.t < end)) {
                    if (n._open && !openHarmonyPcs(c.chord).includes(p % 12) || !n._open && c.chord !== chordAt(t).chord) {
                        end = c.t;
                        dampReason = 'harmony_change';
                        break;
                    }
                }
                // End a fretted accompaniment before a future melody forces an unreachable hand position.
                if (pos.fret > 0)
                    for (const later of core.filter(x => time(x) > t + EPS && time(x) < end && x.fret > 0))
                        if (Math.abs(later.fret - pos.fret) > 5) {
                            end = time(later);
                            dampReason = 'hand_span';
                            break;
                        }
                if (n._open) {
                    const futureClash = melody.find(x => time(x) >= t - EPS && time(x) < end && Math.abs(p - midi(x)) === 1);
                    if (futureClash) {
                        failures.push('minor_second');
                        continue;
                    }
                }
                chosen = { ...n, pitch: p, ...pos, _end: end, _maxRingBeats: Math.max(.001, end - t) };
                if (dampReason)
                    decide(n.bar, { beat: n.beat, decision: 'damp', reason: dampReason, voice: n.voice, pitch: name(p), duration_beats: end - t });
                break;
            }
            if (chosen)
                break;
        }
        if (!chosen) {
            omit(failures.includes('hand_span') ? 'hand_span' : failures.includes('same_string') ? 'same_string' : failures[0] ?? 'hand_span');
            continue;
        }
        for (const old of placed)
            if (old.string === chosen.string && time(old) <= t && old._end > t) {
                old._end = t;
                if (old._generated)
                    old._maxRingBeats = t - time(old);
            }
        placed.push(chosen);
        if (chosen.voice === 'bass' && n._pedal) {
            pedal = { at: now, midi: midi(chosen), chord: n._chord };
            decide(n.bar, { beat: n.beat, decision: 'bass', reason: pedalReason, voice: 'bass', pitch: name(midi(chosen)), bass_motion: 'pedal', duration_ms: decay18Seconds(midi(chosen)) * 1000, change: 'sample RMS -18dB conservative estimate' });
        }
        else
            decide(n.bar, { beat: n.beat, decision: n.voice, reason: n._reason, voice: n.voice, pitch: name(midi(chosen)) });
        if (midi(chosen) !== midi(n) && n.voice === 'bass')
            decide(n.bar, { beat: n.beat, decision: 'bass_inversion', reason: 'hand_span_open_inversion', voice: 'bass', pitch: name(midi(chosen)) });
    }
    for (const n of placed) {
        if (n.vel != null)
            continue;
        const m = meta[n.bar], sig = m.sig;
        let factor = metricalAccent(n.voice ?? 'inner', n.beat, sig);
        if (n.voice === 'melody') {
            const same = melody.filter(x => x.voice === 'melody'), sync = n.beat % 1 !== 0 && n.dur >= 1 - n.beat % 1;
            const phrase = n.phrase_accent ?? (time(n) === time(same[0]) ? 1.12 : sync ? 1.16 : undefined);
            if (phrase != null)
                factor = phrase;
            decide(n.bar, { beat: n.beat, decision: 'accent', reason: phrase != null ? 'melody_phrase_accent' : 'melody_meter_accent', voice: 'melody', velocity: Math.min(1, .7 * factor) });
        }
        n.vel = Math.min(1, { bass: .55, melody: .7, inner: .4 }[n.voice ?? 'inner'] * factor);
    }
    return placed.sort((a, b) => time(a) - time(b) || a.string - b.string);
}
