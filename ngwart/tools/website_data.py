"""Write website/resources/web/products.json from the product tables.

The product pages render from this file, so what they say is what the tables
do: every judged point with its limits, the sequence, the supply settings, the
camera, where each indicator is looked for, the calibrations. Run it whenever a
table, a values file or a calibration changes -- tools/deploy_website.py runs it
before every deploy.

    py tools/website_data.py

Nothing that identifies a particular instrument is written: no USB ids, no
serial numbers. The tables carry them; the website does not need them.
"""

from __future__ import annotations

import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.chdir(ROOT)

import ngwart.drivers  # noqa: E402,F401 - registers verbs
from ngwart import calibration as cal  # noqa: E402
from ngwart.drivers.imageproc import LED_TOLERANCE  # noqa: E402
from ngwart.engine.loaders import load  # noqa: E402

OUT = os.path.join(ROOT, "website", "resources", "web", "products.json")

#: The products the site describes, in the order it lists them, with the
#: words a table cannot say for itself.
PRODUCTS = [
    {
        "id": "1168esg", "path": "programs/1168ESG/1168ESG.yaml",
        "tagline": "One board, 32 voltages and 18 indicators",
        "about": "A single board on position 1, powered straight from CH1. Its supply "
                 "current, 32 test points on the Rigol M300 data logger and 18 "
                 "indicators are checked in that order -- electrical first, so a "
                 "missing rail is reported as the rail and not as a row of dark "
                 "indicators.",
        "status": "new",
        "notes": ["Indicator positions, their colour target and the voltage limits are "
                  "placeholders until the fixture has been calibrated and each test "
                  "point's value is known."],
    },
    {
        "id": "privacy", "path": "programs/privacy/privacy.yaml",
        "tagline": "Two boards, nine indicators each",
        "about": "Two boards, each switched onto a supply channel of its own by the "
                 "relay board. One camera frame reads all eighteen indicators -- nine "
                 "per board, A to I -- for brightness and colour.",
        "notes": [],
    },
    {
        "id": "smoked", "path": "programs/smoked/smoked.yaml",
        "tagline": "Cargo's fixture, two boards, one reading",
        "about": "Tested on cargo's fixture without its electromagnets or button "
                 "indicator: two boards, powered once and read once -- nine "
                 "indicators each.",
        "notes": [],
    },
    {
        "id": "cargo", "path": "programs/cargo/cargo.yaml",
        "tagline": "Four boards, indicators and a button",
        "about": "Four boards in two pairs. Besides its indicators, every board's "
                 "button is tested: electromagnets on the fixture press it, the "
                 "indicators have to go dark and the button's own indicator has to "
                 "light, and then everything has to come back.",
        "notes": [],
    },
]

KIND = {
    "current": "Supply current",
    "voltage": "DC voltage",
    "lit": "Indicator lit",
    "dark": "Indicator dark",
    "colour": "Indicator colour",
    "value": "Value",
}


def number(text: str):
    match = re.search(r"-?\d+(\.\d+)?", text or "")
    return float(match.group()) if match else None


def uuts_of(mask: str) -> list[int]:
    return sorted({int(t) for t in re.findall(r"\d+", mask or "")})


def kill_and_id(cell: str) -> tuple[int | None, str]:
    parts = [p.strip() for p in (cell or "").split(",")]
    uut = int(parts[0]) if parts and parts[0].isdigit() else None
    return uut, parts[1] if len(parts) > 1 else ""


def value_of(program, cell: str) -> str:
    """A cell as the program reads it: a declared variable's value, or the text."""
    name = (cell or "").strip().lstrip("*")
    return str(program.var_values.get(name, cell or ""))


def instrument(name: str) -> str:
    """Instruments by kind, never by serial."""
    return "Data logger" if name.upper() == "M300" else "Supply"


def classify(source) -> tuple[str, str, str]:
    """What a measured value is: (kind, unit, where it was read)."""
    if not source:
        return "value", "", ""
    who, query = source
    query = query.upper()
    channel = re.search(r"\(@(\d+)\)", query)
    if "CURR" in query:
        ch = re.search(r"CH\s*(\d)", query)
        return "current", "A", f"{instrument(who)}{' CH' + ch.group(1) if ch else ''}"
    if "VOLT" in query:
        where = f"{instrument(who)} channel {channel.group(1)}" if channel else instrument(who)
        return "voltage", "V", where
    return "value", "", instrument(who)


