"""Results to the station's website -- best effort, never a test failure.

Registered as ``PublishManager``, alias ``Publish``::

    [Publish, RESULTS, 'https://ngwart.genhttp.run/station/results']

sends the boards of this cycle -- each one's verdict, its serial when the table
scanned one, and every test point with its value and limits -- to the site,
which lists them as they arrive.

A station is often offline, and a site that is down must never fail a good
board. So the call is fenced:

* It runs on a thread of its own and the step waits at most three seconds for
  it, whatever the network does. A socket timeout alone would not do that: it
  covers connecting and reading, not resolving the name, and on a station
  with no network a DNS lookup can take far longer than a board should.
* Every way it can go wrong is a warning in the log, never an error, so it
  never routes to a handler and never kills a unit.
* Nothing is retried. A station without a network loses three seconds a board
  at most, and its own LOG.txt, DATA.txt and history keep everything anyway.

The key the site checks is read from the station's environment --
NGWART_RESULTS_KEY, unless column 3 names another variable -- never from the
table: the table is in git, and the key would be published with it.
"""

from __future__ import annotations

import datetime as _dt
import json
import os
import socket
import threading
import urllib.error
import urllib.request
import uuid

from ..engine.registry import REGISTRY, p, verb

MODULE = "PublishManager"

#: The longest a test ever waits for the site, in seconds.
TIMEOUT_S = 3.0

#: Where the station key is read from, unless the row names another variable.
KEY_VARIABLE = "NGWART_RESULTS_KEY"


@verb(MODULE, "RESULTS",
      params=[p(2, "url", doc="the site's station/results address"),
              p(3, "key_variable", required=False,
                doc=f"environment variable holding the station key; {KEY_VARIABLE} when blank")])
def results(ctx, row):
    """Send this cycle's units to the site. Never fails the test."""
    url = ctx.text(row.raw(2)).strip()
    variable = ctx.text(row.raw(3)).strip() or KEY_VARIABLE

    try:
        payload = build_payload(ctx)
    except Exception as exc:  # noqa: BLE001 - a report must never fail a board
        ctx.log(f"Results not published: {exc}", "warn")
        return
    if not payload["units"]:
        ctx.log("Results not published: nothing was measured on this board.")
        return

    key = os.environ.get(variable, "").strip()
    if not key:
        ctx.log(f"Results not published: no station key -- set {variable} "
                f"on this station.", "warn")
        return

    problem = post(url, payload, key, TIMEOUT_S)
    if problem is None:
        ctx.log(f"Results published: {len(payload['units'])} unit(s).")
    else:
        ctx.log(f"Results not published: {problem}", "warn")


def build_payload(ctx) -> dict:
    """This cycle's units, as the site takes them.

    A unit is a UUT that measured something on this board; one killed at
    detection measured nothing, and is not a board that was tested. The
    verdict is VALIDATE's: it kills every unit it fails, so after it a unit
    passed when it is alive and judged nothing FAIL.
    """
    record = ctx.record
    if record is None:
        raise RuntimeError("no run record to publish")
    meta = ctx.program.meta or {}

    units = []
    for uut in range(len(ctx.alive)):
        points = record.points_for(uut, this_cycle=True)
        if not points:
            continue
        units.append({
            "uut": uut,
            "serial": _serial(record, uut, points),
            "passed": bool(ctx.alive[uut])
                      and not any(pt.result == "FAIL" for pt in points),
            "points": [{"name": pt.name, "result": pt.result,
                        "measured": str(pt.measured), "low": str(pt.low),
                        "high": str(pt.high)} for pt in points],
        })

    return {
        # One per board, so a post the site already has is not counted twice.
        "id": uuid.uuid4().hex,
        "program": str(meta.get("name") or record.program_name or ""),
        "product": str(meta.get("product") or meta.get("name") or ""),
        "station": record.station or socket.gethostname(),
        "operator": record.operator or "",
        "simulated": bool(ctx.simulate),
        "tested": _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "units": units,
    }


def _serial(record, uut: int, points) -> str:
    """The serial this board was scanned with -- on this board only.

    ``record.barcodes`` outlives the board: a scan that fails leaves the last
    board's serial in place. So it counts only when this cycle's scan passed,
    or a failed board would be published under its predecessor's number.
    """
    scanned = any(pt.name == "BCODE" and pt.result == "PASS" for pt in points)
    return record.barcodes.get(uut, "") if scanned else ""


def post(url: str, payload: dict, key: str, timeout: float) -> str | None:
    """POST the payload. None when the site took it, else why it did not.

    On a daemon thread, joined for at most ``timeout``: one still waiting
    after that is abandoned, never holds the process open, and whatever it
    gets afterwards is ignored.
    """
    request = urllib.request.Request(
        url, data=json.dumps(payload).encode("utf-8"), method="POST",
        headers={"Content-Type": "application/json", "X-Station-Key": key,
                 "User-Agent": "ngwart"})
    outcome: list[str | None] = []

    def send() -> None:
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                response.read()
            outcome.append(None)
        except urllib.error.HTTPError as exc:
            outcome.append(f"the site answered {exc.code} {exc.reason}"
                           f"{_message(exc)}")
        except urllib.error.URLError as exc:
            outcome.append(f"cannot reach the site ({exc.reason})")
        except Exception as exc:  # noqa: BLE001 - socket.timeout, OSError, ...
            outcome.append(f"cannot reach the site ({type(exc).__name__}: {exc})")

    worker = threading.Thread(target=send, name="ngwart-publish", daemon=True)
    worker.start()
    worker.join(timeout)
    if not outcome:
        return f"no answer within {timeout:g} s"
    return outcome[0]


def _message(error: urllib.error.HTTPError) -> str:
    """The reason the site gave, where it sent one: ': STATION_KEY is not set'."""
    try:
        text = error.read(500).decode("utf-8", "replace")
        message = json.loads(text).get("message", "")
    except Exception:  # noqa: BLE001 - a body that is not the site's JSON
        return ""
    return f": {message}" if message else ""


REGISTRY.alias_module("Publish", MODULE)
