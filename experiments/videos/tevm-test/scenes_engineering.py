"""Engineering: one eth_getBlockByNumber request, followed through @tevm/test-node."""

import json
import pathlib

from excerpts import EXCERPTS
from kit import ACCENT, ACCENT_SOFT, BG, INK, LINE, MARGIN, MUTED, PANEL, WARN, WARN_SOFT, Scene, mix

TRACE = json.loads((pathlib.Path(__file__).parent / "evidence" / "trace.json").read_text())
BLOCK = TRACE["request"]["params"][0]
RAN = "Measured 25 December 2026 with demo/trace.spec.ts and the project's mock upstream"


def panel(c, x, y, w, h, p, fill=PANEL, edge=LINE):
    c.rect(x, y, w, h, mix(BG, fill, p), mix(BG, edge, p))


def opening(c):
    p = c.at(0, 0.2)
    panel(c, MARGIN, 160, 1152, 150, p)
    c.code(MARGIN + 30, 212, ["{ method: 'eth_getBlockByNumber',", f"  params: ['{BLOCK}', false] }}"], 25, 1.8, p)
    rows = [("First run", "ask the chain, save the answer"), ("Every later run", "answer from the saved file")]
    for i, (a, b) in enumerate(rows):
        q, y = c.at(1, 0.2 + i * 0.8), 392 + i * 76
        c.text(MARGIN, y, a, 27, ACCENT, "bold", p=q)
        c.text(320, y, b, 27, p=q)


def route(c):
    top = [("your test", "calls request()"), ("cached transport", "createCachedTransport"), ("upstream RPC", "the real chain")]
    xs, w, y = (MARGIN, 478, 892), 324, 160
    for i, (a, b) in enumerate(top):
        p = c.at(0, 0.2 + i * 0.4)
        ours = i == 1
        fill, edge = (ACCENT_SOFT, ACCENT) if ours else (PANEL, LINE)
        panel(c, xs[i], y, w, 92, p, fill, edge)
        c.text(xs[i] + w / 2, y + 40, a, 23, ACCENT if ours else INK, "bold", "ms", p=p, bg=fill)
        c.text(xs[i] + w / 2, y + 71, b, 17, MUTED, "mono", "ms", p=p, bg=fill)
        if i:
            c.arrow(xs[i] - 84, y + 46, xs[i] - 6, y + 46, p)
    helpers = [("1  gate", "isCachedJsonRpcMethod"), ("2  key", "ethMethodToCacheKey"), ("3  store", "SnapshotManager")]
    for i, (a, b) in enumerate(helpers):
        x, q = xs[i], c.at(1, 0.2 + i * 0.6)
        panel(c, x, 350, w, 92, q)
        c.text(x + w / 2, 390, a, 23, INK, "bold", "ms", p=q, bg=PANEL)
        c.text(x + w / 2, 421, b, 18, MUTED, "mono", "ms", p=q, bg=PANEL)
        mid = xs[1] + w / 2 + (i - 1) * 90
        c.line(mid, 252, mid, 300, mix(BG, ACCENT, q), 2)
        c.line(mid, 300, x + w / 2, 300, mix(BG, ACCENT, q), 2)
        c.arrow(x + w / 2, 300, x + w / 2, 346, q, ACCENT)
    r = c.at(1, 2.0)
    c.arrow(xs[2] + w / 2, 442, xs[2] + w / 2, 492, r, ACCENT)
    c.text(xs[2] + w / 2, 520, "fork.spec.ts.snap.json", 20, ACCENT, "mono", "ms", p=r)


def gate(c):
    p = c.at(0, 0.2)
    panel(c, MARGIN, 150, 1152, 116, p)
    c.code(MARGIN + 28, 196, EXCERPTS["gate"].lines, 23, 1.7, p)
    rows = [("a hex number, a block hash, 'earliest'", "can be saved", ACCENT, ACCENT_SOFT), ("'latest', 'pending', 'safe', 'finalized'", "goes to the chain every time", WARN, WARN_SOFT)]
    for i, (a, b, color, fill) in enumerate(rows):
        q, y = c.at(i, 1.0 if i == 0 else 0.2), 310 + i * 112
        c.rect(MARGIN, y, 1152, 86, mix(BG, fill, q))
        c.text(MARGIN + 28, y + 52, a, 22, name="mono", p=q, bg=fill)
        c.text(1188, y + 52, b, 24, color, "bold", "rs", p=q, bg=fill)