def checks_of(program) -> tuple[list[dict], dict]:
    """Every judged row, grouped across boards: one check per section, test and kind."""
    rows = [program.rows[i] for i in program.body("Exec")]
    measured = {r.raw(5).strip().lstrip("*"): (r.raw(2), r.raw(3))
                for r in rows if r.verb == "MEASURE"}

    checks: dict[tuple, dict] = {}
    per_uut: dict[int, int] = {}
    section = ""
    for r in rows:
        verb = r.verb.upper()
        if verb == "LABEL":
            section = r.raw(2)
            continue
        if verb not in ("EVAFLOAT", "MEASURE_FEVAL", "EVALCONT", "EVALCONTN", "EVALLEDS"):
            continue

        check = {"section": section}
        if verb == "EVAFLOAT":
            uut, test = kill_and_id(r.raw(6))
            low, high = (p.strip() for p in r.raw(2).split(","))
            kind, unit, where = classify(measured.get(r.raw(3).strip().lstrip("*")))
            check.update(kind=kind, unit=unit, where=where, low=low, high=high)
        elif verb == "MEASURE_FEVAL":
            extra = [p.strip() for p in r.raw(6).split(",")]
            uut, test = int(extra[1]), extra[2]
            low, high = (p.strip() for p in r.raw(4).split(","))
            kind, unit, where = classify((r.raw(2), r.raw(3)))
            check.update(kind=kind, unit=unit, where=where, low=low, high=high)
        elif verb in ("EVALCONT", "EVALCONTN"):
            uut, test = kill_and_id(r.raw(6))
            spec = value_of(program, r.raw(3)).split(",")
            check.update(kind="lit" if verb == "EVALCONT" else "dark",
                         unit="px", low=spec[3] if len(spec) > 3 else "", high="",
                         site=r.raw(3).strip().lstrip("*"))
        else:  # EVALLEDS
            uut, test = kill_and_id(r.raw(6))
            bgr = [int(float(v)) for v in r.raw(5).split(",")[:3]]
            check.update(kind="colour", unit="", bgr=bgr, tolerance=LED_TOLERANCE,
                         low="", high="", site=r.raw(3).strip().lstrip("*"))

        check["test"] = test
        key = (section, test, check["kind"], check.get("low"), check.get("high"),
               tuple(check.get("bgr", ())))
        found = checks.setdefault(key, {**check, "uuts": []})
        if uut is not None and uut not in found["uuts"]:
            found["uuts"].append(uut)
        if uut is not None:
            per_uut[uut] = per_uut.get(uut, 0) + 1
    return list(checks.values()), per_uut


def sequence_of(program, checks: list[dict]) -> list[dict]:
    """The exec labels in order, each with what happens under it."""
    steps: list[dict] = []
    rows = [program.rows[i] for i in program.body("Exec")]
    current = None
    for r in rows:
        verb = r.verb.upper()
        if verb == "LABEL":
            current = {"label": r.raw(2), "title": r.raw(3), "delay": 0.0, "captures": 0,
                       "relays": 0, "measures": 0, "exposures": [], "supply": []}
            steps.append(current)
            continue
        if current is None or not r.module:
            continue
        if verb == "DELAY":
            current["delay"] += number(r.raw(2)) or 0.0
        elif verb == "CAPTURE":
            current["captures"] += 1
        elif verb == "SETEXPOSURE":
            current["exposures"].append(r.raw(3))
        elif verb.startswith("EXCHANGEBYTES") and not r.raw(3).startswith("111,102,102"):
            current["relays"] += 1
        elif verb == "MEASURE":
            current["measures"] += 1
        elif verb == "WRITE" and r.raw(2).upper() != "M300":
            command = r.raw(3).upper()
            if command.startswith(("VOLT", "CURR", "OUTP")) and number(command) != 0:
                current["supply"].append(r.raw(3))
    for step in steps:
        step["tests"] = sorted({c["test"] for c in checks if c["section"] == step["label"]})
        step["delay"] = round(step["delay"], 2)
        step["supply"] = list(dict.fromkeys(step["supply"]))
    return steps


