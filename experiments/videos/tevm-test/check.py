"""Check the bundle: python3 check.py [--videos DIR] [--source CHECKOUT] [--sheet DIR]

Always: scene timing, caption coverage and reading speed, VTT files, clipping, overlap, recorded facts.
--videos: probe the rendered MP4s and compare decoded frames with freshly drawn ones.
--source: confirm the on-screen excerpts and repository facts against a checkout of the pinned commit.
--sheet:  write a contact sheet per video for review by eye.
"""

import argparse
import itertools
import json
import pathlib
import re
import subprocess

from PIL import Image, ImageChops, ImageStat

import kit
from excerpts import EXCERPTS
from render import HERE, VIDEOS, locate

EVIDENCE = HERE / "evidence"
failures = []


def expect(ok, message):
    if not ok:
        failures.append(message)


def settled(scenes):
    """(video time, scene, scene time) just before each cue ends, when its motion has finished."""
    for i, (_, end, _) in enumerate(kit.cues(scenes)):
        t = end - 1 / kit.FPS
        yield i, t, *locate(scenes, t)


def check_captions(name, scenes):
    cues = kit.cues(scenes)
    total = sum(s.duration for s in scenes)
    expect(45 <= total <= 90, f"{name}: {total:.1f}s is outside 45-90s")
    expect(cues[0][0] == 0 and abs(cues[-1][1] - total) < 1e-6, f"{name}: captions do not span the video")
    expect(all(abs(a[1] - b[0]) < 1e-6 for a, b in itertools.pairwise(cues)), f"{name}: gap or overlap between captions")
    for a, b, s in cues:
        expect(len(s) / (b - a) <= 17.01, f"{name}: caption is too fast: {s}")
        expect(all(kit.text_width(x, "sans", 25) <= kit.W - 2 * kit.MARGIN for x in kit.wrap_caption(s)), f"{name}: wide caption: {s}")
    vtt = HERE / "captions" / f"{name}.vtt"
    expect(vtt.exists() and vtt.read_text("utf-8") == kit.webvtt(scenes), f"{name}: captions/{name}.vtt is stale")
    return f"{total:.2f}s, {len(cues)} cues"


def check_layout(name, label, scenes):
    for _, t, scene, local in settled(scenes):
        boxes = kit.render_frame(label, scene, local).boxes
        for x0, y0, x1, y1, s in boxes:
            where = f"{name} {t:.1f}s: {s!r}"
            expect(x0 >= kit.MARGIN - 2 and x1 <= kit.W - kit.MARGIN + 2 and y0 >= 24 and y1 <= kit.H - 12, f"clipped: {where}")
            expect(y1 <= 608 or y0 >= kit.CAPTION_TOP, f"touches the caption band: {where}")
        for a, b in itertools.combinations(boxes, 2):
            if min(a[2], b[2]) - max(a[0], b[0]) > 1 and min(a[3], b[3]) - max(a[1], b[1]) > 1:
                failures.append(f"overlap: {name} {t:.1f}s: {a[4]!r} / {b[4]!r}")


def check_facts():
    """Numbers written into captions must agree with the evidence files."""
    npm, trace = (json.loads((EVIDENCE / f).read_text()) for f in ("npm_snapshot.json", "trace.json"))
    ours, field = npm["packages"].values(), npm["field"].values()
    said = " ".join(s for _, scenes in VIDEOS.values() for scene in scenes for s in scene.captions)
    m, n, u = ours
    expect(f"counted {u['weekly_downloads']} downloads of test-utils, {n['weekly_downloads']} of test-node and {m['weekly_downloads']} of test-matchers" in said, "facts: downloads")
    expect([p["dependents"] for p in (u, n, m)] == [1, 0, 0], "facts: dependents")
    expect(not any(p["has_stable_1_0_0"] for p in ours), "facts: 1.0.0 is now on npm")
    expect(all(p["last_published"][:10] == "2026-05-22" and p["last_version_repository"].endswith("tevm-monorepo.git") for p in ours), "facts: last release")
    weekly = [f["weekly_downloads"] for f in field]
    expect((round(min(weekly), -3), round(max(weekly), -3)) == (18000, 177000), "facts: alternatives")
    a, c, z = (len(trace["classes"][k]) for k in ("always", "conditional", "never"))
    expect(f"Of {a + c + z} methods, {a} are always saved, {c} only when the request is pinned, and {z} never." in said, "facts: gate counts")
    expect([r["upstream"] for r in trace["firstRun"]] == [1, 1, 1, 10, 10], "facts: first run")
    expect([r["upstream"] for r in trace["secondRun"]] == [0, 0, 0, 10, 10], "facts: second run")


