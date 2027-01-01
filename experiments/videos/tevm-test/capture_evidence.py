"""Refresh the recorded evidence that the scenes read.

    python3 capture_evidence.py --npm
    python3 capture_evidence.py --demo /path/to/tevm-test    # dependencies installed, see README.md

--npm uses only anonymous GET requests to registry.npmjs.org. --demo copies the two specs in demo/
into the given checkout (use a scratch copy), runs them with Vitest, and stores the output.
Changed evidence changes what the videos say: re-read every caption after a refresh.
"""

import argparse
import datetime as dt
import json
import os
import pathlib
import re
import shutil
import subprocess
import urllib.parse
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
EVIDENCE = HERE / "evidence"
OURS = ["@tevm/test-matchers", "@tevm/test-node", "@tevm/test-utils"]
FIELD = [
    "prool",
    "@nomicfoundation/hardhat-chai-matchers",
    "@viem/anvil",
    "@nomicfoundation/hardhat-viem-assertions",
]


def get(url):
    with urllib.request.urlopen(url, timeout=60) as response:
        return json.load(response)


def search_entry(name):
    query = urllib.parse.urlencode({"text": name, "size": 20})
    for item in get(f"https://registry.npmjs.org/-/v1/search?{query}")["objects"]:
        if item["package"]["name"] == name:
            return {
                "weekly_downloads": item["downloads"]["weekly"],
                "monthly_downloads": item["downloads"]["monthly"],
                "dependents": int(item["dependents"]),
            }
    raise SystemExit(f"{name} is missing from the npm search result")


def capture_npm():
    out = {"retrieved_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "packages": {}, "field": {}}
    for name in OURS:
        doc = get("https://registry.npmjs.org/" + name.replace("/", "%2f"))
        versions = {v: t for v, t in doc["time"].items() if v[0].isdigit()}
        newest = max(versions, key=versions.get)
        out["packages"][name] = {
            **search_entry(name),
            "dist_tags": doc["dist-tags"],
            "version_count": len(versions),
            "first_published": min(versions.values()),
            "last_published": versions[newest],
            "last_version": newest,
            "last_version_repository": doc["versions"][newest]["repository"]["url"],
            "has_stable_1_0_0": "1.0.0" in versions,
        }
    for name in FIELD:
        out["field"][name] = search_entry(name)
    (EVIDENCE / "npm_snapshot.json").write_text(json.dumps(out, indent=2) + "\n")


def vitest(package, spec, env):
    target = package / "src" / "demo"
    target.mkdir(exist_ok=True)
    shutil.copy(HERE / "demo" / spec, target / spec)
    done = subprocess.run(
        ["pnpm", "exec", "vitest", "run", f"src/demo/{spec}", "--reporter=verbose", "--maxWorkers=1", "--typecheck=false"],
        cwd=package,
        env={**os.environ, "NO_COLOR": "1", **env},
        capture_output=True,
        text=True,
    )
    text = re.sub(r"\x1b\[[0-9;]*m", "", done.stdout + done.stderr).replace(str(package.resolve()), "<package>")
    text = "\n".join(line.rstrip() for line in text.strip().splitlines())
    return done.returncode, f"{text}\n\nexit code {done.returncode}\n"


def capture_demo(repo):
    matchers = repo / "packages" / "test-matchers-integration"
    for name, value, expected_code in (("pass", "100", 0), ("fail", "200", 1)):
        code, text = vitest(matchers, "tutorial.spec.ts", {"EXPECTED_VALUE": value})
        if code != expected_code:
            raise SystemExit(f"tutorial {name}: expected exit {expected_code}, got {code}\n{text}")
        (EVIDENCE / f"tutorial_{name}.txt").write_text(text)
    code, text = vitest(repo / "packages" / "test-node", "trace.spec.ts", {"TRACE_OUT": str(EVIDENCE / "trace.json")})
    if code:
        raise SystemExit(text)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--npm", action="store_true")
    parser.add_argument("--demo", type=pathlib.Path, metavar="CHECKOUT")
    args = parser.parse_args()
    if not (args.npm or args.demo):
        parser.error("choose --npm and/or --demo CHECKOUT")
    if args.npm:
        capture_npm()
    if args.demo:
        capture_demo(args.demo.resolve())
