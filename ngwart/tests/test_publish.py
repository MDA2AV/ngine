"""Publishing results to the site: best effort, bounded, never a failure."""

from __future__ import annotations

import json
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

import ngwart.drivers  # noqa: F401 - registers verbs
from ngwart.drivers import publish
from ngwart.engine import REGISTRY, Context
from ngwart.engine.loaders.native import from_dict
from ngwart.engine.program import Row
from ngwart.engine.runrecord import RunRecord, TestPoint


def row(*cells):
    padded = list(cells) + [""] * (10 - len(cells))
    return Row(index=0, cells=padded[:10])


def board(units=2, station="ST-1"):
    """A two-up board: unit 0 passed, unit 1 failed its current."""
    program = from_dict({"meta": {"name": "privacy", "product": "PRIVACY"},
                         "modules": {"Publish": "PublishManager"},
                         "exec": [["Flow", "LABEL", "A"]]}).finalize()
    ctx = Context(program, simulate=True)
    ctx.init_data(8, 3, 2)
    ctx.init_alive(units)
    ctx.record = RunRecord(program_name="privacy", station=station)
    ctx.record.add_point(TestPoint("CURRON1", 0, "PASS", "0.31", "0.262", "0.370"))
    ctx.record.add_point(TestPoint("INTENSITY_A", 0, "PASS", "29.5", "15", ""))
    if units > 1:
        ctx.record.add_point(TestPoint("CURRON1", 1, "FAIL", "0.41", "0.262", "0.370"))
        ctx.kill(1, reason="CURRON1")
    return ctx


def publish_to(ctx, url, key_variable=""):
    REGISTRY.require("Publish", "RESULTS").fn(
        ctx, row("Publish", "RESULTS", url, key_variable))


@pytest.fixture
def site():
    """A stand-in for the site: records what it was sent, answers 201."""
    received = []

    class Handler(BaseHTTPRequestHandler):
        status = 201

        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            received.append({"headers": dict(self.headers),
                             "path": self.path, "body": json.loads(body)})
            self.send_response(Handler.status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"message": "STATION_KEY is not set"}')

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_address[1]}/station/results", received, Handler
    server.shutdown()
    server.server_close()


@pytest.fixture
def log(monkeypatch):
    """Every log line the verb writes, with its level."""
    lines = []
    monkeypatch.setattr(Context, "log",
                        lambda self, message, level="info": lines.append((level, message)))
    return lines


def test_a_board_is_published_with_every_point(site, log, monkeypatch):
    url, received, _ = site
    monkeypatch.setenv("NGWART_RESULTS_KEY", "k-123")

    publish_to(board(), url)

    assert len(received) == 1
    sent = received[0]
    assert sent["path"] == "/station/results"
    assert sent["headers"]["X-Station-Key"] == "k-123"
    body = sent["body"]
    assert (body["program"], body["product"], body["station"]) == ("privacy", "PRIVACY", "ST-1")
    assert body["simulated"] is True and body["id"] and body["tested"].endswith("Z")
    assert [(u["uut"], u["passed"]) for u in body["units"]] == [(0, True), (1, False)]
    assert body["units"][0]["points"][0] == {
        "name": "CURRON1", "result": "PASS", "measured": "0.31",
        "low": "0.262", "high": "0.370"}
    assert ("info", "Results published: 2 unit(s).") in log


def test_only_this_board_is_sent(site, log, monkeypatch):
    """A looping fixture's record holds every board since the run started."""
    url, received, _ = site
    monkeypatch.setenv("NGWART_RESULTS_KEY", "k")
    ctx = board()
    ctx.record.begin_cycle()
    ctx.start_alive()
    ctx.record.add_point(TestPoint("CURRON1", 0, "PASS", "0.30", "0.262", "0.370"))

    publish_to(ctx, url)

    units = received[0]["body"]["units"]
    assert [u["uut"] for u in units] == [0]       # unit 1 measured nothing yet
    assert [p["measured"] for p in units[0]["points"]] == ["0.30"]


def test_nothing_measured_sends_nothing(site, log, monkeypatch):
    url, received, _ = site
    monkeypatch.setenv("NGWART_RESULTS_KEY", "k")
    ctx = board()
    ctx.record.begin_cycle()

    publish_to(ctx, url)

    assert received == []


