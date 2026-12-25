"""Drawing, timing and caption primitives shared by the three videos.

Coordinates are in 1280x720 space. Frames are drawn at twice that size and reduced, so shapes and
type are both antialiased. Text placement is recorded so check.py can test for clipping and overlap.
"""

import functools
import math
import re
import textwrap

from PIL import Image, ImageDraw, ImageFont

W, H, FPS, SCALE = 1280, 720, 24, 2
MARGIN = 64
CONTENT_BOTTOM = 566  # diagrams stay above the source line
CAPTION_TOP = 620

BG, PANEL, INK, MUTED, LINE = "#F3F5F7", "#FFFFFF", "#17212B", "#53616D", "#C6CFD6"
ACCENT, ACCENT_SOFT, WARN, WARN_SOFT = "#0B6A72", "#DCECEC", "#A9480B", "#F8E6D9"

_LIBERATION = "/usr/share/fonts/truetype/liberation/LiberationSans-{}.ttf"
_MONO = "/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-{}.ttf"
FONTS = {
    "sans": _LIBERATION.format("Regular"),
    "bold": _LIBERATION.format("Bold"),
    "mono": _MONO.format("Regular"),
    "monobold": _MONO.format("Bold"),
}


@functools.lru_cache(maxsize=None)
def font(name, size):
    # Basic layout keeps code literal: no ligatures for === or =>, with or without libraqm.
    return ImageFont.truetype(FONTS[name], round(size * SCALE), layout_engine=ImageFont.Layout.BASIC)


def text_width(s, name, size):
    return font(name, size).getlength(s) / SCALE


def mix(a, b, p):
    """Colour a at p=0, colour b at p=1."""
    x, y = (tuple(int(c[i : i + 2], 16) for i in (1, 3, 5)) for c in (a, b))
    return "#%02X%02X%02X" % tuple(round(m + (n - m) * p) for m, n in zip(x, y))


def cue_seconds(s):
    """Reading time: at most 17 characters per second, never under 3 seconds."""
    return math.ceil(max(3.0, len(s) / 17 + 0.4) * FPS) / FPS


class Scene:
    """draw(c) paints one scene. Each caption is one cue; the scene lasts as long as its cues."""

    def __init__(self, title, draw, captions, source):
        self.title, self.draw, self.captions, self.source = title, draw, captions, source
        self.starts, t = [], 0.0
        for s in captions:
            self.starts.append(t)
            t += cue_seconds(s)
        self.duration = t
        self.steps = {}  # reveal steps found while drawing, used to reuse identical frames

    def cue_index(self, t):
        return max(i for i, s in enumerate(self.starts) if s <= t + 1e-6)

    def frame_key(self, t):
        return self.cue_index(t), tuple(progress(t, *k) for k in self.steps)


def progress(t, start, dur):
    x = min(1.0, max(0.0, (t - start) / dur))
    return round(1 - (1 - x) ** 3, 3)


