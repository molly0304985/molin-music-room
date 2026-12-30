import { Recorder, listTakes, uploadTake } from './recording.js';
import { GuitarRuntime } from './runtime.js';
import { GuitarBridge } from './bridge.js';
import { demoScore, editScore, sectionMode } from './score.js';
import { lyricWindow } from './lyrics.js';
import { listScores, saveScore, deleteScore } from './library.js';
const $ = (id) => document.getElementById(id);
const hand = $('hand'), wait = $('wait'), resume = $('resume'), end = $('end'), songs = $('songs'), file = $('import');
const status = $('status');
let score = demoScore(), library = [score], runtime, bridge, releaseLock, wake, busy = false;
let serverScores = [];
const mode = $('mode');
const mic = $('mic'), tone = $('tone');
let micBusy = false, ended = false;
const builtins = () => { const second = demoScore(); second.id = 'quiet-evening'; second.title = '晚风里的四个和弦'; second.bpm = 96; second.bars = second.bars.slice(0, 32); second.sections = [{ id: 'evening', name: '晚风', startBar: 0, endBar: 31 }]; second.bars.forEach(b => b.sectionId = 'evening'); return [demoScore(), second]; };
async function reloadLibrary() { const saved = await listScores(); library = [...builtins().filter(x => !saved.some(s => s.id === x.id)), ...saved, ...serverScores.filter(s => !saved.some(x => x.id === s.id))]; options(); }
function editorView() {
    $('bpm').value = String(score.bpm);
    $('transpose').value = '0';
    $('sections-edit').value = score.sections.map(s => `${s.startBar + 1} ${s.name}`).join('\n');
    $('phrases-edit').value = score.bars.filter((b, i) => !i || b.phraseIndex !== score.bars[i - 1].phraseIndex).map(b => b.index + 1).join(', ');
    $('instrumental-edit').value = score.sections.filter(s => sectionMode(s) === 'instrumental').map(s => s.startBar + 1).join(', ');
    $('lyrics-edit').value = score.bars.filter(b => b.lyricCue).map(b => `${b.index + 1} ${b.lyricCue.replace(/\n/g, ' / ')}`).join('\n');
    $('delete-song').disabled = builtins().some(x => x.id === score.id);
}
let connected = false, notice = '准备好了。选一首歌，把吉他递给Agent。';
function say(text) { notice = text; status.textContent = text; }
function songView() { if (mode.value === 'improv') {
    $('song-title').textContent = '今晚，随你弹';
    $('song-subtitle').textContent = '无谱即兴 · 下一句由Agent决定';
    $('lyric').textContent = '没有新一句时，吉他会重复上一句。';
    $('lyric-next').textContent = '';
    $('progress').textContent = '';
    $('section').textContent = '即兴';
    return;
} $('song-title').textContent = score.title ?? score.id; $('song-subtitle').textContent = builtins().some(x => x.id === score.id) ? '原创伴奏 · 只在这里响起' : '私人曲谱 · 只在这台设备'; $('lyric').textContent = lyricWindow(score, 0).current; $('lyric-next').textContent = lyricWindow(score, 0).next ? '接下来 · ' + lyricWindow(score, 0).next : ''; $('progress').textContent = '歌词仅你可见'; $('chord').textContent = ''; $('section').textContent = '琴弦已经准备好了'; editorView(); }
function options() { songs.replaceChildren(...library.map(s => { const o = document.createElement('option'); o.value = s.id; o.textContent = s.title ?? s.id; return o; })); songs.value = score.id; songView(); }
function paint(state) {
    const s = state.session;
    if (!s)
        return;
    if (s.mode === 'improv') {
        $('section').textContent = '即兴';
        $('lyric').textContent = '跟着他，慢慢唱。';
        $('lyric-next').textContent = '';
        $('progress').textContent = `第 ${s.position.phraseIndex + 1} 句 · 第 ${s.position.barIndex + 1} 小节`;
    }
    else {
        $('section').textContent = score.sections.find(x => x.id === s.position.sectionId)?.name ?? '';
        const lyrics = lyricWindow(score, s.position.barIndex);
        $('lyric').textContent = lyrics.current;
        $('lyric-next').textContent = lyrics.next ? '接下来 · ' + lyrics.next : '';
        $('progress').textContent = lyrics.progress + ' · 歌词仅你可见';
    }
    $('chord').textContent = s.playback === 'idle' ? '' : s.guitar.currentChord;
    document.body.dataset.playback = s.playback;
    wait.disabled = s.playback !== 'playing' || s.waitPending;
    resume.disabled = !(s.playback === 'vamping' || s.playback === 'paused' || s.waitPending) || !connected || s.resumePending;
    end.disabled = s.playback === 'ended' || s.playback === 'ending';
    if (s.playback === 'playing')
        status.textContent = s.waitPending ? '这一小节弹完，就轻轻等你。' : s.listening.mode === 'instrumental' ? '这一段他自己弹，你不用开口催他。' : '慢慢唱，吉他会一直陪着。';
    else if (s.playback === 'vamping')
        status.textContent = s.resumePending ? '好，下一小节一起接上。' : '不着急，我在这里等你。';
    else if (s.playback === 'paused')
        status.textContent = connected ? '已经重新连接，点“继续”从这一小节接上。' : notice.includes('重新') || notice.includes('另一页') ? notice : '连接或音频被系统暂停，恢复后点“继续”。';
    else if (s.playback === 'ending')
        status.textContent = '让最后一根弦，慢慢落下来。';
    else if (s.playback === 'ended') {
        status.textContent = s.finishReason === 'score_end' ? '这一曲唱完了。还想听哪首？' : s.finishReason === 'agent_stop' ? 'Agent轻轻收了尾。' : '已经轻轻收尾，录音正在保存。';
        wake?.release();
        hand.textContent = '再把吉他递给Agent';
        hand.disabled = false;
        songs.disabled = false;
        file.disabled = false;
        tone.disabled = false;
        mode.disabled = false;
        $('session-options').disabled = false;
        $('score-fields').disabled = false;
        if (!ended) {
            ended = true;
            runtime?.disableMicrophone();
        }
    }
    else
        status.textContent = notice;
    $('debug-content').textContent = JSON.stringify({ session: s, diagnostics: state.diagnostics, connected }, null, 2);
    if (s.listening.enabled)
        $('mic-status').textContent = s.listening.mode === 'instrumental' ? '器乐段自动向前；进入演唱段再听你唱。' : state.acoustic?.calibrated ? (s.listening.active ? '听见你了，吉他会轻一些。' : s.listening.longSilence ? '轻轻等你，再唱就接上。' : '正在本地听唱。') : '先安静两秒，让吉他认识房间的声音。';
    else if (!micBusy && s.playback === 'ended')
        $('mic-status').textContent = '这一曲已关闭麦克风。';
    else if (!micBusy && mic.checked)
        $('mic-status').textContent = '麦克风未开启，仍可用等我／继续。';
    bridge?.publish(state);
}
async function holdLock() {
    if (!navigator.locks)
        return;
    await new Promise((resolve, reject) => { const released = navigator.locks.request('stringhand-audio', { ifAvailable: true }, async (lock) => { if (!lock) {
        reject(new Error('另一个页面已拿着吉他，请先在那里结束'));
        return;
    } await new Promise(release => { releaseLock = async () => { release(); await released; }; resolve(); }); }); released.catch(reject); });
}
hand.onclick = async () => {
    if (busy || (runtime && runtime.state.session?.playback !== 'ended'))
        return;
    busy = true;
    hand.disabled = true;
    songs.disabled = true;
    file.disabled = true;
    tone.disabled = true;
    mode.disabled = true;
    $('session-options').disabled = true;
    $('score-fields').disabled = true;
    // Unlock before any asynchronous lock, fetch, decoding or tool call.
    const context = new AudioContext({ latencyHint: 'playback' }), unlocked = context.resume();
    try {
        if (runtime) {
            await bridge?.close();
            await releaseLock?.();
            runtime = undefined;
            bridge = undefined;
            releaseLock = undefined;
        }
        ended = false;
        await unlocked;
        await holdLock();
        say('正在把吉他抱过来…');
        runtime = new GuitarRuntime(context, () => say('音频引擎异常，请刷新后重新递琴。'), ({expressive:'./samples/expressive.json',classical:'./samples/classical_guitar.json',emily:'./samples/emily_guitar.json',splendid:'./samples/splendid_piano.json'})[tone.value] || './samples/manifest.json');
        runtime.onState = paint;
        runtime.recorder = new Recorder($('upload-vocal').checked);
        runtime.recorder.onSaved = take => { void completeTake(take); };
        runtime.recorder.onError = text => $('record-status').textContent = text;
        await runtime.preload();
        bridge = new GuitarBridge(runtime);
        bridge.onConnection = (ok, note) => { connected = ok; if (!ok)
            say(note); if (runtime?.state.session)
            paint(runtime.state); };
        const ready = await bridge.connect();
        const recordVocal = $('record-vocal').checked && mic.checked;
        if (mode.value === 'improv')
            await runtime.configureImprov(Number($('improv-bpm').value), Number($('improv-bars').value), ready.sessionId, ready.cursor, recordVocal);
        else
            await runtime.configure(score, ready.sessionId, ready.cursor, recordVocal);
        context.onstatechange = () => { }; // 2026-09-30 本地补丁:后台不再自动暂停琴,由用户手动控制
        if (mic.checked)
            void microphone();
        // configure reply carries the authoritative snapshot before sending handoff.
        bridge.publish(runtime.state, true);
        const result = await bridge.handoff();
        say(result.note);
        hand.textContent = result.delivered ? '吉他已递给Agent' : '吉他已就绪';
        end.disabled = false;
        context.onstatechange = () => { }; // 2026-09-30 本地补丁:后台不再自动暂停琴,由用户手动控制
        if (navigator.wakeLock)
            wake = await navigator.wakeLock.request('screen').catch(() => undefined);
    }
    catch (e) {
        say(e instanceof Error ? e.message : '递琴失败，请重试');
        await (bridge ? bridge.close() : context.close()).catch(() => { });
        runtime = undefined;
        bridge = undefined;
        releaseLock?.();
        hand.disabled = false;
        songs.disabled = false;
        file.disabled = false;
        tone.disabled = false;
        mode.disabled = false;
        $('session-options').disabled = false;
        $('score-fields').disabled = false;
    }
    finally {
        busy = false;
    }
};
wait.onclick = () => runtime?.command('wait').catch(e => say(e.message));
resume.onclick = () => { const active = runtime; if (!active)
    return; const unlocked = active.context.resume(); unlocked.then(() => active.command('resume')).catch(e => say(e.message)); };
