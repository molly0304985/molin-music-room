export class AcousticGate {
    hop;
    decimation;
    count = 0;
    sumMic = 0;
    sumRef = 0;
    mic = [];
    reference = [];
    age = 0;
    attack = 0;
    quiet = 0;
    floor = .002;
    leakage = 0;
    enabled = false;
    state = { active: false, energy: 0, echo: 0, calibrated: false };
    constructor(rate) { this.decimation = Math.max(1, Math.round(rate / 4000)); this.hop = Math.round(rate / this.decimation * .02); }
    reset() { this.count = 0; this.sumMic = 0; this.sumRef = 0; this.mic = []; this.reference = []; this.age = 0; this.attack = 0; this.quiet = 0; this.floor = .002; this.leakage = 0; this.state = { active: false, energy: 0, echo: 0, calibrated: false }; this.enabled = true; }
    process(mic, reference) {
        if (!this.enabled)
            this.reset();
        for (let i = 0; i < reference.length; i++) {
            this.sumMic += mic[i] ?? 0;
            this.sumRef += reference[i];
            if (++this.count < this.decimation)
                continue;
            this.mic.push(this.sumMic / this.count);
            this.reference.push(this.sumRef / this.count);
            this.count = 0;
            this.sumMic = 0;
            this.sumRef = 0;
            if (this.mic.length === this.hop) {
                this.frame();
                this.mic = [];
                if (this.reference.length > this.hop * 17)
                    this.reference.splice(0, this.reference.length - this.hop * 17);
            }
        }
        return this.state;
    }
    frame() {
        const n = this.hop, mean = this.mic.reduce((a, b) => a + b, 0) / n;
        let power = 0;
        for (const x of this.mic)
            power += (x - mean) ** 2;
        power /= n;
        let best = 0, refPower = 0;
        // Search speaker-to-microphone delay (0–300 ms). Only aggregate values leave this object.
        for (let lag = 0; lag <= n * 15; lag += 4) {
            const start = this.reference.length - n - lag;
            if (start < 0)
                continue;
            let dot = 0, p = 0, avg = 0;
            for (let i = 0; i < n; i++)
                avg += this.reference[start + i];
            avg /= n;
            for (let i = 0; i < n; i++) {
                const r = this.reference[start + i] - avg;
                dot += (this.mic[i] - mean) * r;
                p += r * r;
            }
            p /= n;
            refPower = Math.max(refPower, p);
            const correlation = dot * dot / (n * n * power * p + 1e-15);
            best = Math.max(best, correlation);
        }
        const rms = Math.sqrt(power), residual = rms * Math.sqrt(Math.max(0, 1 - best));
        this.age += 20;
        if (this.age <= 1800) {
            this.floor = Math.min(.03, Math.max(this.floor * .995, residual * .3));
            if (refPower > 1e-6)
                this.leakage = Math.max(this.leakage, Math.min(4, rms / Math.sqrt(refPower)));
            this.state = { active: false, energy: rms, echo: best, calibrated: false };
            return;
        }
        const threshold = Math.max(.007, this.floor * 3, Math.sqrt(refPower) * this.leakage * .3);
        const candidate = residual > threshold && best < .90;
        if (candidate) {
            this.attack += 20;
            this.quiet = 0;
        }
        else {
            this.attack = 0;
            this.quiet += 20;
            if (rms < threshold)
                this.floor = Math.max(.0015, this.floor * .998 + rms * .002);
        }
        const active = this.state.active ? this.quiet < 800 : this.attack >= 180;
        this.state = { active, energy: rms, echo: best, calibrated: true };
    }
}
