// 茉林琴房 · 合奏大厅 0.4 —— 三琴同台,先后进退,名字由她定。
import { GuitarRuntime } from './engine/runtime.js';

const $ = (id) => document.getElementById(id);
const FAM = {
    wood: { label: '木吉他', manifest: './samples/manifest.json' },
    electric: { label: '电吉他', manifest: './samples/emily_guitar.json' },
    piano: { label: '钢琴', manifest: './samples/splendid_piano.json' },
};
const FAMS = Object.keys(FAM);
const state = {
    context: null,
    score: null,
    scoreURL: null,
    playing: false,
    instruments: Object.fromEntries(FAMS.map(f => [f, { rt: null, busy: false, playing: false, waiting: false }])),
};

/* ---------- 登录守卫 ---------- */
fetch('./session', { cache: 'no-store' }).then(r => { if (r.status === 401) setStatus('还没连接吉他——先回主页登录,再回来看它们。'); });

/* ---------- 命名 ---------- */
const nameInput = $('agent-name');
nameInput.value = localStorage.getItem('ensemble.agentName') ?? '';
const agentName = () => nameInput.value.trim() || 'Agent';
function applyNames() {
    localStorage.setItem('ensemble.agentName', nameInput.value.trim());
    for (const f of FAMS) {
        const btn = $(`card-${f}`).querySelector('.hand-btn');
        const inst = state.instruments[f];
        if (inst.busy) btn.textContent = '抱琴中…';
        else if (inst.rt) btn.textContent = `把${FAM[f].label}收回来`;
        else btn.textContent = `把${FAM[f].label}递给${agentName()}`;
    }
    if (!state.playing) $('start-all').textContent = `开始合奏`;
}
nameInput.addEventListener('input', applyNames);

/* ---------- 音频引擎 ---------- */
function ensureContext() {
    if (!state.context) state.context = new AudioContext({ latencyHint: 'playback' });
    if (state.context.state === 'suspended') void state.context.resume();
    return state.context;
}
function paint(fam) {
    const inst = state.instruments[fam];
    const card = $(`card-${fam}`);
    const st = card.querySelector('.st');
    const dot = card.querySelector('.dot');
    let label = '琴还没递', key = '';
    if (inst.busy) { label = '抱琴中…'; }
    else if (inst.rt && inst.playing && inst.waiting) { label = '停拍中——琴还压着他的手'; key = 'waiting'; }
    else if (inst.rt && inst.playing) { label = '演奏中'; key = 'playing'; }
    else if (inst.rt) { label = '就绪,等合奏开始'; key = 'ready'; }
    st.textContent = label;
    if (key) card.dataset.st = key; else delete card.dataset.st;
    card.querySelector('.mute-btn').disabled = !inst.playing;
    card.querySelector('.enter-bars').disabled = state.playing;
    applyNames();
}
function onEngineError(fam) {
    const inst = state.instruments[fam];
    inst.rt = null; inst.playing = false; inst.waiting = false;
    $(`card-${fam}`).querySelector('.st').textContent = '音频引擎异常,请刷新页面重试';
    paint(fam);
}
async function hand(fam) {
    const inst = state.instruments[fam];
    if (inst.busy) return;
    if (inst.rt) return unhand(fam);
    inst.busy = true; paint(fam);
    try {
        const rt = new GuitarRuntime(ensureContext(), () => onEngineError(fam), FAM[fam].manifest);
        await rt.preload();
        inst.rt = rt;
    } catch (e) {
        inst.rt = null;
        $(`card-${fam}`).querySelector('.st').textContent = e.message === 'Failed to fetch' ? '采样加载失败,检查网络后重试' : String(e.message ?? e);
    }
    inst.busy = false; paint(fam);
}
function unhand(fam) {
    const inst = state.instruments[fam];
    if (state.playing) return setStatus('合奏进行中,先「全员收琴」再收单把琴。');
    // 不调用 rt.close():它会关闭共享的 AudioContext,合奏引擎统一管 context 生命周期。
    try { inst.rt?.node?.disconnect(); } catch { }
    inst.rt = null; inst.playing = false; inst.waiting = false;
    paint(fam);
}
FAMS.forEach(f => $(`card-${f}`).querySelector('.hand-btn').addEventListener('click', () => hand(f)));

/* ---------- 曲谱 ---------- */
async function loadScore(url) {
    if (state.score && state.scoreURL === url) return state.score;
    const r = await fetch(url, { cache: 'no-store' });
    if (r.status === 401) { location.href = './'; throw new Error('需要登录'); }
    if (!r.ok) throw new Error('曲谱加载失败');
    state.score = await r.json();
    state.scoreURL = url;
    return state.score;
}