end.onclick = () => runtime?.command('stop', { source: 'user' }).catch(e => say(e.message));
songs.onchange = () => { score = library.find(s => s.id === songs.value); songView(); };
file.onchange = async () => { try {
    const f = file.files?.[0];
    if (!f)
        return;
    if (f.size > 1024 * 1024)
        throw new Error('曲谱文件请小于 1 MB');
    const data = JSON.parse(await f.text());
    if (library.some(s => s.id === data.id))
        data.id = 'local-' + crypto.randomUUID();
    score = await saveScore(data);
    await reloadLibrary();
    say('私人曲谱已保存在这台设备，歌词不会发给Agent。');
}
catch (e) {
    say(e instanceof Error ? e.message : '曲谱导入失败');
}
finally {
    file.value = '';
} };
async function microphone() {
    if (!runtime || micBusy)
        return;
    const active = runtime;
    micBusy = true;
    try {
        if (mic.checked) {
            $('mic-status').textContent = '正在请求麦克风，只在本地听唱…';
            await active.enableMicrophone();
            if (!mic.checked)
                await active.disableMicrophone();
        }
        else {
            await active.disableMicrophone();
            $('mic-status').textContent = '麦克风已关闭，等我／继续仍可用。';
        }
    }
    catch {
        $('mic-status').textContent = '麦克风不可用，仍可用等我／继续完整伴奏。';
        mic.checked = false;
        await active.disableMicrophone();
    }
    finally {
        micBusy = false;
    }
}
mic.onchange = () => { if (runtime)
    void microphone();
else
    $('mic-status').textContent = mic.checked ? '递琴时请求麦克风；声音只在本地处理。' : '只伴奏，不使用麦克风。'; };
