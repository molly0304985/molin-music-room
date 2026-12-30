import { SessionRuntime } from './session.js';
import { AcousticGate } from './acoustics.js';
import { Capture } from './capture.js';
class GuitarProcessor extends AudioWorkletProcessor {
    runtime;
    report = 0;
    until = 0;
    seen = new Map();
    acoustic = new AcousticGate(sampleRate);
    mic = false;
    capture;
    capturing = false;
    recordEnabled = true;
    recordVocal = false;
    constructor() {
        super();
        this.port.onmessage = ({ data: d }) => {
            if (d.type === 'lease') {
                this.until = d.until;
                if (d.until > Date.now() && this.runtime?.session?.playback === 'paused' && this.runtime.session.pausedReason === 'connection')
                    this.runtime.resume();
                return;
            }
            if (d.type === 'ack') {
                this.runtime?.acknowledge(d.localSeq, d.cursor);
                return;
            }
            const prior = this.seen.get(d.id);
            if (prior) {
                this.port.postMessage({ ...prior, state: this.runtime?.snapshot() });
                return;
            }
            if (this.runtime)
                this.runtime.busy = true;
            try {
                if (d.type === 'load') {
                    this.runtime = new SessionRuntime(sampleRate, d.regions);
                }
                else if (d.type === 'configure') {
                    this.runtime.configure(d.score, d.sessionId, d.cursor);
                    this.recordEnabled = d.record !== false;
                    this.recordVocal = d.recordVocal === true;
                    this.capture = undefined;
                    this.capturing = false;
                }
                else if (d.type === 'configure_improv') {
                    this.runtime.configureImprov(d.bpm, d.barsPerPhrase, d.sessionId, d.cursor);
                    this.recordEnabled = d.record !== false;
                    this.recordVocal = d.recordVocal === true;
                    this.capture = undefined;
                    this.capturing = false;
                }
                else {
                    if (d.sessionId !== this.runtime?.session?.sessionId)
                        throw new Error('旧 session 的命令已拒绝');
                    if (['start', 'intent', 'resume', 'wait', 'fill', 'hold', 'tease'].includes(d.type) && Date.now() >= this.until)
                        throw new Error('连接尚未就绪，请稍后继续');
                    if (d.type === 'start')
                        this.runtime.start(d.style, d.energy, d.bpm, d.bars_per_phrase, d.time_signature, d.progression, d.arrangement, d.seed);
                    else if (d.type === 'intent')
                        this.runtime.intent(d.intent, d.id);
                    else if (d.type === 'wait')
                        this.runtime.wait();
                    else if (d.type === 'resume')
                        this.runtime.resume();
                    else if (d.type === 'stop')
                        this.runtime.stop(d.source === 'agent' ? 'agent_stop' : 'user_stop');
                    else if (d.type === 'pause')
                        this.runtime.pause('audio');
                    else if (d.type === 'microphone') {
                        this.mic = d.enabled === true;
                        this.acoustic.reset();
                        this.runtime.microphone(this.mic);
                    }
                    else if (['fill', 'hold', 'tease'].includes(d.type))
                        this.runtime.action(d.type);
                    else
                        throw new Error('Unknown command');
                }
                const result = { type: 'reply', id: d.id, ok: true, state: this.runtime?.snapshot() };
                this.seen.set(d.id, result);
                this.port.postMessage(result);
            }
            catch (e) {
                if (d.type === 'intent')
                    this.runtime?.record('intent', { status: 'rejected', command_id: d.id, reason: 'invalid_or_stale' });
                this.port.postMessage({ type: 'reply', id: d.id, ok: false, error: e instanceof Error ? e.message : '音频引擎异常' });
            }
            if (this.seen.size > 256)
                this.seen.delete(this.seen.keys().next().value);
            this.port.postMessage({ type: 'state', ...this.runtime?.snapshot() });
            if (this.runtime)
                this.runtime.busy = false;
        };
    }
    process(inputs, outputs) {
        const mono = outputs[0]?.[0];
        if (!mono)
            return true;
        try {
            if (this.runtime?.busy) {
                mono.fill(0);
                return true;
            }
            if (Date.now() >= this.until)
                this.runtime?.pause('connection');
            const before = this.runtime?.session?.playback;
            if (this.recordEnabled && !this.capturing && before === 'playing') {
                this.capturing = true;
                this.capture = new Capture(sampleRate, this.recordVocal, (g, v) => this.port.postMessage({ type: 'pcm', g, v }, v ? [g.buffer, v.buffer] : [g.buffer]));
                this.port.postMessage({ type: 'record_start', sessionId: this.runtime.session.sessionId, songId: this.runtime.session.songId });
            }
            this.runtime?.render(mono);
            if (this.capture && before !== 'ended')
                this.capture.process(mono, this.recordVocal ? inputs[0]?.[0] : undefined);
            if (this.capture && this.runtime?.session?.playback === 'ended') {
                this.capture.flush();
                this.port.postMessage({ type: 'record_done', sessionId: this.runtime.session.sessionId, songId: this.runtime.session.songId, truncated: this.capture.truncated, log: this.runtime.drainLog() });
                this.capture = undefined;
            }
            if (this.mic) {
                const input = inputs[0]?.[0];
                if (input) {
                    const a = this.acoustic.process(input, mono);
                    if (a.calibrated)
                        this.runtime?.acoustic(a.active, mono.length, a.energy);
                }
                else {
                    this.mic = false;
                    this.runtime?.microphone(false);
                }
            }
        }
        catch (e) {
            this.runtime?.pause('audio');
            mono.fill(0);
            this.port.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) });
        }
        for (let ch = 1; ch < outputs[0].length; ch++)
            outputs[0][ch].set(mono);
        this.report += mono.length;
        if (this.report >= sampleRate / 4) {
            this.report = 0;
            this.port.postMessage({ type: 'telemetry', sessionId: this.runtime?.session?.sessionId, songId: this.runtime?.session?.songId, log: this.runtime?.drainLog() ?? [] });
            this.port.postMessage({ type: 'state', ...this.runtime?.snapshot(), acoustic: this.mic ? this.acoustic.state : null });
        }
        return true;
    }
}
registerProcessor('stringhand', GuitarProcessor);
