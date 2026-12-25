"""Product: write, run, break and read one event assertion."""

import pathlib
import re

from excerpts import EXCERPTS
from kit import ACCENT, ACCENT_SOFT, BG, INK, LINE, MARGIN, MUTED, PANEL, WARN, WARN_SOFT, Scene, mix

HERE = pathlib.Path(__file__).parent
SPEC = (HERE / "demo" / "tutorial.spec.ts").read_text().replace("\t", "  ").splitlines()
PASS, FAIL = ((HERE / "evidence" / f"tutorial_{n}.txt").read_text() for n in ("pass", "fail"))
RAN = "Ran 25 December 2026 at d66ff5d, Node 26.15.1, Vitest 4.1.12"


def spec_block(first, last):
    """Lines of demo/tutorial.spec.ts from the one containing `first` through the one containing `last`."""
    a = next(i for i, s in enumerate(SPEC) if first in s)
    b = next(i for i, s in enumerate(SPEC) if i >= a and last in s)
    indent = len(SPEC[a]) - len(SPEC[a].lstrip())
    return [s[indent:] for s in SPEC[a : b + 1]]


def find(output, pattern):
    match = re.search(pattern, output, re.M)
    if not match:
        raise ValueError(f"recorded output no longer contains {pattern}")
    return match.group().strip()


def panel(c, x, y, w, h, p):
    c.rect(x, y, w, h, mix(BG, PANEL, p), mix(BG, LINE, p))


def goal(c):
    p = c.at(0, 0.3)
    panel(c, MARGIN, 190, 500, 190, p)
    c.text(MARGIN + 28, 232, "Given", 19, MUTED, p=p, bg=PANEL)
    c.text(MARGIN + 28, 280, "SimpleContract", 28, INK, "monobold", p=p, bg=PANEL)
    c.text(MARGIN + 28, 326, "stores one number", 22, p=p, bg=PANEL)
    q = c.at(1, 0.2)
    c.arrow(582, 285, 696, 285, q, ACCENT, 3)
    c.text(638, 266, "set(100)", 19, ACCENT, "mono", "ms", p=q)
    r = c.at(1, 0.9)
    panel(c, 716, 190, 500, 190, r)
    c.text(744, 232, "We expect the event", 19, MUTED, p=r, bg=PANEL)
    c.text(744, 280, "ValueSet(100)", 28, ACCENT, "monobold", p=r, bg=PANEL)
    c.text(744, 326, "in the transaction's logs", 22, p=r, bg=PANEL)
    c.text(MARGIN, 470, "No RPC endpoint, no separate node process, no second test language.", 25, p=c.at(1, 1.8))


def setup(c):
    p = c.at(0, 0.2)
    c.text(MARGIN, 176, "vitest.setup.ts", 19, MUTED, "mono", p=p)
    panel(c, MARGIN, 192, 1152, 70, p)
    c.code(MARGIN + 28, 235, ["import '@tevm/test-matchers'"], 22, p=p)
    q = c.at(1, 0.2)
    c.text(MARGIN, 318, "vitest.config.ts", 19, MUTED, "mono", p=q)
    panel(c, MARGIN, 334, 1152, 212, q)
    lines = ["import { defineConfig } from 'vitest/config'", "", "export default defineConfig({", "  test: { setupFiles: ['./vitest.setup.ts'] },", "})"]
    c.code(MARGIN + 28, 376, lines, 21, 1.6, q)


def deploy(c):
    p = c.at(0, 0.2)
    panel(c, MARGIN, 150, 1152, 290, p)
    lines = spec_block("const client", "const client") + [""] + spec_block("const { createdAddress }", "withAddress")
    lines[2] = "const { createdAddress } = await client.tevmDeploy({"
    lines[3:3] = ["  ...SimpleContract.deploy(0n), addToBlockchain: true", "})"]
    second = c.at(1, 0.2)
    marks = {0: c.at(0, 0.6) * (1 - second), 2: second, 3: second, 4: second}
    c.code(MARGIN + 28, 200, lines, 21, 1.65, p, marks=marks, width=1132)
    c.text(MARGIN, 500, "The chain lives inside the test process. The contract starts with the value 0.", 24, p=c.at(1, 0.5))


