# Stringhand 指弹谱格式

未来队列为 N+1 / N+2；没有新意图就重复上一句及其旋律、织体。可写固定旋律，也可用 arrangement 自动补声部；见 [ARRANGEMENT.md](ARRANGEMENT.md)。真人听完觉得“不寡”才是作品验收；自动检查仅验证工程行为。

## 离线入口

仍九工具。`guitar.score(action="schema")` 读取完整严格 JSON Schema；`save(original=true,score=...)` 保存原创无歌词谱，`render(song_id,style,energy,seed)` 后 `status(render_id)` 取 `mp3_path`。无需前端；用客户端附件能力发送。索引从 0 开始，beat / dur 都以四分音符为单位，接受三连音小数，容差 0.001。日志不含歌词。

实时“按谱”与离线共用高级谱编译器，支持段落拍号、速度曲线与逐音。即兴支持下面列出的受限材料，不支持变拍号与变速曲线。

## 可以直接保存的短示例

```json
{
  "id":"my-original-fingerstyle","title":"原创片段","bpm":72,"key":"C",
  "timeSignature":[4,4],"tuning":"standard","capo":0,
  "sections":[{"id":"a","name":"A","startBar":0,"endBar":1,
    "style":"fingerpick","energy":0.32,"dyn":"mp","tone":0.5,
    "rit":{"from":0,"to":1,"target_bpm":60}}],
  "bars":[
    {"index":0,"sectionId":"a","phraseIndex":0,
     "chords":[{"chord":"Cmaj7","beatStart":0,"beatLength":4}],
     "notes":[
       {"beat":0,"string":5,"fret":3,"dur":1,"voice":"bass"},
       {"beat":0,"string":2,"fret":0,"dur":2,"voice":"melody","vel":0.7},
       {"beat":1,"string":4,"fret":2,"dur":1,"voice":"bass"},
       {"beat":1.5,"string":3,"fret":0,"dur":1.5,"voice":"inner"},
       {"beat":2,"string":6,"fret":3,"dur":1,"voice":"bass"},
       {"beat":3,"string":4,"fret":2,"dur":1,"voice":"bass"}]},
    {"index":1,"sectionId":"a","phraseIndex":0,"dyn":"pp",
     "chords":[{"chord":"Cmaj7","beatStart":0,"beatLength":4}],
     "notes":[{"beat":0,"string":1,"fret":12,"dur":4,"voice":"melody",
       "technique":"nh","ring":true}]}
  ]
}
```

## 逐音、力度、时值

- `notes` 存在时默认 replace，直接演奏这些音，`notes:[]` 是休止小节；chords 仍必填作和声骨架。`notes_mode:"overlay"` 将显式音符叠在自动织体上，同弦且时值重叠的自动音让给显式音，包含跨小节重叠。
- `string` 1 是高音 E，6 是低音 E；`fret` 0–19；每小节最多 64 个音，采样音域 MIDI 35–88。dur 必须大于 0、最多 32 拍；可以跨小节。普通音默认自然延音，dur 表示节奏与声部占用，不是硬 gate；同弦再拨或换指型会阻尼，掌闷与编配冲突有独立限长。真实采样自身也会衰减，并非无限 sustain。
- voice 为 bass / melody / inner，默认力度 .55 / .7 / .4；vel 可覆盖。bar / section 的 dyn 为 pp / p / mp / mf / f / ff，映射 31 / 47 / 63 / 79 / 95 / 111 除以 127。相对 mf 缩放，另乘 energy/.32，最终限制在 0–1；明确 vel=0 会静音。
- section 上 style / energy / bpm / tone 覆盖 render 全局；bar 可覆盖 style / energy / texture / dyn / bass / tone。`cresc:{from,to,target:"f"}` 和 `rit:{from,to,target_bpm:60}` 可放 section 或起始 bar，from/to 是全曲小节索引，必须在同一段内。按小节线性变化，到达目标后保持至段落结束。
- chord 或 note 可写 `fermata:true`：此位置延长其 dur/beatLength 一倍；重叠同位置取最长延长，不叠加。延长会推迟后续拍位及下一小节。渐慢按小节变化，非每个采样点连续变速。
- 原创谱不追加收尾主和弦：最后一个 Cmaj7 保留 Cmaj7，显式 notes 同样不会被补扫弦覆盖。

## 拍号、指型、织体