$('save-song').onclick = async () => {
    try {
        const sections = $('sections-edit').value.trim().split('\n').map(line => { const m = /^(\d+)\s+(.+)$/.exec(line.trim()); if (!m)
            throw new Error('段落每行填写：起始小节 空格 名称'); return { start: Number(m[1]), name: m[2] }; });
        const instrumental = $('instrumental-edit').value.split(/[,，\s]+/).filter(Boolean).map(Number);
        if (instrumental.some(n => !sections.some(s => s.start === n)))
            throw new Error('器乐段请填写对应段落的起始小节');
        const phrases = $('phrases-edit').value.split(/[,，\s]+/).filter(Boolean).map(Number);
        const edited = editScore(score, Number($('bpm').value), Number($('transpose').value), sections.map(s => ({ ...s, mode: (instrumental.includes(s.start) ? 'instrumental' : 'vocal') })), phrases);
        edited.bars.forEach(b => delete b.lyricCue);
        const seen = new Set();
        for (const line of $('lyrics-edit').value.split('\n').filter(x => x.trim())) {
            const m = /^(\d+)\s+(.+)$/.exec(line.trim());
            const n = Number(m?.[1]);
            if (!m || !edited.bars[n - 1] || seen.has(n))
                throw new Error('歌词每行填“小节号 歌词”，小节号不能重复或超出曲谱');
            edited.bars[n - 1].lyricCue = m[2];
            seen.add(n);
        }
        if ([...builtins(), ...serverScores].some(x => x.id === edited.id)) {
            edited.id = 'local-' + crypto.randomUUID();
            edited.title = (edited.title ?? '歌曲') + ' · 我的版本';
        }
        score = await saveScore(edited);
        await reloadLibrary();
        say('已保存。下次递琴按这个版本演奏。');
    }
    catch (e) {
        say(e instanceof Error ? e.message : '保存失败');
    }
};
$('delete-song').onclick = async () => { if (!confirm('从这台设备删除这首私人曲谱？'))
    return; try {
    await deleteScore(score.id);
    score = demoScore();
    await reloadLibrary();
    say('已从本地曲谱库删除。');
}
catch {
    say('删除失败，请重试');
} };
addEventListener('pagehide', () => { bridge?.close().catch(() => { }); wake?.release(); releaseLock?.(); });
Object.defineProperty(window, 'guitarDiagnostics', { get: () => ({ context: runtime?.context.state ?? 'not-created', connected, ...runtime?.state }) });
if (new URLSearchParams(location.search).get('debug') === '1')
    $('debug').hidden = false;