class Canvas:
    def __init__(self, scene, t):
        self.scene, self.t = scene, t
        self.image = Image.new("RGB", (W * SCALE, H * SCALE), BG)
        self.d = ImageDraw.Draw(self.image)
        self.boxes = []  # (x0, y0, x1, y1, text) of every visible string

    # -- timing ---------------------------------------------------------------------------------
    def at(self, cue, delay=0.0, dur=0.5):
        """Eased 0..1 progress, starting `delay` seconds into the given caption cue."""
        key = (round(self.scene.starts[cue] + delay, 3), dur)
        self.scene.steps[key] = True
        return progress(self.t, *key)

    # -- shapes ---------------------------------------------------------------------------------
    def rect(self, x, y, w, h, fill=None, outline=None, width=1.5, r=6):
        if w <= 0 or h <= 0:
            return
        s = SCALE
        self.d.rounded_rectangle(
            (x * s, y * s, (x + w) * s, (y + h) * s),
            radius=min(r, w / 2, h / 2) * s, fill=fill, outline=outline, width=round(width * s) if outline else 0,
        )

    def line(self, x0, y0, x1, y1, color=LINE, width=1.5):
        s = SCALE
        self.d.line((x0 * s, y0 * s, x1 * s, y1 * s), fill=color, width=round(width * s))

    def dot(self, x, y, r, color, outline=None):
        s = SCALE
        self.d.ellipse(((x - r) * s, (y - r) * s, (x + r) * s, (y + r) * s), fill=color, outline=outline, width=2 * s)

    def arrow(self, x0, y0, x1, y1, p=1.0, color=INK, width=2):
        """A straight arrow that grows from its tail as p goes from 0 to 1."""
        if p <= 0.02:
            return
        x1, y1 = x0 + (x1 - x0) * p, y0 + (y1 - y0) * p
        a, s = math.atan2(y1 - y0, x1 - x0), SCALE
        self.line(x0, y0, x1 - 8 * math.cos(a), y1 - 8 * math.sin(a), color, width)
        head = [(x1, y1)] + [(x1 - 12 * math.cos(a + k), y1 - 12 * math.sin(a + k)) for k in (0.42, -0.42)]
        self.d.polygon([(px * s, py * s) for px, py in head], fill=color)

    # -- type -----------------------------------------------------------------------------------
    def text(self, x, y, s, size=20, color=INK, name="sans", anchor="ls", p=1.0, bg=BG):
        """Baseline-anchored text that fades in from the colour behind it."""
        if p <= 0.02 or not s:
            return
        f, pos = font(name, size), (x * SCALE, y * SCALE)
        self.d.text(pos, s, font=f, fill=mix(bg, color, p), anchor=anchor)
        self.boxes.append((*(v / SCALE for v in self.d.textbbox(pos, s, font=f, anchor=anchor)), s))

    def code(self, x, y, lines, size=18, leading=1.5, p=1.0, bg=PANEL, marks=None, width=0):
        """Lines of TypeScript. `marks` maps a line index to the strength of its `width`-wide highlight."""
        step = size * leading
        for i, raw in enumerate(lines):
            base, behind = y + i * step, bg
            if marks and marks.get(i, 0) > 0.02:
                behind = mix(bg, ACCENT_SOFT, marks[i])
                self.rect(x - 10, base - size * 1.08, width, step, fill=behind, r=3)
            cx = x
            for token, color in tokens(raw):
                if token.strip():
                    self.text(cx, base, token.rstrip(), size, color, "mono", p=p, bg=behind)
                cx += text_width(token, "mono", size)

    # -- shared furniture -----------------------------------------------------------------------
    def furniture(self, video):
        head = self.at(0, 0, 0.4)
        self.text(MARGIN, 44, f"tevm-test / {video}", 16, MUTED)
        self.text(W - MARGIN, 44, "main @ d66ff5d", 16, MUTED, "mono", "rs")
        self.text(MARGIN, 104, self.scene.title, 36, INK, "bold", p=head)
        self.text(MARGIN, 600, self.scene.source, 15, MUTED)
        self.d.rectangle((0, CAPTION_TOP * SCALE, W * SCALE, H * SCALE), fill=INK)
        lines = wrap_caption(self.scene.captions[self.scene.cue_index(self.t)])
        for i, s in enumerate(lines):
            self.text(W / 2, 678 - (len(lines) - 1) * 17 + i * 34, s, 25, "#FFFFFF", anchor="ms", bg=INK)

    def finish(self):
        return self.image.resize((W, H), Image.Resampling.BOX)


def wrap_caption(s):
    for width in range(34, 92):
        lines = textwrap.wrap(s, width, break_long_words=False, break_on_hyphens=False)
        if len(lines) <= (1 if text_width(s, "sans", 25) <= W - 2 * MARGIN - 160 else 2):
            return lines
    raise ValueError(f"caption is too long for two lines: {s}")


KEYWORDS = r"\b(?:const|let|if|return|await|async|new|import|from|case|try|catch|throw|false|true|undefined|typeof|in)\b"
TOKEN = re.compile(rf"(?P<note>//.*)|(?P<string>'[^']*'|`[^`]*`|\"[^\"]*\")|(?P<key>{KEYWORDS})|(?P<number>\b\d+n?\b)")


def tokens(line):
    pos = 0
    for m in TOKEN.finditer(line):
        if m.start() > pos:
            yield line[pos : m.start()], INK
        yield m.group(), {"note": MUTED, "string": "#8A4B08", "key": "#1F4E9C", "number": ACCENT}[m.lastgroup]
        pos = m.end()
    if pos < len(line):
        yield line[pos:], INK


def render_frame(video, scene, t):
    c = Canvas(scene, t)
    c.furniture(video)
    scene.draw(c)
    return c


def stamp(t):
    ms = round(t * 1000)
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02}.{ms % 1000:03}"


def cues(scenes):
    """Every caption as (start, end, text) on the video's own clock."""
    out, offset = [], 0.0
    for scene in scenes:
        ends = scene.starts[1:] + [scene.duration]
        out += [(offset + a, offset + b, s) for a, b, s in zip(scene.starts, ends, scene.captions)]
        offset += scene.duration
    return out


def webvtt(scenes):
    blocks = [f"{i}\n{stamp(a)} --> {stamp(b)}\n" + "\n".join(wrap_caption(s)) for i, (a, b, s) in enumerate(cues(scenes), 1)]
    return "WEBVTT\n\n" + "\n\n".join(blocks) + "\n"
