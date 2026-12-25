"""State: a library that has moved house but not yet shipped from the new address."""

import datetime as dt
import json
import math
import pathlib

from kit import ACCENT, ACCENT_SOFT, BG, INK, LINE, MARGIN, MUTED, PANEL, WARN, WARN_SOFT, Scene, mix

NPM = json.loads((pathlib.Path(__file__).parent / "evidence" / "npm_snapshot.json").read_text())
OURS, FIELD = NPM["packages"], NPM["field"]
MATCHERS, NODE, UTILS = (OURS[f"@tevm/test-{n}"] for n in ("matchers", "node", "utils"))
NPM_SOURCE = "Source: npm registry, read 25 December 2026"


def opening(c):
    rows = [
        ("@tevm/test-matchers", "Vitest assertions for events, reverts, balances, calls and state"),
        ("@tevm/test-node", "a forked node that records JSON-RPC answers and replays them"),
        ("@tevm/test-utils", "ready-made contracts and RPC helpers for tests"),
    ]
    for i, (name, what) in enumerate(rows):
        p, q, y = c.at(0, 0.3 + i * 0.4), c.at(1, i * 0.5), 200 + i * 120
        c.line(MARGIN, y + 46, MARGIN + (1280 - 2 * MARGIN) * p, y + 46)
        c.text(MARGIN, y, name, 28, ACCENT, "monobold", p=p)
        c.text(480, y, what, 23, p=q)


def workflow(c):
    lanes = [
        ("Unit tests", ["in-memory EVM", "send a transaction", "assert with matchers"]),
        ("Fork tests", ["live chain, first run", "snapshot file in git", "replay, no network"]),
    ]
    for row, (name, steps) in enumerate(lanes):
        y = 190 + row * 180
        p = c.at(row, 0.2)
        c.text(MARGIN, y + 52, name, 26, INK, "bold", p=p)
        for i, s in enumerate(steps):
            x, q = 260 + i * 330, c.at(row, 0.4 + i * 0.5)
            c.rect(x, y, 270, 86, mix(BG, PANEL, q), mix(BG, LINE, q))
            c.text(x + 135, y + 51, s, 21, anchor="ms", p=q, bg=PANEL)
            if i:
                c.arrow(x - 56, y + 43, x - 6, y + 43, q, ACCENT)


def timeline(c):
    start, end = dt.date(2024, 4, 1), dt.date(2027, 1, 1)
    x_of = lambda d: 230 + (d - start).days / (end - start).days * 970
    for year in (2025, 2026):
        x = x_of(dt.date(year, 1, 1))
        c.line(x, 170, x, 500)
        c.text(x, 526, str(year), 17, MUTED, anchor="ms")
    for i, (name, info) in enumerate((("test-utils", UTILS), ("test-matchers", MATCHERS), ("test-node", NODE))):
        y, p = 220 + i * 76, c.at(0, 0.3 + i * 0.4, 0.8)
        a, b = (x_of(dt.date.fromisoformat(info[k][:10])) for k in ("first_published", "last_published"))
        c.text(MARGIN, y + 7, name, 20, name="mono", p=p)
        c.line(a, y, a + (b - a) * p, y, mix(BG, ACCENT, p), 4)
        c.dot(a, y, 7, mix(BG, ACCENT, p))
        c.dot(b, y, 7, mix(BG, ACCENT, c.at(0, 1.1 + i * 0.4)))
        c.text((a + b) / 2, y - 14, f"{info['version_count']} versions", 17, MUTED, anchor="ms", p=p)
    q = c.at(1, 0.2)
    x = x_of(dt.date(2026, 5, 22))
    c.line(x, 180, x, 180 + 262 * q, mix(BG, INK, q))
    c.text(x + 12, 440, "22 May 2026", 18, INK, "bold", p=q)
    r = c.at(2, 0.2)
    x = x_of(dt.date(2026, 12, 19))
    c.line(x, 180, x, 180 + 300 * r, mix(BG, WARN, r))
    c.text(x - 10, 478, "main, 19 Dec 2026", 18, WARN, "bold", "rs", p=r)