- score / section timeSignature 支持 [4,4] / [3,4] / [6,8] / [2,4] / [12,8]；小节长度为分子×4/分母。section `feel:"swing", swing:0.6` 仅推迟正好位于半拍的八分反拍；范围 .5–.67，三连音位置不改。6/8 每三个八分音符重音一次。
- chord 可指定 `frets:[-1,3,2,0,1,0]`，从低音弦到高音弦，-1 不弹。显式 frets 优先；常用开放指型优先，其余在多个把位窗口内按移动距离、空弦和低音距离评分。找不到合法自动指型会拒绝渲染，请写 frets 或 notes。
- 和弦支持原有性质及 6 / m6 / 9 / maj9 / sus2 / 7sus4 / dim7 / m7b5 / aug；Bb 与 A# 等音，但日志保留原拼写。X/Y 在低三弦寻找 Y 为最低音；复杂组合可能需要显式 frets。扩展和弦模板允许省略五音。
- tuning 使用名称：standard / drop_d / dadgad / open_d / open_g；capo 0–12。标准空弦 MIDI 从低到高为 40,45,50,55,59,64；其他调弦见 schema / composition.ts。frets 相对变调夹计数；自动和弦名指实际发声音高，显式 notes 用 tuning+capo+fret。
- texture 可放 section 或 bar：travis / monotonic / arp_pima / arp_pimi / arp_pimami / block / sparse / waltz / barcarolle。各织体均覆盖最高可用弦；bass=root / root5 / approach / walk；approach 为末拍接近音，walk 为逐步低音。离线最高弦修复也同步到旧 fingerpick。

## 技法和音色

- `pm:true` 是有音高的掌闷：短 gate、短 release、低通；与旧噪声 mute 不同。
- `technique:"h"` / `"p"`：较软采样层、稍后取样与软起音，h/p 分别降低力度。
- `technique:"sl", from_fret:3`：约50–100ms平滑滑至当前 fret；同弦活动 voice 须匹配起始音才续接，也可用 pitch/from_pitch。
- `technique:"nh"`：fret 12 / 7 / 5 对应空弦+12 / +19 / +24，使用衰减谐波合成音色，不冒充真实泛音录音。
- `tone:0–1` 可按段落、小节、音符设置，暖至亮的滤波变化。
- 离线默认用已许可 CC0 的 Shiny acoustic 四力度层、双录音 RR（既有 expressive manifest / licenses），dry guitar.wav 为48kHz单声道；mix.mp3 为48kHz立体声，居中干声与并联房间混响，详见 [SOUND.md](SOUND.md)。没有另行搜集来源不明采样。真人对比 Martin / expressive 的听感仍需试听。
- 本版不做 P3：拍琴身、揉弦、四分音推弦、泛音点弦。

## 即兴

用户选即兴并递琴；Agent可 `start(song_id="improv",bpm=72,bars_per_phrase=4,time_signature=[4,4])`。参数只在 idle 生效；已开弹不能改时钟。即兴仍4/4。

建议先构思开场，再在 `start` 一次提交 `progression`。它直接成为第0句，先校验再启动，不必开弹后抢交；条数必须等于每句小节数，后续没新意图便重复它。例如：

```json
{"song_id":"improv","bpm":60,"bars_per_phrase":2,"style":"fingerpick","energy":0.32,
 "progression":[{"chords":[{"chord":"Dm7","beatLength":4}]},
                {"chords":[{"chord":"G7","beatLength":4}]}]}
```

intent 仍绑定 session_id、target_phrase，仅 N+1 / N+2。progression 每一项是一个小节，chords 使用 chord/beatLength（合计4），可加 notes、notes_mode、texture、dyn、cresc、bass、tone；cresc 的索引是本句内从0开始。示例：

```json
{"apply_at":"next_phrase","session_id":"从state取","target_phrase":2,
 "progression":[
   {"chords":[{"chord":"Bbmaj7","beatLength":4}],"texture":"travis","dyn":"mp",
    "notes_mode":"overlay","notes":[{"beat":0,"string":1,"fret":1,"dur":2,"voice":"melody"}]}
 ]}
```

示例用于每句1小节；实际 progression 条数须等于 bars_per_phrase。没有新意图时重复完整上一句，不要求每句都控制。即兴不支持 rit/fermata/非4/4。

`wait(cursor,timeoutMs=12000,until_phrase=N,session_id=...)` 可等到目标句，返回 phrase_reached=true 和权威 state。正常 meaningful event 可以提前返回；照常推进 cursor，再对照 state。此方式不增加逐句 journal 事件，换 session 会拒绝旧等待。

## 验证与边界

演奏审计与音频上传独立：约每5秒保存本地 IndexedDB 并同步 `./data/music/recordings/journals/<session_id>.json`，结束再保存。包含实际和弦、乐句位置、意图接收/应用/拒绝与结束原因，不含歌词或原始音频。断网时保留本地副本，下次加载页面或网络恢复补传；突然关闭页面仍可能丢失最后一次检查点之后的少量日志。正常录音目录中的 `engine-log.json` 也优先于 WAV 上传。故意阻断 WAV 上传的线上测试已验证日志仍能记录完整结束。

工程测试覆盖：逐音精确日志、同谱 f/pp 至少6dB、渐慢时长、保留末和弦、九织体、降号与扩展和弦、overlay、调弦、即兴材料重复、N+3拒绝、until_phrase不丢journal、真实48kHz立体声渲染。Chromium已验证 start 参数、until_phrase、逐音即兴重复、自然停止、离线混拍谱渲染不抢现场session。

