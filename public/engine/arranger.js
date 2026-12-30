import { accompanyPhrase, scoreClock } from './accompaniment.js';
import { TUNINGS, parse, QUALITIES, NAMES } from './harmony.js';
export function pitchMidi(p) {
    if (typeof p === 'number' && Number.isInteger(p) && p >= 35 && p <= 88)
        return p;
    const m = typeof p === 'string' ? /^([A-G])([#b]?)([1-6])$/.exec(p) : null;
    if (!m)
        throw Error('pitch 须为音名（E4）或 MIDI 35–88');
    const v = ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]]) + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (Number(m[3]) + 1) * 12;
    if (v < 35 || v > 88)
        throw Error('音高超出采样范围');
    return v;
}
export const pitchName = (m) => NAMES[m % 12] + (Math.floor(m / 12) - 1);
export function validateArrangement(a) {
    if (!a || typeof a !== 'object' || Array.isArray(a) || Object.keys(a).some(k => !['bass_motion', 'upper_motion', 'density', 'variation', 'ornament', 'melody', 'melody_targets', 'breath', 'fill', 'humanize'].includes(k)))
        throw Error('arrangement 字段无效');
    for (const [key, values] of Object.entries({ bass_motion: ['pedal', 'alternate', 'approach', 'walk'], upper_motion: ['arpeggio', 'chord_melody', 'counterline', 'sparse', 'drone', 'open_resonance'], variation: ['same', 'A_prime', 'contrast'], ornament: ['none', 'light', 'expressive'] }))
        if (a[key] != null && !values.includes(a[key]))
            throw Error('arrangement ' + key + ' 无效');
    if (a.density != null && (!Number.isFinite(a.density) || a.density < 0 || a.density > 1) || a.humanize != null && typeof a.humanize !== 'boolean')
        throw Error('density/humanize 无效');
    if (a.melody != null && a.melody_targets != null)
        throw Error('melody 与 melody_targets 二选一');
    for (const key of ['melody', 'melody_targets', 'breath', 'fill'])
        if (a[key] != null) {
            if (!Array.isArray(a[key]) || a[key].length > 1024)
                throw Error('编配事件过多');
            for (const n of a[key]) {
                if (!n || !Number.isInteger(n.bar ?? 0) || (n.bar ?? 0) < 0 || !Number.isFinite(n.beat) || n.beat < 0 || !Number.isFinite(n.dur) || n.dur <= 0 || n.dur > 32)
                    throw Error('编配事件位置无效');
                if (key.startsWith('melody')) {
                    pitchMidi(n.pitch);
                    if (n.phrase_accent != null && (!Number.isFinite(n.phrase_accent) || n.phrase_accent < .5 || n.phrase_accent > 1.5))
                        throw Error('phrase_accent 须为0.5–1.5');
                }
                else if (Object.keys(n).some(k => !['bar', 'beat', 'dur'].includes(k)))
                    throw Error('留白/填花字段无效');
            }
        }
}
// Joint beam search: authored pitches are never transposed or silently discarded.
// Time is in quarter-note beats; barStarts permits arbitrary meters.
export function placeVoiceNotes(input, open = TUNINGS.standard, options = {}) {
    const starts = options.barStarts ?? [], time = (n) => (starts[n.bar ?? 0] ?? (n.bar ?? 0) * 4) + n.beat;
    const ordered = input.map((n, id) => ({ ...n, _id: id, _time: time(n), voice: n.voice ?? 'inner' })).sort((a, b) => a._time - b._time || Number(!!a._generated) - Number(!!b._generated) || (a.voice === 'melody' ? -1 : 1));
    let beam = [{ cost: 0, position: 0, last: {}, active: [], out: [] }];
    const groups = [];
    for (const n of ordered) {
        if (groups.at(-1)?.[0]._time === n._time)
            groups.at(-1).push(n);
        else
            groups.push([n]);
    }
    for (const group of groups) {
        let next = [];
        for (const state of beam) {
            const active = state.active.filter(n => n.end > group[0]._time + 1e-6);
            const search = (i, placed, used, cost) => {
                if (i === group.length) {
                    const held = [...active.filter(a => !used.has(a.string)).map(a => a.fret), ...placed.map(n => n.fret)].filter(f => f > 0);
                    if (placed.some(n => n.pitch != null) && held.length && Math.max(...held) - Math.min(...held) > 5)
                        return;
                    const position = held.length ? Math.min(...held) : state.position;
                    const authoredJump = placed.some(n => n.pitch != null && (n.voice === 'melody' || !n._generated) && state.last[n.voice] !== undefined && Math.abs(n.fret - state.last[n.voice]) > 5);
                    if (authoredJump)
                        return;
                    const last = { ...state.last };
                    for (const n of placed)
                        last[n.voice] = n.fret;
                    next.push({ cost: state.cost + cost + Math.abs(position - state.position) * 1.4, position, last, active: [...active.filter(a => !used.has(a.string)), ...placed.map(n => ({ string: n.string, fret: n.fret, end: n._time + (n.ring ? 32 : n.dur), fixed: !n._generated }))], out: [...state.out, ...placed] });
                    return;
                }
                const n = group[i], midi = n.pitch == null ? open[6 - n.string] + n.fret : pitchMidi(n.pitch);
                const candidates = n.string != null && n.fret != null ? [{ string: n.string, fret: n.fret }] : open.flatMap((p, j) => midi - p >= 0 && midi - p <= 19 ? [{ string: 6 - j, fret: midi - p }] : []);
                for (const c of candidates) {
                    if (used.has(c.string))
                        continue;
                    if (n._handPosition != null && c.fret !== 0 && (c.fret < n._handPosition || c.fret > n._handPosition + 4))
                        continue;
                    if (n.from_pitch != null && (pitchMidi(n.from_pitch) - open[6 - c.string] < 0 || pitchMidi(n.from_pitch) - open[6 - c.string] > 19))
                        continue;
                    // Same voice may articulate a successor; a held authored other voice owns its string.
                    if (active.some(a => a.string === c.string && a.fixed && [...state.out].reverse().find(x => x.string === a.string)?.voice !== n.voice))
                        continue;
                    const prev = state.last[n.voice], costHere = (c.fret === 0 ? -1.2 : c.fret * .25) + Math.abs(c.fret - (prev ?? state.position)) * .4 + (options.frets?.[6 - c.string] === c.fret ? -.4 : 0);
                    used.add(c.string);
                    search(i + 1, [...placed, { ...n, ...c }], used, cost + costHere);
                    used.delete(c.string);
                }
                if (n._generated)
                    search(i + 1, placed, used, cost + 35); // accompaniment yields, sovereign voice never does
            };
            search(0, [], new Set(), 0);
        }
        next.sort((a, b) => a.cost - b.cost);
        beam = next.slice(0, 48);
        if (!beam.length)
            throw Error(`无法在五品跨度内分弦：bar ${group[0].bar ?? 0}, beat ${group[0].beat}；请调整音域或显式弦品`);
    }
    const result = beam[0].out, ids = new Set(result.map(n => n._id));
    for (const n of ordered)
        if (!ids.has(n._id))
            options.onDecision?.({ bar: n.bar, beat: n.beat, decision: 'omit', reason: 'hand_or_string_reservation', voice: n.voice, pitch: typeof n.pitch === 'string' ? n.pitch : pitchName(pitchMidi(n.pitch)) });
    return result.sort((a, b) => a._id - b._id).map(n => { const { _id, _time, ...v } = n; if (v.from_pitch != null)
        v.from_fret = pitchMidi(v.from_pitch) - open[6 - v.string]; return v; });
}
const pcsFor = (chord) => { const c = parse(chord); return QUALITIES[c.quality].map(x => (x + c.root) % 12); };
const nearest = (pc, near, lo, hi) => Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i).filter(x => pc.includes((x + 120) % 12)).sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || a - b)[0];
export function arrangeScore(source, style, random = () => .5) {
    const score = JSON.parse(JSON.stringify(source)), open = (TUNINGS[score.tuning ?? 'standard']).map(x => x + (score.capo ?? 0));
    const clock = scoreClock(score);
    const sections = new Map(score.sections.map((s) => [s.id, s]));
    for (const [a, subset] of [[score.arrangement, score.bars], ...score.sections.map((s) => [s.arrangement, score.bars.slice(s.startBar, s.endBar + 1)]), ...score.bars.map((b) => [b.arrangement, [b]])]) {
        if (!a)
            continue;
        validateArrangement(a);
        for (const key of ['melody', 'melody_targets', 'breath', 'fill'])
            for (const n of a[key] ?? []) {
                const b = subset[n.bar ?? 0];
                if (!b)
                    throw Error('arrangement 小节越界');
                const sig = sections.get(b.sectionId).timeSignature ?? score.timeSignature;
                if (n.beat >= sig[0] * 4 / sig[1])
                    throw Error('arrangement 拍位越界');
            }
    }
    let previousFrets = [], lastMelody = 64, lastBass = 48, direction = 1;
    for (const phrase of [...new Set(score.bars.map((b) => b.phraseIndex))]) {
        const bars = score.bars.filter((b) => b.phraseIndex === phrase);
        const events = [], starts = [];
        let total = 0;
        const meta = bars.map((bar, j) => {
            const sec = score.sections.find((s) => s.id === bar.sectionId);
            const clean = (x) => Object.fromEntries(Object.entries(x ?? {}).filter(([, v]) => v != null));
            const arrangement = { ...clean(score.arrangement), ...clean(sec.arrangement), ...clean(bar.arrangement) };
            if (Object.keys(arrangement).length)
                validateArrangement(arrangement);
            const sig = sec.timeSignature ?? score.timeSignature, beats = sig[0] * 4 / sig[1];
            starts.push(total);
            total += beats;
            const enabled = (bar.notes == null || bar.notes_mode === 'overlay' || score.arrangement || sec.arrangement || bar.arrangement) && (!!(score.arrangement || sec.arrangement || bar.arrangement) || bar.notes_mode === 'overlay' || ((bar.style ?? sec.style ?? style) === 'fingerpick' && !bar.texture && !sec.texture) || bar.bass === 'walk' || sec.bass === 'walk');
            const scope = bar.arrangement ? 'bar' : sec.arrangement ? 'section' : 'score', scopeIndex = scope === 'bar' ? 0 : scope === 'section' ? bar.index - sec.startBar : bar.index;
            // phrase-relative lists for section/score defaults repeat with each phrase unless explicit bar indices address the section.
            const local = (key) => arrangement[key]?.filter((n) => (n.bar ?? 0) === scopeIndex) ?? [];
            bar._decisions = [];
            return { bar, j, sec, sig, a: arrangement, beats, enabled, local };
        });
        if (!meta.some((m) => m.enabled || m.bar.notes?.some((n) => n.pitch != null)))
            continue;
        const decide = (j, d) => meta[j].bar._decisions.push(d);
        const absolute = (n) => starts[n.bar ?? 0] + n.beat;
        for (const m of meta) {
            const { bar, j, beats, a, local } = m;
            const owned = (bar.notes ?? []).map((n) => ({ ...n, bar: j }));
            if (local('melody').length && owned.some((n) => n.voice === 'melody'))
                throw Error('同一小节不能同时给 notes.melody 和 arrangement.melody');
            events.push(...owned, ...local('melody').map((n) => ({ ...n, bar: j, voice: 'melody' })));
            if (!m.enabled)
                continue;
            const ownsMelody = owned.some((n) => n.voice === 'melody') || a.melody !== undefined;
            const replace = bar.notes != null && bar.notes_mode !== 'overlay' && !Object.keys(a).length;
            m.enabled = !replace;
            if (replace)
                continue;
            const variation = a.variation ?? ['same', 'A_prime', 'contrast', 'A_prime'][phrase % 4];
            const density = a.density ?? .5, shapePhase = j % 4;
            decide(j, { beat: 0, decision: 'motif_variation', reason: 'phrase_structure', variation, change: shapePhase === 3 ? 'cadence_space' : shapePhase === 2 ? 'answer' : shapePhase === 1 ? 'A_prime' : 'A' });
            const targets = local('melody_targets');
            if (!ownsMelody) {
                const rhythm = shapePhase === 3 ? [0, 2] : variation === 'contrast' ? [0, 1, 2.5, 3] : [0, 1.5, 2, 3];
                const moments = [...new Set([...rhythm.filter(b => b < beats && (density > .25 || b % 2 === 0)), ...targets.map((n) => n.beat)])].sort((a, b) => a - b);
                for (let k = 0; k < moments.length; k++) {
                    const beat = moments[k];
                    if (beat >= beats)
                        throw Error('melody_targets 拍位越界');
                    const chord = bar.chords.find((c) => beat >= c.beatStart && beat < c.beatStart + c.beatLength), pcs = pcsFor(chord.chord), target = targets.find((n) => n.beat === beat);
                    let pitch = target ? pitchMidi(target.pitch) : nearest(pcs, lastMelody + direction * (shapePhase === 2 ? 2 : 1), Math.max(55, Math.min(...open)), 76);
                    if (!Number.isFinite(pitch))
                        throw Error('无法生成旋律');
                    if (!target && beat % 1 !== 0) {
                        const scale = pcsFor(score.key ?? 'C');
                        const root = parse(score.key ?? 'C').root;
                        const minor = (score.key ?? 'C').includes('m') && !(score.key ?? 'C').includes('maj');
                        const diatonic = (minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]).map(x => (x + root) % 12);
                        pitch = nearest([...new Set([...scale, ...diatonic])], lastMelody + direction, 55, 76);
                    }
                    if (beat % 1 === 0 && !pcs.includes(pitch % 12) && target)
                        throw Error('melody_targets 强拍必须是当前和弦音');
                    events.push({ bar: j, beat, dur: target?.dur ?? Math.min((moments[k + 1] ?? beats) - beat, 2), pitch, vel: target?.vel, phrase_accent: target?.phrase_accent, voice: 'melody', _generated: !target, _target: !!target });
                    lastMelody = pitch;
                    if (pitch >= 72)
                        direction = -1;
                    else if (pitch <= 60)
                        direction = 1;
                    decide(j, { beat, decision: 'melody', reason: target ? 'melody_target' : beat % 1 ? 'passing_tone' : 'chord_tone', pitch: pitchName(pitch) });
                }
            }
        }
        // Complete melody is known before accompanying any bar, including cross-bar sustains.
        const melody = events.filter(n => n.voice === 'melody').sort((a, b) => absolute(a) - absolute(b));
        function midi(n) { return n.pitch != null ? pitchMidi(n.pitch) : open[6 - n.string] + n.fret; }
        const filtered = events.filter(n => { if (!n._generated)
            return true; const m = meta[n.bar], breath = m.local('breath').find((b) => n.beat < b.beat + b.dur && n.beat + n.dur > b.beat); if (!breath)
            return true; if (n.beat < breath.beat) {
            n.dur = breath.beat - n.beat;
            return true;
        } decide(n.bar, { beat: n.beat, decision: 'omit', reason: 'breath', voice: n.voice, pitch: pitchName(midi(n)) }); return false; });
        for (const m of meta)
            for (const b of m.local('breath'))
                decide(m.j, { beat: b.beat, decision: 'rest', reason: 'breath', duration_beats: b.dur });
        const placed = accompanyPhrase(filtered, meta, starts, total, open, clock, ns => placeVoiceNotes(ns, open, { barStarts: starts, onDecision: d => { const { bar, ...v } = d; decide(bar, v); } }), midi, decide);
        for (const m of meta) {
            if (!m.enabled && !m.bar.notes?.some((n) => n.pitch != null))
                continue;
            m.bar.notes = placed.filter(n => n.bar === m.j).map(n => { const { bar, ...v } = n; return v; });
            m.bar.notes_mode = 'replace';
            if (m.a.ornament && m.a.ornament !== 'none') {
                let prior;
                for (const n of m.bar.notes) {
                    if (n._generated && n.voice === 'melody' && prior && n.string === prior.string && Math.abs(n.fret - prior.fret) <= 2 && n.fret !== prior.fret && n.beat - prior.beat <= 1) {
                        n.technique = n.fret > prior.fret ? 'h' : 'p';
                        decide(m.j, { beat: n.beat, decision: 'ornament', reason: m.a.ornament, technique: n.technique });
                    }
                    if (n.voice === 'melody')
                        prior = n;
                }
            }
        }
    }
    return score;
}