def versions(c):
    heads = [("package", 64), ("npm latest", 400), ("npm rc", 650), ("main", 880), ("release branch", 1030)]
    p = c.at(0, 0.2)
    for s, x in heads:
        c.text(x, 186, s, 19, MUTED, p=p)
    c.line(MARGIN, 204, MARGIN + 1152 * p, 204)
    mark = c.at(1, 0.2)
    c.rect(866, 214, 132, 226, mix(BG, WARN_SOFT, mark))
    main_bg = mix(BG, WARN_SOFT, mark)
    for i, (name, info, branch) in enumerate((("test-matchers", MATCHERS, "1.0.1"), ("test-node", NODE, "1.0.1"), ("test-utils", UTILS, "1.0.0"))):
        y = 260 + i * 72
        c.text(64, y, name, 22, name="monobold", p=p)
        c.text(400, y, info["dist_tags"]["latest"], 19, name="mono", p=p)
        c.text(650, y, info["dist_tags"]["rc"], 19, name="mono", p=p)
        c.text(880, y, "1.0.0", 21, name="monobold", p=p, bg=main_bg)
        c.text(1030, y, branch, 21, ACCENT, "monobold", p=c.at(2, 0.2))
    c.text(MARGIN, 500, "1.0.0 is not on npm for any of the three packages.", 24, WARN, "bold", p=mark)


def downloads(c):
    top = UTILS["weekly_downloads"]
    c.text(MARGIN, 180, "npm downloads, last 7 days", 20, MUTED)
    c.text(1216, 180, "public dependents", 20, MUTED, anchor="rs")
    for i, (name, info) in enumerate((("test-utils", UTILS), ("test-node", NODE), ("test-matchers", MATCHERS))):
        y, p = 218 + i * 84, c.at(0, 0.3 + i * 0.3, 0.9)
        c.text(MARGIN, y + 32, name, 21, name="mono", p=p)
        w = 600 * info["weekly_downloads"] / top
        c.rect(280, y, w * p, 48, ACCENT, r=3)
        c.text(280 + w + 14, y + 32, f"{info['weekly_downloads']:,}", 24, INK, "bold", p=p)
        c.text(1216, y + 32, str(info["dependents"]), 24, INK, "bold", "rs", p=c.at(1, 0.2))
    q = c.at(2, 0.2)
    c.rect(MARGIN, 482, 1152, 64, mix(BG, WARN_SOFT, q))
    c.text(MARGIN + 24, 522, "Downloads count installs, including mirrors and CI. They are not a count of users.", 22, p=q, bg=WARN_SOFT)


def field(c):
    rows = [
        ("prool", "starts local nodes", FIELD["prool"], False),
        ("hardhat-chai-matchers", "assertions in Hardhat", FIELD["@nomicfoundation/hardhat-chai-matchers"], False),
        ("@viem/anvil", "drives Foundry's Anvil", FIELD["@viem/anvil"], False),
        ("hardhat-viem-assertions", "assertions in Hardhat", FIELD["@nomicfoundation/hardhat-viem-assertions"], False),
        ("@tevm/test-node", "record and replay", NODE, True),
        ("@tevm/test-matchers", "assertions in Vitest", MATCHERS, True),
    ]
    x0, per_decade = 600, 85
    grid = c.at(0, 0.1)
    for e in range(0, 7):
        x = x0 + e * per_decade
        c.line(x, 176, x, 520, mix(BG, LINE, grid))
        c.text(x, 164, f"{10**e:,}" if e < 4 else f"{10**e // 1000:,}k" if e < 6 else "1M", 15, MUTED, anchor="ms", p=grid)
    c.text(MARGIN, 164, "weekly npm downloads, log scale", 17, MUTED, p=grid)
    for i, (name, what, info, ours) in enumerate(rows):
        y, p = 188 + i * 56, c.at(1 if ours else 0, 0.3 + (i % 4) * 0.25, 0.7)
        n = info["weekly_downloads"]
        c.text(MARGIN, y + 25, name, 18, ACCENT if ours else INK, "monobold", p=p)
        c.text(360, y + 25, what, 18, MUTED, p=p)
        w = math.log10(n) * per_decade
        c.rect(x0, y + 4, w * p, 30, ACCENT if ours else "#8795A1", r=3)
        c.text(x0 + w + 10, y + 26, f"{n:,}", 18, INK, "bold", p=p)


