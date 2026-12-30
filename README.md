# 茉林琴房 · Molin Music Room

> 点麦克风就是听我唱，点木吉他就是递出去吉他。

一间跑在你自己电脑上的琴房：手绘的房间、会跟着音乐动的乐手林末、四件真实采样的乐器和一套鼓。
选一首曲子让乐手伴奏，或者打开「一起弹」接过钢琴、鼓轨；点麦克风，他在本地听你唱，你停了他会等。
曲子、歌词、录音都只落在你这台机器上。

基于开源项目 [Stringhand](https://github.com/anhe2021212-spec/Stringhand)（PolyForm Noncommercial 1.0.0）扩展，原许可保留。详见 [LICENSE-STATUS.md](LICENSE-STATUS.md) 与 [NOTICE.md](NOTICE.md)。

## 能做什么

- **递琴合奏**：木吉他、电吉他、钢琴、电贝斯，卡宏八格 / 流行十一格鼓；全部真实采样（CC0 / CC-BY）。
- **一起弹**：键盘跟弹、按弦跟弹、接手鼓轨；「等我弹」模式下乐手会停在落拍处等你。
- **听我唱**：开麦后只在本地分析，不识别歌词、不上传；停唱久一点他会等你，再开口伴奏接上。
- **自由编曲**：填和弦谱就能弹；`practiceNotes` / `melody` 指定单音旋律；每件乐器进出哪几小节。
- **本机 Agent 编曲口**：页面自己连一条到后端的通道，Agent 用 `tools/room_agent_client.py` 就能直接把编配喂进去开弹，或接手你在页面点「发送给 Agent」挂上的任务——不用复制粘贴。
- **录音与混音**：合奏自动录乐器，人声要你点头；外放录的人声先整形再混，起伏压平、串音压低。
- **调音台**：五路乐器音量，存本机。
- **乐手**：换形象、改名字和称呼、四档语气，或让 Agent 写十个场景的台词；琴房名字、署名都能改。
- **访问密钥**：没有密钥只有登录框；密钥不在网页里，谁跑服务谁填自己的。
- **编曲自动保存**：开弹就存，曲谱下拉里「我的谱子」随时找回。

## 跑起来

需要 Python 3.10+ 和 ffmpeg（带 libmp3lame）。采样已随仓库附带，不用另外下载。

```sh
pip install -r requirements.txt
python -c "import secrets; print(secrets.token_urlsafe(32))"   # 跑两次,得到两把不同的密钥
cp .env.example .env                                            # 把两把密钥填进去
python backend/server.py
```

浏览器打开 `http://localhost:3072/guitar/`，输入 `GUITAR_BROWSER_KEY`。
**地址必须是 `localhost`**，`127.0.0.1` 会被挡在外面。Windows 上可以双击 `启动琴房.cmd`。

详细的上手、功能、换乐手、写台词、隐私边界、常见问题，见 [docs/TUTORIAL.md](docs/TUTORIAL.md)。

## 给 Agent 用

编曲口的用法、编配 JSON 字段、和弦和旋律怎么写，见 [docs/AGENT-GUIDE.md](docs/AGENT-GUIDE.md)。原版 Stringhand 的九个 MCP 工具（边弹边排下一两句）仍在 `solo.html` + `backend/bridge.py`，见 [docs/FEATURES.md](docs/FEATURES.md) 与 [mcp.example.json](mcp.example.json)。

## 隐私

- 全部在本地。访问密钥不是账号，只是「这台机器谁能进」。
- 录音默认不上传；勾了上传，传的也是你自己这台机器。
- 唯一会往外发的地方：设置里的「连接 Agent · 编曲」和「发送给 Agent」——只有你自己填了接口地址才会发，而且只发曲名、角色描述与台词要求，不传音频和练习记录。

## 开发

```sh
npm ci && npm run build          # 改前端源码(src/*.ts → public/engine/*.js)时才需要
node --test tests/*.test.mjs     # 67 项
python -m unittest tests.test_music_files tests.test_audit tests.test_bridge
```

主页 `public/index.html` 是单文件应用（图像、曲谱、脚本都内嵌）。服务端按字节算它的内联脚本 hash 放进 CSP，**改了它必须重启服务**。

## 许可

- **上游 Stringhand 的代码与文档**：PolyForm Noncommercial 1.0.0，© anhe2021212-spec，**非商业**。上游那部分不是 OSI 意义上的「开源」，商用要另外授权。
- **茉林琴房自己写的部分**：MIT（[LICENSE-MIT.md](LICENSE-MIT.md)）——单文件琴房主页 `public/index.html`、`backend/room_agent.py`、`backend/vocal_level.py`、`public/rec-tap.js`、`tools/room_agent_client.py`、文档与启动脚本，以及我们对上游文件的改动。范围表见 [LICENSE-STATUS.md](LICENSE-STATUS.md)。
- 采样：CC0 为主，沙锤（Dim Cabasa）为 CC-BY-4.0，署名见 [NOTICE.md](NOTICE.md)。
- 乐手林末的立绘：© 木耳乌鱼，经授权随本项目分发，不得单独拆出使用。
