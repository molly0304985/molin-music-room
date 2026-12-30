# License scope

This repository contains two kinds of code.

## 1. Upstream Stringhand — PolyForm Noncommercial 1.0.0

Original Stringhand application code, frontend, project documentation and original demo compositions are offered under the unmodified **PolyForm Noncommercial License 1.0.0** in [LICENSE.md](LICENSE.md), © anhe2021212-spec.

Use, modification and redistribution are allowed for the purposes permitted by that license. Commercial uses outside those permissions require separate authorization from the relevant rights holder. The license expressly permits certain noncommercial organizations, as defined in its text, regardless of funding source. The full license governs; this summary does not modify it.

This is a source-available, noncommercial distribution, not an OSI open-source license. Redistribution must preserve the license or its URL and any required notices as specified in the license.

## 2. 茉林琴房 additions — MIT ([LICENSE-MIT.md](LICENSE-MIT.md))

The parts written for 茉林琴房 (Molin Music Room) are additionally offered under the MIT license, © 2026 茉林琴房:

| Wholly new files (MIT) | |
|---|---|
| `public/index.html` | the single-file music room (R13 → R20) |
| `public/rec-tap.js` | recording tap worklet |
| `backend/room_agent.py` | local Agent arrangement channel |
| `backend/vocal_level.py` | vocal levelling before the mix |
| `tools/room_agent_client.py` | Agent-side client |
| `README.md`, `NOTICE.md`, `docs/TUTORIAL.md`, `docs/AGENT-GUIDE.md`, `启动琴房.cmd` | documentation and launcher |

Our modifications to upstream files (`backend/server.py`, `backend/bridge.py`, `backend/music_files.py`, `src/samples.ts`, `public/engine/samples.js`, `public/albums.*`, `tools/prep_samples.py`, `tools/sfz2manifest.py`, `tools/sfz_flatten.py`, `tests/*`) are also offered under MIT by us; those files as a whole remain under PolyForm Noncommercial because they contain upstream code.

## Third-party exceptions

- The bundled sample recordings and their derivatives retain their separate terms (CC0, and CC-BY-4.0 for the Dim Cabasa shaker). Their provenance and credits are in [NOTICE.md](NOTICE.md) and in the `credit` fields of the sample manifests. The project does not impose a noncommercial restriction on those samples themselves.
- The performer artwork embedded in `public/index.html` is © 木耳乌鱼 and is included with permission; it may not be extracted or redistributed separately.
- Dependencies retain their own licenses. See `package-lock.json`, `requirements.txt`, and the respective dependency distributions.
- These terms do not claim ownership of private songs, lyrics, user recordings, or other user-provided content. Such content is not included in this distribution.

Official license source: https://polyformproject.org/licenses/noncommercial/1.0.0