def check_source(root):
    for name, e in EXCERPTS.items():
        lines = (root / e.path).read_text().split("\n")
        expect(lines[e.line - 1 : e.line - 1 + len(e.raw)] == e.raw, f"excerpt {name} is not verbatim at {e.path}:{e.line}")
    for p in ("test-matchers", "test-node", "test-utils"):
        expect(json.loads((root / "packages" / p / "package.json").read_text())["version"] == "1.0.0", f"{p} is not 1.0.0 in source")
    guide = (root / "docs/src/pages/guides/snapshot-testing.mdx").read_text().split("\n")
    expect(guide[105].startswith("- **`eth_call`"), "the eth_call note moved in snapshot-testing.mdx")


def ffmpeg_frame(path, t):
    command = ["ffmpeg", "-loglevel", "error", "-threads", "1", "-ss", f"{t:.4f}", "-i", str(path), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    return Image.frombytes("RGB", (kit.W, kit.H), subprocess.run(command, capture_output=True, check=True).stdout)


def check_video(name, label, scenes, folder):
    path = folder / f"{name}.mp4"
    probe = subprocess.run(["ffprobe", "-v", "error", "-count_packets", "-show_streams", "-show_format", "-of", "json", str(path)], capture_output=True, text=True, check=True)
    info = json.loads(probe.stdout)
    video, subs = ([s for s in info["streams"] if s["codec_type"] == k] for k in ("video", "subtitle"))
    total = sum(s.duration for s in scenes)
    expect(len(info["streams"]) == 2 and len(video) == len(subs) == 1, f"{name}.mp4: expected one video and one subtitle stream and no audio")
    v = video[0]
    expect((v["width"], v["height"], v["r_frame_rate"], v["pix_fmt"]) == (kit.W, kit.H, f"{kit.FPS}/1", "yuv420p"), f"{name}.mp4: wrong format")
    expect(int(v["nb_read_packets"]) == round(total * kit.FPS) and abs(float(info["format"]["duration"]) - total) < 0.05, f"{name}.mp4: wrong length")
    out = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-map", "0:s", "-f", "webvtt", "-"], capture_output=True, text=True, check=True).stdout
    flat = lambda s: re.sub(r"\s+", " ", " ".join(x for x in s.split("\n") if x and "-->" not in x and not x.isdigit() and x != "WEBVTT"))
    expect(flat(out) == flat(kit.webvtt(scenes)), f"{name}.mp4: embedded captions differ from the VTT file")
    subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-threads", "1", "-i", str(path), "-map", "0:v", "-f", "null", "-"], check=True)
    worst = 0.0
    for _, t, scene, local in settled(scenes):
        drawn = kit.render_frame(label, scene, local).finish()
        worst = max(worst, max(ImageStat.Stat(ImageChops.difference(drawn, ffmpeg_frame(path, t))).mean))
    expect(worst < 2.5, f"{name}.mp4: a decoded frame differs from its drawing (mean {worst:.2f}/255)")
    return f"{info['format']['duration']}s, {v['nb_read_packets']} frames, no audio, worst frame difference {worst:.2f}/255"


def sheet(name, label, scenes, folder):
    frames = [kit.render_frame(label, s, local).finish().resize((640, 360)) for _, _, s, local in settled(scenes)]
    rows = -(-len(frames) // 3)
    out = Image.new("RGB", (640 * 3, 360 * rows))
    for i, f in enumerate(frames):
        out.paste(f, (i % 3 * 640, i // 3 * 360))
    out.save(folder / f"{name}-sheet.png")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--videos", type=pathlib.Path)
    parser.add_argument("--source", type=pathlib.Path)
    parser.add_argument("--sheet", type=pathlib.Path)
    args = parser.parse_args()
    check_facts()
    print("facts checked against evidence/")
    if args.source:
        check_source(args.source)
        print(f"excerpts checked against {args.source}")
    for name, (label, scenes) in VIDEOS.items():
        print(name, check_captions(name, scenes))
        check_layout(name, label, scenes)
        if args.videos:
            print(name, check_video(name, label, scenes, args.videos))
        if args.sheet:
            sheet(name, label, scenes, args.sheet)
    print("\n".join(["FAILED", *failures]) if failures else "all checks passed")
    raise SystemExit(bool(failures))