def supply_of(program) -> list[dict]:
    """The supply channels each board is powered from, at what voltage and limit."""
    rows = [program.rows[i] for i in program.body("Exec")]
    channel, out = "1", {}
    for r in rows:
        if r.verb.upper() != "WRITE" or r.raw(2).upper() == "M300":
            continue
        command = r.raw(3).strip().upper()
        sel = re.match(r"INST(?::NSEL)?\s+(\d+)", command)
        if sel:
            channel = sel.group(1)
            continue
        value = number(command)
        if not value:
            continue
        entry = out.setdefault(channel, {"channel": f"CH{channel}", "volts": None,
                                         "amps": None, "uuts": []})
        if command.startswith("VOLT"):
            entry["volts"] = value
        elif command.startswith("CURR"):
            entry["amps"] = value
        for u in uuts_of(r.alive):
            if u not in entry["uuts"]:
                entry["uuts"].append(u)
    return [out[k] for k in sorted(out)]


#: "CH1 + ON –> DVI2 K15 ON – UUT 2": a supply terminal, through a relay, to a board.
#: The dash after the channel is the minus terminal, not punctuation.
POWER_COMMENT = re.compile(
    r"(CH\d)\s*([+–-])\s*ON\s*[–-]+>\s*DVI\s*(\d)\s*(K\d+)\s*ON\s*[–-]\s*UUT\s*(\d)", re.I)


def power_path(program) -> list[dict]:
    """Each board's supply terminals and the relays that connect them, from the
    comments on the rows that close those relays."""
    out = []
    for i in program.body("Exec"):
        r = program.rows[i]
        if not r.verb.upper().startswith("EXCHANGEBYTES"):
            continue
        match = POWER_COMMENT.search(r.comment or "")
        if match:
            channel, pole, relay_board, relay, board = match.groups()
            entry = {"board": int(board), "channel": channel.upper(),
                     "pole": "+" if pole == "+" else "−",
                     "relayBoard": int(relay_board), "relay": relay.upper()}
            if entry not in out:
                out.append(entry)
    return sorted(out, key=lambda e: (e["board"], e["pole"] != "+"))


def camera_of(program) -> dict:
    config = [program.rows[i] for i in program.body("Config")]
    exec_rows = [program.rows[i] for i in program.body("Exec")]
    camera = {"frames": sum(1 for r in exec_rows if r.verb.upper() == "CAPTURE"),
              "width": None, "height": None, "exposures": [], "thresholds": []}
    for r in config:
        if r.verb.upper() == "SETPROPS":
            size = [p.strip() for p in r.raw(3).split(",")]
            if len(size) >= 3:
                camera["width"], camera["height"] = int(float(size[1])), int(float(size[2]))
            exposure = [p.strip() for p in r.raw(5).split(",")]
            if len(exposure) >= 2:
                camera["exposures"].append(int(float(exposure[1])))
    for r in exec_rows:
        if r.verb.upper() == "SETEXPOSURE":
            camera["exposures"].append(int(float(r.raw(3))))
        if r.verb.upper().endswith("2CONT") and r.raw(6).strip():
            camera["thresholds"].append(int(float(r.raw(6))))
    camera["exposures"] = sorted(set(camera["exposures"]))
    camera["thresholds"] = sorted(set(camera["thresholds"]))
    return camera


def leds_of(program, checks: list[dict]) -> list[dict]:
    """Where each indicator is looked for, from the values file the test reads."""
    sites, _ = cal.sites_from_program(program)
    floors = {}
    for c in checks:
        if c["kind"] in ("lit", "dark") and c.get("site"):
            floors[c["site"]] = c.get("low")
    out = []
    for site in sites:
        keys = [r.cell_key for r in site.refs if r.cell_key]
        name = keys[0].split(".")[2].upper() if keys and keys[0].count(".") >= 3 else ""
        cont = next((k for k in keys if k.endswith(".cont")), "")
        out.append({"uut": site.uut, "name": name, "x": site.cx, "y": site.cy,
                    "tol": site.tol, "known": site.known, "minArea": floors.get(cont),
                    "tests": site.tests})
    return out


def calibrations_of(program, sites) -> list[dict]:
    book = {}
    path = getattr(program, "values_path", "") or ""
    if path and os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            book = (json.load(fh) or {}).get(cal.PROVENANCE, {})
    out = []
    for c in cal.calibrations_for(os.path.join("tools", "calibration"), program):
        done = book.get(c.title, {})
        out.append({
            "title": c.title,
            "notes": " ".join(c.notes.split()),
            "holds": c.holds,
            "measures": c.measures,
            "minArea": c.min_area,
            "sites": len(c.select(sites)) if c.sites else None,
            "calibrated": done.get("at") if not done.get("simulated") else None,
        })
    order = {"Camera position and focus": 0, "White balance": 1}
    return sorted(out, key=lambda c: (order.get(c["title"], 2), c["title"]))