def classes(c):
    groups = [
        ("always", "Always saved", "mostly by hash, or fixed", ACCENT),
        ("conditional", "Saved when pinned", "needs a fixed block or tx", "#6FA5AA"),
        ("never", "Never saved", "moving answers, side effects", "#8795A1"),
    ]
    total = sum(len(TRACE["classes"][k]) for k, *_ in groups)
    x = MARGIN
    for i, (key, name, why, color) in enumerate(groups):
        n = len(TRACE["classes"][key])
        w, p = 1152 * n / total, c.at(0, 0.2 + i * 0.5, 0.7)
        c.rect(x, 190, (w - 6) * p, 96, color, r=3)
        c.text(x, 176, str(n), 32, INK, "bold", p=p)
        c.text(x, 324, name, 24, INK, "bold", p=p)
        c.text(x, 354, why, 19, MUTED, p=p)
        for j, m in enumerate({"always": ["eth_getBlockByHash", "eth_getTransactionReceipt"], "conditional": ["eth_getBlockByNumber", "eth_getBalance"], "never": ["eth_blockNumber", "eth_sendRawTransaction"]}[key]):
            hit = m == "eth_getBlockByNumber"
            c.text(x, 414 + j * 34, m, 19, ACCENT if hit else INK, "monobold" if hit else "mono", p=c.at(0, 2.2 + i * 0.2))
        x += w
    c.text(MARGIN, 528, f"{total} methods named in the gate", 21, MUTED, p=c.at(0, 1.6))


def key(c):
    p = c.at(0, 0.2)
    panel(c, MARGIN, 146, 1152, 104, p)
    c.code(MARGIN + 28, 188, EXCERPTS["key"].lines, 20, 1.75, p)
    q = c.at(1, 0.2)
    c.text(MARGIN, 312, "request", 19, MUTED, p=q)
    c.code(230, 312, [f"id: 99,  method: 'eth_getBlockByNumber',  params: ['{BLOCK}', false]"], 20, p=q, bg=BG)
    c.arrow(250, 334, 250, 386, c.at(1, 0.8), ACCENT)
    r = c.at(1, 1.2)
    c.text(MARGIN, 418, "key", 19, MUTED, p=r)
    c.text(230, 418, TRACE["cacheKey"], 21, ACCENT, "monobold", p=r)
    c.text(MARGIN, 516, "The id is left out and hex is lower-cased, so repeats of a question share a key.", 24, p=c.at(1, 2.2))


def decide(c):
    p = c.at(0, 0.2)
    panel(c, MARGIN, 138, 1152, 424, p)
    on = [c.at(i, 0.2) for i in range(4)]
    marks = {0: on[0] * (1 - on[1]), 3: on[0] * (1 - on[1]), 6: on[1] * (1 - on[2]), 9: on[2] * (1 - on[3]), 10: on[2] * (1 - on[3]), 12: on[3]}
    c.code(MARGIN + 28, 172, EXCERPTS["transport"].lines, 19, 1.62, p, marks=marks, width=1132)


def save(c):
    p = c.at(0, 0.2)
    panel(c, MARGIN, 140, 1152, 284, p)
    c.code(MARGIN + 28, 178, EXCERPTS["write"].lines, 19, 1.7, p, marks={1: c.at(0, 0.8) * (1 - c.at(1, 0)), 2: c.at(1, 0)}, width=1132)
    boxes = [("snap.json.<pid>...tmp", "write everything here"), ("fork.spec.ts.snap.json", "rename puts it in place")]
    for i, (a, b) in enumerate(boxes):
        q, x = c.at(i, 0.8 if i == 0 else 0.3), MARGIN + i * 626
        panel(c, x, 456, 526, 92, q, ACCENT_SOFT if i else PANEL, ACCENT if i else LINE)
        fill = ACCENT_SOFT if i else PANEL
        c.text(x + 263, 496, a, 21, name="monobold", anchor="ms", p=q, bg=fill)
        c.text(x + 263, 528, b, 18, MUTED, anchor="ms", p=q, bg=fill)
        if i:
            c.arrow(x - 92, 502, x - 8, 502, q, ACCENT)


def graph(c):
    x0, unit = 420, 68
    c.text(MARGIN, 172, "Upstream calls for 10 identical requests", 20, MUTED, p=c.at(0, 0.1))
    for i, (color, s, cue) in enumerate((("#8795A1", "first run", 0), (ACCENT, "second run, same file", 1))):
        x, p = 760 + i * 170, c.at(cue, 0.1)
        c.rect(x, 157, 18, 18, mix(BG, color, p), r=3)
        c.text(x + 27, 172, s, 18, p=p)
    c.line(x0, 194, x0, 556, LINE)
    for i, (a, b) in enumerate(zip(TRACE["firstRun"], TRACE["secondRun"])):
        y, p, q = 204 + i * 71, c.at(0, 0.3 + i * 0.15, 0.7), c.at(1, 0.2 + i * 0.15, 0.7)
        c.text(x0 - 18, y + 33, a["label"], 19, anchor="rs", p=p)
        c.rect(x0, y, a["upstream"] * unit * p, 24, "#8795A1", r=2)
        c.text(x0 + a["upstream"] * unit + 10, y + 19, str(a["upstream"]), 18, INK, "bold", p=p)
        c.rect(x0, y + 27, b["upstream"] * unit * q, 24, ACCENT, r=2)
        c.text(x0 + b["upstream"] * unit + 10, y + 46, str(b["upstream"]), 18, ACCENT, "bold", p=q)


