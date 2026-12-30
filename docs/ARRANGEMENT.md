# 乐句编配（0.2）

实时谱与离线渲染共用编译器；编配器是启发式创作工具，工程测试通过不代表成品已达到人类编配的自然度。旋律与伴奏的融合仍有改进空间。

`arrangement` 可放 score、section、bar，或 MCP `start` / `intent`。小节覆盖段落，段落覆盖全曲；事件的 bar 相对其作用范围，从 0 开始，beat/dur 以四分音符计。即兴仍固定 4/4、未来 N+1/N+2；没有新意图重复完整上一句。`start(seed=42)` 固定微变化；离线用 render 的 seed。

| 字段 | 值与含义 |
|---|---|
| bass_motion | pedal（默认）、alternate、approach、walk |
| upper_motion | arpeggio、chord_melody、counterline、sparse、drone、open_resonance |
| density | 0–1，决定候选数量，不保证最终音符数 |
| variation | same、A_prime、contrast |
| ornament | none、light、expressive |
| melody | 固定旋律事件 `{bar,beat,dur,pitch,vel?,phrase_accent?,ring?}` |
| melody_targets | 目标音，允许在目标之间自动补旋律；与 melody 二选一 |
| breath / fill | `{bar,beat,dur}` 数组：留白与填花窗口 |
| humanize | 开启小幅时间与力度变化，默认 false |

写死的声部保留；编配补其它声部。pitch 为实际音高（如 E4 或 MIDI 64），弦品自动联合分配；也可在 notes 显式指定 string/fret。找不到五品跨度内的分配会报错，不偷偷改旋律。空弦不占左手跨度。高把位伴奏应考虑空弦低音与转位；显式弦品仍由作者负责可弹性。

pedal 只在换和弦、乐句开头、或上一击估计衰减到起音以下 18 dB 后允许重拨。估计来自随包 Shinyguitar 的采样包络，不是实时麦克风测量；选择 Martin 时也使用此估计。节奏时值与声学延音分离，同弦再拨或需要换指型时停止旧音。

旋律忙碌不会清空整拍：逐颗候选检查同弦、同时起音且高于旋律、左手跨度超过五品、与持续旋律相差小二度。日志 `type=arrangement` 的 omit/damp 记录原因：`same_string`、`above_melody_onset`、`hand_span`、`minor_second`；重复同度和留白分别记 `duplicate_unison`、`breath`。

空弦 resonance 必须兼容当前和声：和弦音；含大三度的和弦允许 9、6、大七，含小三度的和弦允许 9、11。持续过程中若与旋律差一个半音或后续和声不兼容，会提前阻尼；含 capo 的空弦按实际音高判断。drone 不强制铺满八/十六分网格。

bass、inner、melody 分别计算拍号重音。旋律 `phrase_accent`（0.5–1.5）覆盖拍号重音；明确 vel 优先，仍接受段落 dyn/energy 缩放。

完整、无私人素材的合成用例见 [arrangement-study.json](../examples/arrangement-study.json)。不要把编配器当作完整人体工学检查器；复杂转位和音区仍应试听并修订。