def handlers_of(program) -> list[dict]:
    rows = [program.rows[i] for i in program.body("Ehandling")]
    out = []
    for r, after in zip(rows, rows[1:] + [None]):
        if r.verb.upper() == "LABEL" and r.raw(2) != "DROP":
            then = after.raw(2) if after is not None and after.verb.upper() == "J" else ""
            out.append({"label": r.raw(2), "title": r.raw(3), "then": then})
    return out


def files_of(program) -> dict:
    folder, files = "", ["LOG.txt", "DATA.txt"]
    for i in program.body("Exec"):
        r = program.rows[i]
        if r.verb.upper() != "STOREF":
            continue
        template, *args = r.raw(2).split(";")
        logs = re.search(r"Logs\\([^\\;%]+)\\", template)
        if logs and not folder:
            folder = logs.group(1)
        if args and args[0].strip() in ("*path.captures", "*path.binary"):
            sub = "Captures" if args[0].strip() == "*path.captures" else "Binary_Captures"
            files.append(f"{sub}/{template.split(chr(92))[-1]}")
    return {"folder": folder, "files": list(dict.fromkeys(files))}


def describe(entry: dict) -> dict:
    program = load(entry["path"])
    checks, per_uut = checks_of(program)
    sites, _ = cal.sites_from_program(program)
    boards = int(next(r.raw(2) for r in program.rows if r.verb == "initAlive"))
    hex_reply = any(program.rows[i].verb.upper() == "HEX2DEC" for i in program.body("Exec"))
    expected = next((program.rows[i].raw(2) for i in program.body("Exec")
                     if program.rows[i].verb.upper() == "VALIDATE"
                     and program.rows[i].raw(2).strip()), None)
    # the indicators first: they read each check's site, which is not published
    leds = leds_of(program, checks)
    supply, power = supply_of(program), power_path(program)
    for channel in supply:
        # a channel set up once feeds every board whose plus terminal its relays reach
        fed = sorted({p["board"] - 1 for p in power if p["channel"] == channel["channel"] and p["pole"] == "+"})
        if fed:
            channel["uuts"] = fed
    for c in checks:
        c["what"] = KIND[c["kind"]]
        c["uuts"].sort()
        c.pop("site", None)
    return {
        "id": entry["id"],
        "name": str(program.meta.get("product") or program.meta.get("name")),
        "program": str(program.meta.get("name")),
        "tagline": entry["tagline"],
        "about": entry["about"],
        "status": entry.get("status", ""),
        "notes": entry["notes"],
        "boards": boards,
        "pointsPerBoard": max(per_uut.values()) if per_uut else 0,
        "pointsPerCycle": sum(per_uut.values()),
        "expectedPoints": int(expected) if expected and expected.isdigit() else None,
        "detection": {"positions": boards, "hex": hex_reply},
        "supply": supply,
        "power": power,
        "electromagnets": any("EIMAN" in (program.rows[i].comment or "").upper()
                              for i in program.body("Exec")),
        "camera": camera_of(program),
        "sequence": sequence_of(program, checks),
        "checks": checks,
        "leds": leds,
        "calibrations": calibrations_of(program, sites),
        "handlers": handlers_of(program),
        "records": files_of(program),
    }


def typeset(value):
    """Prose for the page: the double hyphen of the plain-text notes becomes a dash."""
    if isinstance(value, dict):
        return {k: typeset(v) for k, v in value.items()}
    if isinstance(value, list):
        return [typeset(v) for v in value]
    if isinstance(value, str):
        return value.replace(" -- ", " — ")
    return value


def main() -> int:
    products = [typeset(describe(entry)) for entry in PRODUCTS]
    with open(OUT, "w", encoding="utf-8", newline="\n") as fh:
        json.dump({"products": products}, fh, indent=1, ensure_ascii=False)
        fh.write("\n")
    for p in products:
        print(f"{p['name']:8} {p['boards']} board(s), {p['pointsPerBoard']} points a board, "
              f"{len(p['checks'])} checks, {len(p['leds'])} indicators, "
              f"{len(p['calibrations'])} calibrations")
    print("wrote", os.path.relpath(OUT, ROOT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
