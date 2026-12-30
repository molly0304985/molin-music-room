// Conservative last -18 dB crossing of 50 ms RMS, max of all four layers and both RR.
// Measured from bundled Shinyguitar CC0 bank; root/velocity selection cannot shorten this bound.
export const DECAY18 = { "37": 1.8, "40": 1.25, "42": 0.9500000000000001, "45": 1.25, "48": 1.6500000000000001, "51": 3.6500000000000004, "54": 2.0500000000000003, "57": 3.95, "60": 1.85, "63": 1.2000000000000002, "66": 1.75, "69": 1.05, "72": 1.4500000000000002, "75": 1.25, "78": 1.75, "81": 0.8500000000000001, "84": 0.4 };
export function decay18Seconds(midi) { const root = Object.keys(DECAY18).map(Number).sort((a, b) => Math.abs(a - midi) - Math.abs(b - midi) || a - b)[0]; return DECAY18[root] / 2 ** ((midi - root) / 12); }