def write(c):
    p = c.at(0, 0.2)
    panel(c, MARGIN, 150, 1152, 214, p)
    lines = EXCERPTS["assertion"].lines
    on = [c.at(i, 0.3) for i in range(3)]
    c.code(MARGIN + 28, 196, lines, 23, 1.6, p, marks={1: on[0] * (1 - on[1]), 2: on[1] * (1 - on[2]), 3: on[2]}, width=1132)
    notes = [("1", "set(100n) runs and returns its logs"), ("2", "some log must be ValueSet"), ("3", "its argument must match")]
    for i, (n, s) in enumerate(notes):
        q, x = c.at(i, 0.5), MARGIN + i * 392
        c.rect(x, 410, 368, 104, mix(BG, ACCENT_SOFT, q))
        c.text(x + 20, 448, n, 24, ACCENT, "bold", p=q, bg=ACCENT_SOFT)
        c.text(x + 20, 488, s, 20, p=q, bg=ACCENT_SOFT)


def flow(c):
    steps = [("set(100n)", "your call"), ("Tevm EVM", "runs bytecode"), ("log", "topic + data"), ("toEmit", "finds the log"), ("withEventArgs", "compares values")]
    w, gap, y = 196, 43, 220
    for i, (a, b) in enumerate(steps):
        x, p = MARGIN + i * (w + gap), c.at(0 if i < 3 else 1, 0.2 + (i % 3) * 0.6)
        ours = i > 2
        fill = ACCENT_SOFT if ours else PANEL
        c.rect(x, y, w, 118, mix(BG, fill, p), mix(BG, ACCENT if ours else LINE, p))
        c.text(x + w / 2, y + 52, a, 20, ACCENT if ours else INK, "monobold", "ms", p=p, bg=fill)
        c.text(x + w / 2, y + 86, b, 19, MUTED, anchor="ms", p=p, bg=fill)
        if i:
            c.arrow(x - gap + 5, y + 59, x - 5, y + 59, p)
    q = c.at(1, 1.0)
    c.line(MARGIN + 3 * (w + gap), 368, 1216, 368, mix(BG, ACCENT, q), 3)
    c.text(MARGIN + 4 * (w + gap) - gap / 2, 402, "@tevm/test-matchers", 21, ACCENT, "mono", "ms", p=q)
    c.text(MARGIN, 490, "Pass the contract object and the arguments are typed from its ABI.", 24, p=c.at(1, 1.4))


def terminal(c, rows, y=150, h=330):
    c.rect(MARGIN, y, 1152, h, INK)
    for i, (s, color, p) in enumerate(rows):
        c.text(MARGIN + 28, y + 48 + i * 37, s, 19, color, "mono", p=p, bg=INK)


GREEN, RED, PALE = "#8FD6A8", "#FFB08A", "#D5DDE3"


def run_pass(c):
    out = [find(PASS, r"✓.*emits ValueSet with the new value"), find(PASS, r"✓.*stores the new value")]
    tail = [find(PASS, r"Test Files .*"), find(PASS, r"Tests  .*"), find(PASS, r"exit code \d")]
    p, q = c.at(0, 0.9), c.at(0, 1.8)
    rows = [("$ pnpm exec vitest run src/demo/tutorial.spec.ts", "#FFFFFF", c.at(0, 0.1)), ("", PALE, 0)]
    rows += [(s, GREEN, p) for s in out] + [("", PALE, 0)] + [(re.sub(r" {2,}", "  ", s), PALE, q) for s in tail]
    terminal(c, rows)
    c.text(MARGIN, 536, "Green twice, and exit code 0 for your CI.", 25, p=c.at(0, 2.4))


def run_fail(c):
    p = c.at(0, 0.2)
    panel(c, MARGIN, 146, 1152, 62, p)
    c.code(MARGIN + 28, 185, [".withEventArgs(200n)   // the contract emits 100"], 21, p=p)
    message = find(FAIL, r"^Error: Expected event ValueSet.*")
    a, b = message.split(", but ")
    rows = [("$ EXPECTED_VALUE=200 pnpm exec vitest run src/demo/tutorial.spec.ts", "#FFFFFF", c.at(0, 1.0))]
    rows += [(find(FAIL, r"×.*emits ValueSet with the new value"), RED, c.at(1, 0.1)), (a + ",", PALE, c.at(1, 0.5)), ("but " + b, PALE, c.at(1, 0.5)), ("", PALE, 0)]
    rows += [("- Expected   " + find(FAIL, r"^-\s+200n").lstrip("- "), RED, c.at(2, 0.1)), ("+ Received   " + find(FAIL, r"^\+\s+100n").lstrip("+ "), GREEN, c.at(2, 0.5)), ("", PALE, 0), (find(FAIL, r"exit code \d"), PALE, c.at(2, 0.9))]
    terminal(c, rows, 220, 344)


