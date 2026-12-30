export const VOICINGS = {
    G: [3, 2, 0, 0, 0, 3], C: [-1, 3, 2, 0, 1, 0], Cadd9: [-1, 3, 2, 0, 3, 3],
    D: [-1, -1, 0, 2, 3, 2], Em: [0, 2, 2, 0, 0, 0], Em7: [0, 2, 2, 0, 3, 3],
    Am: [-1, 0, 2, 2, 1, 0], Am7: [-1, 0, 2, 0, 1, 0], Cmaj7: [-1, 3, 2, 0, 0, 0],
};
const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
for (let root = 0; root < 12; root++)
    for (const [quality, shape] of Object.entries({ '': [0, 2, 2, 1, 0, 0], m: [0, 2, 2, 0, 0, 0], '7': [0, 2, 0, 1, 0, 0], m7: [0, 2, 0, 0, 0, 0], maj7: [0, -1, 1, 1, 0, 0], add9: [0, 2, 4, 1, 0, 0], sus4: [0, 2, 2, 2, 0, 0] })) {
        const name = ROOTS[root] + quality;
        if (!VOICINGS[name]) {
            const fret = (root - 4 + 12) % 12;
            VOICINGS[name] = shape.map(x => x < 0 ? -1 : x + fret);
        }
    }
// Common slash voicings retain their specified lowest pitch; not arbitrary inversions.
VOICINGS.Gsus4 = [3, -1, 0, 0, 1, 3];
for (const [name, shape] of Object.entries({ 'Dm7/G': [3, -1, 0, 2, 1, 1], 'E7/G': [3, -1, 0, 1, 0, 0], 'Em/G': [3, -1, 2, 0, 0, 0] }))
    for (let n = 0; n < 12; n++) {
        const target = transposeChord(name, n);
        if (!VOICINGS[target])
            VOICINGS[target] = shape.map(x => x < 0 ? -1 : x + n);
    }
export function chordRoot(chord) { return /^([A-G][#b]?)/.exec(transposeChord(chord, 0))[1]; }
export function transposeChord(chord, semitones) {
    const m = /^([A-G])([#b]?)(m7|maj7|add9|sus4|m|7)?(?:\/([A-G])([#b]?))?$/.exec(chord);
    if (!m)
        throw new Error('不支持的和弦 ' + chord);
    const root = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    const bass = m[4] ? { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[4]] + (m[5] === '#' ? 1 : m[5] === 'b' ? -1 : 0) : null;
    return ROOTS[((root + semitones) % 12 + 12) % 12] + (m[3] ?? '') + (bass === null ? '' : '/' + ROOTS[((bass + semitones) % 12 + 12) % 12]);
}
const OPEN = [40, 45, 50, 55, 59, 64];
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function validIntent(x) {
    return !!x && Object.hasOwn(VOICINGS, x.chord) && ['gentle_strum', 'normal_strum', 'open_strum', 'muted_strum', 'fingerpick'].includes(x.pattern) && Number.isFinite(x.energy) && x.energy >= 0 && x.energy <= 1;
}
export function makeBar(intent, bpm, random = Math.random) {
    if (!validIntent(intent) || !Number.isFinite(bpm) || bpm < 40 || bpm > 200)
        throw new Error('Invalid guitar intent or tempo');
    const beat = 60000 / bpm;
    const strings = VOICINGS[intent.chord].map((fret, i) => ({ fret, i })).filter(s => s.fret >= 0);
    const events = [];
    const add = (s, offset, accent, duration) => {
        const midi = OPEN[s.i] + s.fret;
        events.push({ fret: s.fret, pm: intent.pattern === 'muted_strum', string: 6 - s.i, midi, note: NAMES[midi % 12] + (Math.floor(midi / 12) - 1), offsetMs: offset,
            velocity: Math.max(.08, Math.min(.95, (.25 + intent.energy * .62) * accent + (random() - .5) * .055)), durationMs: intent.pattern === 'muted_strum' ? 95 : duration });
    };
    if (intent.pattern === 'fingerpick') {
        const top = strings.length - 1, order = [0, 2, 3, top, 1, 3, 2, top];
        order.forEach((n, i) => add(strings[Math.min(n, strings.length - 1)], i * beat / 2 + random() * 3, i % 4 === 0 ? 1 : .85, beat * 2.2));
    }
    else {
        const strokes = intent.pattern === 'gentle_strum' ? [[0, 1, 1], [1.5, -1, .65], [2, 1, .86], [3.5, -1, .6]] : intent.pattern === 'open_strum' ? [[0, 1, 1.12], [1.5, -1, .74], [2, 1, 1], [3, -1, .7], [3.5, -1, .82]] : [[0, 1, 1], [1, 1, .83], [1.5, -1, .65], [2.5, -1, .7], [3, 1, .9], [3.5, -1, .6]];
        for (const [position, direction, accent] of strokes) {
            const ordered = direction === 1 ? strings : [...strings].reverse().slice(0, intent.pattern === 'open_strum' ? 4 : 3);
            ordered.forEach((s, i) => add(s, position * beat + i * (direction === 1 ? 12 : 9) + random() * 3, accent, beat * (intent.pattern === 'open_strum' ? 3.8 : 2.8)));
        }
        if (intent.pattern === 'muted_strum')
            for (const offset of [beat, 3 * beat])
                events.push({ string: 0, midi: 60, note: 'mute', offsetMs: offset, velocity: .17 + intent.energy * .15, durationMs: 90, articulation: 'mute' });
    }
    return events.sort((a, b) => a.offsetMs - b.offsetMs);
}