def unknowns(c):
    left = ["GitHub stars, forks and issues", "Pull request status", "Contributor counts"]
    right = ["Download history over time", "Named companies or users", "Documentation site traffic"]
    for col, (x, items) in enumerate(((MARGIN, left), (672, right))):
        for i, s in enumerate(items):
            p, y = c.at(0, 0.3 + (col * 3 + i) * 0.3), 210 + i * 92
            c.rect(x, y - 38, 544, 66, mix(BG, PANEL, p), mix(BG, LINE, p))
            c.text(x + 22, y + 3, s, 21, p=p, bg=PANEL)
            c.text(x + 522, y + 3, "unavailable", 18, WARN, "bold", "rs", p=p, bg=PANEL)
    c.text(MARGIN, 500, "No growth curve is drawn here, because there was no history to draw it from.", 23, p=c.at(1, 0.2))


def closing(c):
    items = [("Built", "Three packages at 1.0.0 in their own repository"), ("Published", "1.0.0-rc.151, from the old monorepo"), ("Next", "A first npm release from evmts/tevm-test")]
    for i, (k, s) in enumerate(items):
        p, y = c.at(0, 0.2 + i * 0.7), 220 + i * 110
        color = WARN if i == 2 else ACCENT
        c.rect(MARGIN, y - 42, 180, 62, mix(BG, WARN_SOFT if i == 2 else ACCENT_SOFT, p))
        c.text(MARGIN + 90, y - 3, k, 23, color, "bold", "ms", p=p, bg=WARN_SOFT if i == 2 else ACCENT_SOFT)
        c.text(280, y - 2, s, 27, p=p)


SCENES = [
    Scene("Tevm's testing tools have their own repository", opening, [
        "This is where evmts/tevm-test stood on 25 December 2026.",
        "It holds three packages: Vitest assertions, a node that records chain data, and shared test contracts.",
    ], "Source: README.md at d66ff5d"),
    Scene("Two workflows it serves", workflow, [
        "Unit tests run a contract in an in-memory EVM and check the result with a matcher.",
        "Fork tests save chain answers on the first run, then replay them.",
    ], "Source: docs/src/pages/guides at d66ff5d"),
    Scene("The last release came from the old monorepo", timeline, [
        "npm has carried test-utils since May 2024, and the other two since 2025.",
        "All three were last published on 22 May 2026, from the old monorepo.",
        "The new repository's main branch last moved on 19 December.",
    ], NPM_SOURCE + "; main date from the source archive of d66ff5d"),
    Scene("What npm serves is behind the source", versions, [
        "A plain install gives a prerelease from October 2025. The newer candidate needs the rc tag.",
        "The source says 1.0.0, but npm has no 1.0.0 of these packages.",
        "A release branch already prepares 1.0.1 for two of them.",
    ], NPM_SOURCE + "; package.json on main and changeset-release/main (9daa2f6)"),
    Scene("Direct adoption is small", downloads, [
        "Last week npm counted 985 downloads of test-utils, 47 of test-node and 36 of test-matchers.",
        "One public package depends on test-utils, and none on the other two.",
        "These count installs, so they cannot tell us how many people use the tools.",
    ], NPM_SOURCE + " (search endpoint)"),
    Scene("The alternatives are far more widely installed", field, [
        "Hardhat's matchers and the Anvil helpers see roughly 18,000 to 177,000 installs a week.",
        "Tevm's matchers and test node see dozens. The tools overlap in purpose but are not interchangeable.",
    ], NPM_SOURCE + ". Foundry itself is not an npm package, so it has no bar."),
    Scene("What we could not find out", unknowns, [
        "GitHub's pages and npm's download history were not reachable, so these figures stay blank.",
        "That also means this video makes no claim about growth.",
    ], "Checked from the build sandbox on 25 December 2026"),
    Scene("The next thing to watch", closing, [
        "The code has its new home. The sign to look for is a first npm release published from it.",
    ], "Sources: package.json at d66ff5d; npm registry, read 25 December 2026"),
]