def test_without_a_key_nothing_is_sent_and_the_test_goes_on(site, log, monkeypatch):
    url, received, _ = site
    monkeypatch.delenv("NGWART_RESULTS_KEY", raising=False)
    ctx = board()

    publish_to(ctx, url)

    assert received == []
    assert any(level == "warn" and "NGWART_RESULTS_KEY" in text for level, text in log)
    assert ctx.alive == [1, 0]                    # nobody killed by the report


def test_the_key_variable_can_be_named(site, log, monkeypatch):
    url, received, _ = site
    monkeypatch.setenv("LINE2_KEY", "other")

    publish_to(board(), url, "LINE2_KEY")

    assert received[0]["headers"]["X-Station-Key"] == "other"


def test_a_refusal_is_a_warning_with_the_reason(site, log, monkeypatch):
    url, _, handler = site
    monkeypatch.setenv("NGWART_RESULTS_KEY", "k")
    handler.status = 403

    publish_to(board(), url)

    assert any(level == "warn" and "403" in text and "STATION_KEY is not set" in text
               for level, text in log)


def test_an_unreachable_site_is_a_warning(log, monkeypatch):
    monkeypatch.setenv("NGWART_RESULTS_KEY", "k")
    with socket.socket() as probe:                # a port nothing listens on
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    ctx = board()

    publish_to(ctx, f"http://127.0.0.1:{port}/station/results")

    assert any(level == "warn" and "cannot reach the site" in text for level, text in log)
    assert ctx.alive == [1, 0]


def test_a_site_that_never_answers_costs_the_timeout_and_no_more(log, monkeypatch):
    """The bound holds whatever the network does: here, a connection accepted
    and never answered."""
    monkeypatch.setenv("NGWART_RESULTS_KEY", "k")
    monkeypatch.setattr(publish, "TIMEOUT_S", 0.3)
    silent = socket.socket()
    silent.bind(("127.0.0.1", 0))
    silent.listen(1)
    try:
        started = time.monotonic()
        publish_to(board(), f"http://127.0.0.1:{silent.getsockname()[1]}/station/results")
        took = time.monotonic() - started
    finally:
        silent.close()

    assert took < 1.5, f"waited {took:.2f}s"
    assert any(level == "warn" for level, _ in log)


def test_the_cap_is_three_seconds():
    assert publish.TIMEOUT_S == 3.0


def test_a_serial_counts_only_when_this_board_was_scanned(site, log, monkeypatch):
    """A failed scan leaves the last board's serial in the record."""
    url, received, _ = site
    monkeypatch.setenv("NGWART_RESULTS_KEY", "k")
    ctx = board()
    ctx.record.add_point(TestPoint("BCODE", 0, "PASS", "SN-0001"))
    ctx.record.set_barcode(0, "SN-0001")
    ctx.record.set_barcode(1, "SN-STALE")         # never scanned on this board

    publish_to(ctx, url)

    serials = {u["uut"]: u["serial"] for u in received[0]["body"]["units"]}
    assert serials == {0: "SN-0001", 1: ""}


def test_a_broken_record_is_a_warning_not_a_crash(log, monkeypatch):
    monkeypatch.setenv("NGWART_RESULTS_KEY", "k")
    ctx = board()
    ctx.record = None

    publish_to(ctx, "http://127.0.0.1:9/station/results")

    assert any(level == "warn" and "no run record" in text for level, text in log)


@pytest.mark.parametrize("path", [
    "programs/cargo/cargo.yaml", "programs/smoked/smoked.yaml",
    "programs/privacy/privacy.yaml", "programs/1168ESG/1168ESG.yaml"])
def test_every_product_publishes_after_saving(path):
    """After SAVEDATA, so the station's own files are written first, and on
    every path through SAVE: no alive mask, nothing a failure could skip."""
    from ngwart.engine.loaders import load

    program = load(path)
    assert program.modules.get("Publish") == "PublishManager"
    rows = [program.rows[i] for i in program.body("Exec")]
    verbs = [r.verb for r in rows]
    at = verbs.index("RESULTS")
    assert verbs.index("SAVEDATA") < at < verbs.index("DISABLE_TIMER")
    assert rows[at].alive in ("", "-")
    assert rows[at].raw(2).endswith("/station/results")
