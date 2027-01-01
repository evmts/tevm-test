# tevm-test videos

Three silent, captioned videos about [evmts/tevm-test](https://github.com/evmts/tevm-test) at `d66ff5d`,
1280x720 at 24 fps:

- **state** (88 s): what the project is, where its releases stand, and how widely it is installed
- **product** (78 s): write an event assertion, watch it pass, then make it fail
- **engineering** (89 s): one `eth_getBlockByNumber` request through the snapshot transport

Captions are burned in, embedded as a `mov_text` track (off by default), and saved in `captions/*.vtt`.
Sources and unavailable figures are in [SOURCES.md](SOURCES.md).

## Render

Needs Python 3.10+, `ffmpeg` with libx264, and the Liberation Sans and JetBrains Mono fonts at the paths in
`kit.py`. Made with Python 3.13, Pillow 13.0.0 and ffmpeg 6.1.1.

```sh
pip install -r requirements.txt
python3 render.py all --out /tmp/tevm-test-videos
python3 render.py product --still 30 --out /tmp/tevm-test-videos   # one frame, for a quick look
```

Rendering uses one ffmpeg thread. MP4s are not part of the bundle.

## Check

```sh
python3 check.py                                                   # timing, captions, clipping, overlap, facts
python3 check.py --videos /tmp/tevm-test-videos --source CHECKOUT  # also the MP4s and the code excerpts
python3 check.py --sheet /tmp/tevm-test-videos                     # contact sheets for review by eye
```

`CHECKOUT` is a copy of tevm-test at the pinned commit.

## Refresh the evidence

```sh
python3 capture_evidence.py --npm              # anonymous reads from registry.npmjs.org
python3 capture_evidence.py --demo CHECKOUT    # copies demo/ into a scratch checkout and runs it
```

The demo needs Node 26.15.1, pnpm 12.30.1 and an installed workspace:
`pnpm install --frozen-lockfile --ignore-scripts --filter './packages/*'`. It uses an in-memory chain and a
mock upstream, so it makes no RPC calls. New evidence can make a caption wrong. `check.py` compares the main
figures, but reread the captions too.
