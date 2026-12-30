# 完整功能与代码对照

| 功能 | 保留的实现 |
|---|---|
| 前端全部页面、手机布局、递琴、当前歌/段落/和弦/本地歌词、等我/继续/结束、弱播放反馈 | public/index.html、style.css、src/app.ts；独立登录替换宿主登录，布局保留 |
| 本地采样 preload、映射、多力度、round robin、release、noise、两套音色 | src/samples.ts、synth.ts、public/samples、licenses |
| 五种弹法、上下扫、accent、humanization、规则指法 | src/brain.ts、composition.ts |
| AudioWorklet 时钟、唯一 Session、乐句队列、自然收尾、单实例锁 | src/worklet.ts、session.ts、runtime.ts、bridge.ts |
| MCP 九工具、意图排未来两句、开场 progression、和声预览与替换 | backend/mcp_client.py、bridge.py |
| vamp、听唱、AEC、回声门、声学四数、事件压缩 | src/acoustics.ts、runtime.ts、session.ts |
| journal/cursor/wait、until_phrase、续接、幂等回执、租约 | backend/bridge.py、src/bridge.ts |
| 曲谱库、import/delete、BPM/transpose、section/phrase、私人歌词 | src/library.ts、score.ts、lyrics.ts、app.ts |
| 实时 WAV、可选人声、混音 MP3、下载、本地存储、重试 | src/capture.ts、recording.ts、backend/music_files.py |
| 独立日志、意图 applied/rejected、实际和弦与结束原因 | src/audit.ts、session.ts、backend/music_files.py |
| 原创谱保存/取回/修订、严格格式、离线渲染 | backend/composition_schema.py、offline_render.py、render_score.mjs |
| 逐音、overlay、调弦、指型、曲线、拍号、织体、技法 | src/composition.ts、synth.ts；完整参数见 SCORE.md |
| 编配、持续低音、空弦共鸣、冲突日志与声部重音 | src/arranger.ts、accompaniment.ts、sample_decay.ts |
| 离线并联房间混响 | backend/room_mix.py，保留干声 |
| 递琴消息通知 | 可选认证 HTTP webhook，保留 at-most-once；替代私人消息服务地址 |
| 主页入口 | 标准 /guitar/ 链接，可加入任意宿主菜单；无需分发私人宿主页面 |
| 部署 | 独立 Python 服务、Docker/Compose、nginx 与 systemd 示例、MCP 配置示例 |

没有删掉生产功能。未携带的是私人内容、账号配置、真实日志/录音、旧服务器探针与历史部署备份；替代的独立入口保留同等用户能力。