reloadLibrary().catch(() => options());
options();
say(notice);
hand.disabled = false;
mode.onchange = () => { $('improv-settings').hidden = mode.value !== 'improv'; $('library-editor').hidden = mode.value === 'improv'; songView(); };
$('refresh-authored').onclick = async () => { try {
    const response = await fetch('./api/scores');
    if (!response.ok)
        throw Error();
    const data = await response.json();
    serverScores = await Promise.all(data.scores.map(async (x) => { const r = await fetch('./api/scores/' + encodeURIComponent(x.id)); if (!r.ok)
        throw Error(); return r.json(); }));
    await reloadLibrary();
    say('Agent的原创谱已更新，选择后再递琴。');
}
catch {
    say('原创谱暂时读取失败，本地曲谱仍可用。');
} };
const urls = [];
async function recordingsView() {
    const takes = (await listTakes()).slice(0, 5);
    urls.splice(0).forEach(u => URL.revokeObjectURL(u));
    $('recordings').replaceChildren();
    for (const take of takes) {
        const row = document.createElement('div'), title = document.createElement('p');
        title.textContent = new Date(take.created).toLocaleString() + ' · ' + take.songId + (take.truncated ? '（录音达到20分钟上限）' : '');
        row.append(title);
        for (const [label, blob] of [['吉他 WAV', take.guitar], ['人声 WAV', take.vocal], ['演奏日志', take.log]]) {
            if (!blob)
                continue;
            const a = document.createElement('a'), url = URL.createObjectURL(blob);
            urls.push(url);
            a.href = url;
            a.download = label === '演奏日志' ? 'engine-log.json' : label === '吉他 WAV' ? 'guitar.wav' : 'vocal.wav';
            a.textContent = label;
            row.append(a);
        }
        if (take.uploaded) {
            const a = document.createElement('a');
            a.href = './api/recordings/' + take.id + '/mix.mp3';
            a.download = 'mix.mp3';
            a.textContent = take.uploadVocal ? '混音 MP3' : '吉他 MP3';
            row.append(a);
        }
        else {
            const button = document.createElement('button');
            button.textContent = '重试上传';
            button.onclick = () => { void completeTake(take); };
            row.append(button);
        }
        $('recordings').append(row);
    }
}
async function completeTake(take) {
    $('record-status').textContent = '录音已保存在本机，正在上传…';
    await recordingsView();
    try {
        await uploadTake(take);
        $('record-status').textContent = '录音已保存到 VPS，Agent可以听这一遍了。';
        await recordingsView();
    }
    catch {
        $('record-status').textContent = '上传暂未完成，录音保留在本机；联网后可重试。';
    }
}
async function retryTakes() { for (const take of await listTakes())
    if (!take.uploaded)
        await completeTake(take); }
addEventListener('online', () => { void retryTakes(); });
void recordingsView().catch(() => { });
void retryTakes().catch(() => { });
