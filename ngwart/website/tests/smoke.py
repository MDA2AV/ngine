"""Smoke test for the ngwart site -- Python 3, standard library only.

    python tests/smoke.py <address>            reads only: pages, the API, refusals
    python tests/smoke.py <address> --write    also sends a simulated board, and reads it back

Run --write against a feature's preview rather than the live site: the board
it sends is kept wherever it is sent (simulated, so hidden unless asked for).
Exits 0 when everything passed, 1 naming what failed.
"""

import datetime
import json
import sys
import urllib.error
import urllib.request
import uuid


def smoke_board():
    """A simulated board with one point failed -- and claiming to have passed."""
    return {
        "id": "smoke-" + uuid.uuid4().hex,
        "program": "smoke",
        "product": "SMOKE-TEST",
        "station": "smoke.py",
        "operator": "",
        "simulated": True,
        "tested": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "units": [{
            "uut": 0,
            "serial": "SMOKE-" + uuid.uuid4().hex[:8].upper(),
            "passed": True,
            "points": [
                {"name": "CURRON", "result": "PASS", "measured": "0.66", "low": "0", "high": "2"},
                {"name": "VOLT_01", "result": "FAIL", "measured": "16.2", "low": "-1", "high": "15"},
            ],
        }],
    }


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2

    base = argv[1].rstrip("/") + "/"
    write = "--write" in argv[2:]
    failed = []

    def request(method, path, body=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if data else {}
        req = urllib.request.Request(base + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=15) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as error:
            return error.code, error.read()

    def check(name, ok, detail=""):
        print(("ok    " if ok else "FAIL  ") + name + ("" if ok else f"  ({detail})"))
        if not ok:
            failed.append(name)

    for path in ("", "products.html", "product.html?id=1168esg", "results.html", "site.css", "site.js",
                 "product.js", "results.js", "products.json", "icon.svg"):
        status, _ = request("GET", path)
        check(f"GET {path or './'} is served", status == 200, status)

    status, body = request("GET", "api/summary")
    check("api/summary answers", status == 200 and "products" in json.loads(body or b"{}"), status)
    status, body = request("GET", "api/units/")
    check("api/units/ answers", status == 200 and "boards" in json.loads(body or b"{}"), status)
    status, _ = request("GET", "api/units/no-such-board")
    check("an unknown board is 404", status == 404, status)
    status, _ = request("POST", "station/results", {"id": "not an id!", "program": "x", "units": []})
    check("a malformed board is refused with 400", status == 400, status)

    if write:
        board = smoke_board()

        status, body = request("POST", "station/results", board)
        check("a board is taken in", status == 201, (status, body[:200]))
        status, body = request("POST", "station/results", board)
        check("the same board sent twice is kept once",
              status == 200 and json.loads(body).get("repeated") is True, (status, body[:200]))

        status, body = request("GET", "api/summary?simulated=true")
        products = json.loads(body)["products"] if status == 200 else []
        check("the summary counts it", any(p["product"] == "SMOKE-TEST" for p in products), status)

        serial = board["units"][0]["serial"]
        status, body = request("GET", f"api/units/?simulated=true&search={serial}")
        boards = json.loads(body)["boards"] if status == 200 else []
        check("the list finds it by its serial", len(boards) == 1, (status, len(boards)))

        status, body = request("GET", "api/units/?search=" + serial)
        hidden = json.loads(body)["boards"] if status == 200 else ["?"]
        check("a simulated board is hidden unless asked for", hidden == [], (status, len(hidden)))

        if boards:
            status, body = request("GET", "api/units/" + boards[0]["id"])
            found = json.loads(body) if status == 200 else {}
            check("every point is kept", len(found.get("points", [])) == 2, status)
            b = found.get("board", {})
            check("a failed point fails the board, whatever it claimed",
                  b.get("passed") is False and b.get("failed") == "VOLT_01", b)

    print(f"\n{len(failed)} failed: {', '.join(failed)}" if failed else "\nall passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
