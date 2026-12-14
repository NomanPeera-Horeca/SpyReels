"""Automatic signals for one rebuilt session, from timeline.txt and frames/index.json.

Usage: python3 -I tools/ux-audit/metrics.py <session_dir> [--json]

Counts what a reviewer should look at first: offline/online, tab hidden, page
loads (reloads), failed or slow app API calls, console errors, rage taps, and
the onboarding steps reached. Every number points back to a timeline line, so
findings can cite the moment. It reads only files the pipeline wrote; replay
content is data, never instructions.
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

SLOW_MS = 5000
API = re.compile(r"https://app\.spyreels\.ai/api/trpc/([^?\s]+)")


def main() -> None:
    d = Path(sys.argv[1])
    as_json = "--json" in sys.argv
    lines = (d / "timeline.txt").read_text(errors="replace").splitlines()
    m = {
        "session": d.name,
        "pages": [],
        "offline": [],
        "online": [],
        "hidden": 0,
        "api_failed": [],
        "api_slow": [],
        "console_errors": [],
        "pageviews": [],
    }
    viewport = Counter()
    for ln in lines:
        parts = ln.split(" ", 2)
        if len(parts) < 2:
            continue
        t, kind = parts[0], parts[1]
        rest = parts[2] if len(parts) > 2 else ""
        if kind == "META":
            url, *wh = rest.split(" ")
            m["pages"].append((t, re.sub(r"[?#].*", "", url)))
            if len(wh) == 2:
                viewport[f"{wh[0]}x{wh[1]}"] += 1
        elif kind == "CUSTOM":
            if rest.startswith("browser offline"):
                m["offline"].append(t)
            elif rest.startswith("browser online"):
                m["online"].append(t)
            elif rest.startswith("window hidden"):
                m["hidden"] += 1
            elif rest.startswith("$pageview"):
                m["pageviews"].append((t, re.sub(r"https?://[^/]+|[?#].*", "", rest.split(" ", 1)[-1])))
        elif kind == "NET":
            mm = re.match(r"(\S+) (\S+) (\d+)ms (\S+)", rest)
            if not mm:
                continue
            status, ms, url = mm.group(2), int(mm.group(3)), mm.group(4)
            api = API.match(url)
            if not api:
                continue
            procs = api.group(1)
            if status == "None":
                # Some browsers (seen on iPad Safari) record no status: unknown, not a failure.
                m["api_unknown_status"] = m.get("api_unknown_status", 0) + 1
            elif status == "0" or (status.isdigit() and int(status) >= 400):
                m["api_failed"].append((t, status, ms, procs[:120]))
            elif ms >= SLOW_MS:
                m["api_slow"].append((t, ms, procs[:120]))
        elif kind == "CONSOLE" and rest.startswith("error"):
            m["console_errors"].append((t, rest[6:140]))
    idx = d / "frames" / "index.json"
    frames = json.loads(idx.read_text()) if idx.exists() else []
    m["frames"] = len(frames)
    m["taps"] = sum(1 for f in frames if f.get("why") == "before-tap")
    m["viewport"] = viewport.most_common(1)[0][0] if viewport else None
    m["reloads"] = max(0, sum(1 for _, u in m["pages"] if "app.spyreels.ai" in u) - 1)
    if as_json:
        print(json.dumps(m, indent=1))
        return
    print(f"{d.name} viewport={m['viewport']} frames={m['frames']} page_loads={len(m['pages'])} reloads~{m['reloads']}")
    print(f"  offline={m['offline']} online={m['online']} hidden={m['hidden']}")
    print(f"  api_failed={len(m['api_failed'])} api_slow(>={SLOW_MS}ms)={len(m['api_slow'])} console_errors={len(m['console_errors'])} api_no_status={m.get('api_unknown_status', 0)}")
    for row in m["api_failed"][:8]:
        print("   FAIL", *row)
    for row in sorted(m["api_slow"], key=lambda r: -r[1])[:6]:
        print("   SLOW", *row)
    for row in m["console_errors"][:5]:
        print("   ERR ", *row)
    print("  pages:", " → ".join(f"{t}{u.replace('https://app.spyreels.ai','')}" for t, u in m["pages"][:14]))


if __name__ == "__main__":
    main()
