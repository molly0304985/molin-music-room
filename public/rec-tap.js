// 录音分接头(2026-12-19 林末接):两个输入——0=乐器混音,1=人声;自己不发声,只把 PCM16 送回页面。
// 页面那边负责拼 WAV、存本机、上传和出混音。人声只有页面点头才收。
class RecTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false;
    this.vocal = false;
    this.g = new Int16Array(8192);
    this.v = new Int16Array(8192);
    this.gn = 0;
    this.vn = 0;
    this.port.onmessage = e => {
      const d = e.data;
      if (d === 'start') { this.on = true; this.gn = this.vn = 0; }
      else if (d === 'stop') { this.on = false; this.flush(); this.port.postMessage({ done: true }); }
      else if (d && d.type === 'vocal') this.vocal = !!d.on;
    };
  }
  push(kind, input) {
    const buf = kind === 'g' ? this.g : this.v;
    let n = kind === 'g' ? this.gn : this.vn;
    for (let i = 0; i < input.length; i++) {
      const x = input[i], s = x < -1 ? -1 : x > 1 ? 1 : x;
      buf[n++] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
      if (n === buf.length) { this.port.postMessage({ [kind]: buf.slice(0) }); n = 0; }
    }
    if (kind === 'g') this.gn = n; else this.vn = n;
  }
  flush() {
    if (this.gn) { this.port.postMessage({ g: this.g.slice(0, this.gn) }); this.gn = 0; }
    if (this.vn) { this.port.postMessage({ v: this.v.slice(0, this.vn) }); this.vn = 0; }
  }
  process(inputs, outputs) {
    const out = outputs[0] && outputs[0][0];
    if (out) out.fill(0);
    if (!this.on) return true;
    const a = inputs[0] && inputs[0][0], b = inputs[1] && inputs[1][0];
    if (a && a.length) this.push('g', a);
    if (this.vocal && b && b.length) this.push('v', b);
    return true;
  }
}
registerProcessor('rec-tap', RecTap);
