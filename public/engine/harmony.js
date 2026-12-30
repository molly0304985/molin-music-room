import { VOICINGS } from './brain.js';
export const TUNINGS = { standard: [40, 45, 50, 55, 59, 64], drop_d: [38, 45, 50, 55, 59, 64], dadgad: [38, 45, 50, 55, 57, 62], open_d: [38, 45, 50, 54, 57, 62], open_g: [38, 43, 50, 55, 59, 62] };
export const DYN = { pp: 31 / 127, p: 47 / 127, mp: 63 / 127, mf: 79 / 127, f: 95 / 127, ff: 111 / 127 };
const ROOT = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const QUALITIES = { '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11], add9: [0, 4, 7, 2], sus4: [0, 5, 7], sus2: [0, 2, 7], '6': [0, 4, 7, 9], m6: [0, 3, 7, 9], '9': [0, 4, 7, 10, 2], maj9: [0, 4, 7, 11, 2], '7sus4': [0, 5, 7, 10], dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10], aug: [0, 4, 8] };
const OPEN_SHAPES = { A: [-1, 0, 2, 2, 2, 0], A7: [-1, 0, 2, 0, 2, 0], Dm: [-1, -1, 0, 2, 3, 1], Dm7: [-1, -1, 0, 2, 1, 1], E: [0, 2, 2, 1, 0, 0], E7: [0, 2, 0, 1, 0, 0], F: [-1, -1, 3, 2, 1, 1], Fmaj7: [-1, -1, 3, 2, 1, 0], D7: [-1, -1, 0, 2, 1, 2], B7: [-1, 2, 1, 2, 0, 2], Am6: [-1, 0, 2, 2, 1, 2], D6: [-1, -1, 0, 2, 0, 2], Asus2: [-1, 0, 2, 2, 0, 0] };
export function parse(chord) { const m = /^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/.exec(chord); if (!m || !QUALITIES[m[3]])
    throw Error('Unsupported chord ' + chord); const pc = (x, a) => ((ROOT[x] + (a === '#' ? 1 : a === 'b' ? -1 : 0)) + 12) % 12; return { root: pc(m[1], m[2]), quality: m[3], bass: m[4] ? pc(m[4], m[5]) : pc(m[1], m[2]) }; }
const shapeCache = new Map();
export function chooseFrets(chord, open, previous = [], explicit) {
    if (explicit)
        return [...explicit];
    const cacheKey = JSON.stringify([chord, open, previous]);
    const cached = shapeCache.get(cacheKey);
    if (cached)
        return [...cached];
    const c = parse(chord), pcs = QUALITIES[c.quality].map(x => (x + c.root) % 12), name = NAMES[c.root] + c.quality, candidates = [];
    const templates = { '6': [0, [-1, 3, 2, 2, 1, 0]], m6: [9, [-1, 0, 2, 2, 1, 2]], '9': [0, [-1, 3, 2, 3, 3, 3]], maj9: [0, [-1, 3, 2, 4, 3, -1]], sus2: [9, [-1, 0, 2, 2, 0, 0]], '7sus4': [9, [-1, 0, 2, 0, 3, 0]], dim7: [11, [-1, 2, 3, 1, 3, -1]], m7b5: [11, [-1, 2, 3, 2, 3, -1]], aug: [0, [-1, 3, 2, 1, 1, -1]] };
    const standard = open.every((x, i) => x === TUNINGS.standard[i]);
    if (standard) {
        const known = OPEN_SHAPES[name] ?? VOICINGS[name];
        if (known && c.bass === c.root) {
            if (known.includes(0) && Math.max(...known) <= 3) {
                shapeCache.set(cacheKey, [...known]);
                return [...known];
            }
            candidates.push([...known]);
        }
        const template = templates[c.quality];
        if (template && c.bass === c.root) {
            const shift = (c.root - template[0] + 12) % 12;
            candidates.push(template[1].map(f => f < 0 ? -1 : f + shift));
        }
    }
    // Bounded search across playable four-fret windows; includes A/E positions and small upper shapes.
    for (let pos = 0; pos <= 12; pos++) {
        const shape = open.map(p => { const options = Array.from({ length: Math.min(20, pos + 4) }, (_, i) => i).filter(f => (f === 0 || f >= pos) && pcs.includes((p + f) % 12)); return options.sort((a, b) => (a === 0 ? -2 : a - pos) - (b === 0 ? -2 : b - pos))[0] ?? -1; });
        for (let bassString = 0; bassString < 3; bassString++) {
            const bassFrets = Array.from({ length: 20 }, (_, i) => i).filter(f => (open[bassString] + f) % 12 === c.bass && (f === 0 || f >= pos && f <= pos + 3));
            for (const bassFret of bassFrets) {
                const x = [...shape];
                for (let i = 0; i < bassString; i++)
                    x[i] = -1;
                x[bassString] = bassFret;
                const used = x.map((f, i) => f < 0 ? -1 : (open[i] + f) % 12).filter(x => x >= 0), nonzero = x.filter(f => f > 0);
                if (Math.min(...x.map((f, i) => f < 0 ? Infinity : open[i] + f)) === open[bassString] + bassFret && used.length >= 3 && pcs.every(p => used.includes(p)) && Math.max(0, ...nonzero) - Math.min(...nonzero) <= 4)
                    candidates.push(x);
            }
        }
    }
    // Extended chords may omit the fifth, but retain their defining tones and requested bass.
    if (!candidates.length)
        throw Error('无法自动找到指型，请填写 frets 或 notes: ' + chord);
    const position = (x) => { const f = x.filter(v => v > 0); return f.length ? f.reduce((a, b) => a + b, 0) / f.length : 0; };
    const bass = (x) => Math.min(...x.map((f, i) => f < 0 ? Infinity : open[i] + f));
    const cost = (x) => Math.abs(position(x) - position(previous)) * 1.5 + position(x) * .4 - x.filter(f => f === 0).length * 2 + (previous.length ? Math.abs(bass(x) - bass(previous)) * .2 : 0);
    const chosen = candidates.sort((a, b) => cost(a) - cost(b))[0];
    if (shapeCache.size > 512)
        shapeCache.delete(shapeCache.keys().next().value);
    shapeCache.set(cacheKey, chosen);
    return [...chosen];
}