def mismatch(c):
    p, q = c.at(0, 0.2), c.at(1, 0.2)
    panel(c, MARGIN, 160, 556, 220, p)
    c.text(MARGIN + 26, 200, "The guide says", 20, MUTED, p=p, bg=PANEL)
    for i, s in enumerate(("eth_call is cached when nonce,", "gas and fee fields are pinned")):
        c.text(MARGIN + 26, 258 + i * 38, s, 25, p=p, bg=PANEL)
    panel(c, 660, 160, 556, 220, q, WARN_SOFT, WARN)
    c.text(686, 200, "The code says", 20, MUTED, p=q, bg=WARN_SOFT)
    c.code(686, 258, EXCERPTS["eth_call"].lines, 25, 1.55, q, WARN_SOFT)
    c.text(MARGIN, 462, "Our fully pinned eth_call reached the upstream 10 times out of 10, on both runs.", 24, p=c.at(1, 0.9))
    c.text(MARGIN, 508, "A suite that forwards eth_call upstream will not replay offline.", 24, WARN, "bold", p=c.at(1, 1.8))


def closing(c):
    rows = [("Gate", "only save answers that cannot change"), ("Key", "same question, same key"), ("Store", "saved once, replaced whole"), ("Proof", "upstream removed: the pinned block still replayed")]
    for i, (a, b) in enumerate(rows):
        p, y = c.at(0, 0.2 + i * 0.6), 208 + i * 86
        c.text(MARGIN, y, a, 28, ACCENT, "bold", p=p)
        c.text(250, y, b, 27, p=p)
        c.line(MARGIN, y + 28, MARGIN + 1152 * p, y + 28)


SCENES = [
    Scene("One block request, two very different runs", opening, [
        "A forked test asks for one block. Follow that request through @tevm/test-node.",
        "The first run needs the network. Later runs should not.",
    ], "Request taken from evidence/trace.json"),
    Scene("The route", route, [
        "Between the test and the chain sits a cached transport.",
        "It relies on a gate, a key builder, and a store backed by a file next to the test.",
    ], "Source: createTestSnapshotClient.ts, line 57, wraps the fork's transport this way"),
    Scene("First, the gate", gate, [
        "Our request names a fixed block, so its answer can be saved.",
        "Ask for 'latest' and the gate says no, because a saved answer would go stale.",
    ], EXCERPTS["gate"].source + "; isStaticBlockTag in the same file"),
    Scene("The gate sorts every method it knows", classes, [
        "Of 47 methods, 15 are always saved, 16 only when the request is pinned, and 16 never.",
    ], "Counted by calling isCachedJsonRpcMethod with pinned and 'latest' inputs (demo/trace.spec.ts)"),
    Scene("Next, a key", key, [
        "Each method picks the parameters that matter, and they become one string.",
        "The request id is left out, because it changes on every call and nothing would match.",
    ], EXCERPTS["key"].source + "; key recorded in evidence/trace.json"),
    Scene("Hit or miss", decide, [
        "The wrapper runs the gate, then builds the key.",
        "On a hit it returns the saved value and stops.",
        "On a miss it asks the chain. If that throws, nothing is stored.",
        "By default, each new answer is written to disk straight away.",
    ], EXCERPTS["transport"].source),
    Scene("Saving without half-written files", save, [
        "The store writes everything to a temporary file first.",
        "Then it renames that file over the old one, so a crash mid-write leaves the old one intact.",
    ], EXCERPTS["write"].source),
    Scene("What it saves in practice", graph, [
        "We sent each request ten times. Pinned ones reached the upstream once.",
        "On a second run with the same file, they made no upstream calls at all.",
    ], RAN),
    Scene("One place the docs and code disagree", mismatch, [
        "The snapshot guide says a fully pinned eth_call is cached.",
        "The gate returns false for every eth_call, and our run agrees with the code.",
    ], "Sources: guides/snapshot-testing.mdx, line 106; isCachedJsonRpcMethod.ts, line 74"),
    Scene("The whole trip", closing, [
        "With an upstream that always fails, the pinned block still came back from the file.",
    ], RAN),
]