def checklist(c):
    rows = [
        ("Passes for the right value", "100n: 2 passed, exit code 0", False),
        ("Fails for the wrong value", "200n: 1 failed, exit code 1", True),
        ("Says what it saw instead", "expected 200n, received 100n", True),
    ]
    for i, (a, b, bad) in enumerate(rows):
        p, y = c.at(0, 0.2 + i * 0.8), 176 + i * 116
        fill = WARN_SOFT if bad else ACCENT_SOFT
        c.rect(MARGIN, y, 1152, 92, mix(BG, fill, p))
        c.text(MARGIN + 28, y + 56, a, 26, INK, "bold", p=p, bg=fill)
        c.text(1188, y + 56, b, 21, WARN if bad else ACCENT, "mono", "rs", p=p, bg=fill)


def closing(c):
    rows = [
        (".withEventNamedArgs({ newValue: 100n })", "match by name"),
        (".not.toEmit(contract, 'ValueSet')", "assert silence"),
        (".toEmit('ValueSet(uint256)')", "no ABI needed"),
    ]
    for i, (code, s) in enumerate(rows):
        p, y = c.at(0, 0.2 + i * 0.5), 170 + i * 92
        panel(c, MARGIN, y, 780, 68, p)
        c.code(MARGIN + 24, y + 43, [code], 21, p=p)
        c.text(880, y + 43, s, 22, MUTED, p=p)
    c.text(MARGIN, 500, "On npm the current build is 1.0.0-rc.151, under the rc tag.", 24, p=c.at(1, 0.2))


SCENES = [
    Scene("Did my contract emit the right event?", goal, [
        "Say you have a contract that stores a number.",
        "Calling set with 100 should emit a ValueSet event carrying 100. Let's prove it in a test.",
    ], "Example: demo/tutorial.spec.ts, adapted from the project's getting-started guide"),
    Scene("Step 1: load the matchers", setup, [
        "Importing the matcher package adds its assertions to Vitest's expect.",
        "Point Vitest at that setup file once, and every test can use them.",
    ], "Source: README.md at d66ff5d. Our run used the repository's own config, which loads the matchers from source."),
    Scene("Step 2: deploy to an in-memory chain", deploy, [
        "Create a memory client: an EVM inside your test, with nothing to start.",
        "Deploy the sample contract and keep a handle with its address and ABI.",
    ], "Source: demo/tutorial.spec.ts, line breaks adjusted to fit"),
    Scene("Step 3: write the assertion", write, [
        "Call set with 100 and hand the pending result to expect.",
        "toEmit names the event you are looking for.",
        "withEventArgs checks the value the event carried.",
    ], EXCERPTS["assertion"].source + ". Our spec reads the value from a variable, so step 5 can change it."),
    Scene("What happens when it runs", flow, [
        "The call runs in the EVM and comes back with its logs.",
        "toEmit picks the logs that match, and withEventArgs decodes and compares them.",
    ], "Source: packages/test-matchers/src/matchers/events at d66ff5d"),
    Scene("Step 4: run it", run_pass, [
        "Run the file with Vitest. Both tests pass, and the exit code is zero.",
    ], RAN + ". Output shortened."),
    Scene("Step 5: break it on purpose", run_fail, [
        "A test you have never seen fail proves little. Ask for 200 instead.",
        "The event was found, but not with that argument, so the test fails.",
        "The diff shows both sides: we expected 200, the contract sent 100.",
    ], RAN + ". Output shortened."),
    Scene("How to tell it worked", checklist, [
        "It worked if it passes on the right value, fails on the wrong one, and says why.",
    ], RAN),
    Scene("Where to go next", closing, [
        "The same pattern matches by name, checks for silence, or works from a signature.",
        "We ran the source at d66ff5d. The build on npm is older, so check its docs as you go.",
    ], "Sources: docs/src/pages/guides/events.mdx at d66ff5d; npm registry, 25 December 2026"),
]
