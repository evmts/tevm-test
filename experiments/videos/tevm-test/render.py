"""Render the videos: python3 render.py [state|product|engineering|all] [--out DIR] [--still SECONDS]

Writes <name>.mp4 (H.264, no audio, captions burned in plus a mov_text track) and refreshes
captions/<name>.vtt. --still writes one PNG instead, --captions-only writes only the VTT files.
"""

import argparse
import pathlib
import subprocess
import tempfile

import kit
import scenes_engineering
import scenes_product
import scenes_state

HERE = pathlib.Path(__file__).resolve().parent
VIDEOS = {
    "state": ("State", scenes_state.SCENES),
    "product": ("Product", scenes_product.SCENES),
    "engineering": ("Engineering", scenes_engineering.SCENES),
}


def locate(scenes, t):
    for scene in scenes:
        if t < scene.duration - 1e-6:
            return scene, t
        t -= scene.duration
    return scenes[-1], scenes[-1].duration - 1 / kit.FPS


def write_captions(name):
    path = HERE / "captions" / f"{name}.vtt"
    path.parent.mkdir(exist_ok=True)
    path.write_text(kit.webvtt(VIDEOS[name][1]), encoding="utf-8")
    return path


def render(name, out):
    label, scenes = VIDEOS[name]
    target = out / f"{name}.mp4"
    command = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{kit.W}x{kit.H}", "-r", str(kit.FPS), "-i", "-",
        "-i", str(write_captions(name)),
        "-map", "0:v", "-map", "1:s", "-an", "-c:s", "mov_text", "-metadata:s:s:0", "language=eng", "-disposition:s:0", "0",
        "-vf", "scale=out_color_matrix=bt709:out_range=tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-threads", "1",
        "-fflags", "+bitexact", "-flags:v", "+bitexact", "-movflags", "+faststart", str(target),
    ]  # fmt: skip
    drawn = total = 0
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        for scene in scenes:
            last_key = data = None
            for i in range(round(scene.duration * kit.FPS)):
                t = i / kit.FPS
                if data is None or scene.frame_key(t) != last_key:
                    data = kit.render_frame(label, scene, t).finish().tobytes()
                    last_key = scene.frame_key(t)
                    drawn += 1
                encoder.stdin.write(data)
                total += 1
        encoder.stdin.close()
    if encoder.returncode:
        raise SystemExit(f"ffmpeg failed for {name}")
    print(f"{target}  {total / kit.FPS:.3f}s  {total} frames ({drawn} drawn)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("video", nargs="?", default="all", choices=[*VIDEOS, "all"])
    parser.add_argument("--out", type=pathlib.Path, default=pathlib.Path(tempfile.gettempdir()) / "tevm-test-videos")
    parser.add_argument("--still", type=float)
    parser.add_argument("--captions-only", action="store_true")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    for name in VIDEOS if args.video == "all" else [args.video]:
        if args.captions_only:
            print(write_captions(name))
        elif args.still is not None:
            scene, t = locate(VIDEOS[name][1], args.still)
            path = args.out / f"{name}-{args.still:06.2f}.png"
            kit.render_frame(VIDEOS[name][0], scene, t).finish().save(path)
            print(path)
        else:
            render(name, args.out)