/* ---------- 合奏 ---------- */
function setStatus(text) { $('ens-status').textContent = text; }
const barMs = (bpm) => (60 / bpm) * 4 * 1000;

async function startAll() {
    if (state.playing) return;
    const bpm = Math.min(200, Math.max(40, Number($('ens-bpm').value) || 62));
    const performers = FAMS.filter(f => state.instruments[f].rt);
    if (!performers.length) return setStatus('琴还没递——把至少一把琴递给他,就能开始。');
    let score;
    try { score = await loadScore($('ens-score').value); }
    catch (e) { return setStatus(String(e.message ?? e)); }
    score = { ...score, bpm };
    state.playing = true;
    $('start-all').disabled = true;
    $('start-all').textContent = '合奏进行中…';
    const late = [];
    for (const f of performers) {
        const inst = state.instruments[f];
        const enterBars = Math.min(16, Math.max(0, Number($(`card-${f}`).querySelector('.enter-bars').value) || 0));
        const sessionId = crypto.randomUUID();
        try {
            await inst.rt.configure(score, sessionId, 0, false);
        } catch (e) {
            setStatus(`${FAM[f].label}装谱失败:${e.message ?? e}`);
            continue;
        }
        if (enterBars > 0) {
            inst.playing = true; inst.waiting = true; paint(f);
            late.push(setTimeout(async () => {
                try { await inst.rt.command('start'); inst.waiting = false; paint(f); }
                catch { onEngineError(f); }
            }, enterBars * barMs(bpm)));
            setStatus(`合奏开始——${FAM[f].label}将在第 ${enterBars} 小节进。`);
        } else {
            inst.rt.command('start').then(() => { inst.playing = true; paint(f); }).catch(() => onEngineError(f));
        }
    }
    const now = performers.filter(f => ($(`card-${f}`).querySelector('.enter-bars').value || '0') === '0').length;
    setStatus(late.length ? `合奏开始——${now} 把琴先进,${late.length} 把随后进。` : '合奏开始。');
}
$('start-all').addEventListener('click', () => { void startAll(); });

$('stop-all').addEventListener('click', () => {
    for (const f of FAMS) {
        const inst = state.instruments[f];
        inst.rt?.command('end').catch(() => { });
        inst.playing = false; inst.waiting = false;
        clearTimeout(inst.timer);
    }
    state.playing = false;
    $('start-all').disabled = false;
    applyNames();
    FAMS.forEach(paint);
    setStatus('全员收琴。琴还就着位,随时再来。');
});

/* 中途停拍/继续 */
FAMS.forEach(f => $(`card-${f}`).querySelector('.mute-btn').addEventListener('change', async (ev) => {
    const inst = state.instruments[f];
    if (!inst.playing) return;
    try {
        if (ev.target.checked) { await inst.rt.command('wait'); inst.waiting = true; }
        else { await inst.rt.command('resume'); inst.waiting = false; }
    } catch { onEngineError(f); }
    paint(f);
}));

/* ---------- 换图 ---------- */
FAMS.forEach(f => {
    const art = $(`art-${f}`);
    const svg = art.querySelector('svg');
    const img = art.querySelector('img');
    const reset = art.querySelector('.art-reset');
    const file = art.querySelector('.art-file');
    const saved = localStorage.getItem(`ensemble.art.${f}`);
    if (saved) { img.src = saved; img.hidden = false; svg.style.display = 'none'; reset.hidden = false; }
    file.addEventListener('change', () => {
        const fr = new FileReader();
        fr.onload = () => {
            img.src = String(fr.result); img.hidden = false; svg.style.display = 'none'; reset.hidden = false;
            try { localStorage.setItem(`ensemble.art.${f}`, String(fr.result)); } catch { }
        };
        if (file.files?.[0]) fr.readAsDataURL(file.files[0]);
        file.value = '';
    });
    reset.addEventListener('click', (ev) => {
        ev.stopPropagation();
        localStorage.removeItem(`ensemble.art.${f}`);
        img.hidden = true; img.removeAttribute('src'); svg.style.display = ''; reset.hidden = true;
    });
});

addEventListener('beforeunload', () => { try { state.context?.close(); } catch { } });
applyNames();
FAMS.forEach(paint);
setStatus('琴还没递——把至少一把琴递给他,就能开始。');
