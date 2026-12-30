# Sample provenance

Original application code uses PolyForm Noncommercial 1.0.0; the third-party samples below retain CC0. See ../LICENSE-STATUS.md.

- Martin HD28: Jeff Learman, Discord SFZ GM Bank. The instrument-specific CC0 declaration is preserved in `Martin-original.sfz`. The pinned source commit and each original WAV hash are in `provenance.json`. No license claim is made for unrelated instruments in that repository.
- Shinyguitar acoustic: D. Smolken / Karoryfer. Original CC0 text is retained in `Shinyguitar-CC0.txt`. `Shinyguitar-provenance.json` records the source commit, transformations, and original/output hashes. The included subset retains actual velocity layers, alternate takes, releases and muted recordings.

Files are already included. Optional rebuild scripts are `ops/fetch_samples.py` and `ops/prepare_expressive_samples.py`; the latter additionally needs NumPy. Both use pinned source commits and write only this project's sample/license directories. Original artist credits are intentionally retained.
