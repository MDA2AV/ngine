"""What the website says about each product: tools/website_data.py.

The product pages are drawn from what it writes, so a wrong channel or a leaked
serial here is a wrong channel or a leaked serial on the site. Headless, from the
tables in the repository.
"""

from __future__ import annotations

import importlib.util
import json
import pathlib
import re

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]

#: What only a piece of hardware has: a control board's USB serial, a relay
#: board's, an instrument's or a camera's -- capitals and digits, eight or more.
HARDWARE_ID = re.compile(r"\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{8,}\b")


@pytest.fixture(scope="module")
def site():
    spec = importlib.util.spec_from_file_location("website_data", ROOT / "tools" / "website_data.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def products(site):
    return {entry["id"]: site.typeset(site.describe(entry)) for entry in site.PRODUCTS}


def test_every_product_has_a_page(products):
    assert list(products) == ["1168esg", "privacy", "smoked", "cargo"]
    for p in products.values():
        assert p["checks"] and p["sequence"] and p["supply"], p["id"]


def test_no_serial_or_usb_id_reaches_the_site(site, products):
    for entry in site.PRODUCTS:
        table = (ROOT / entry["path"]).read_text(encoding="utf-8")
        ids = set(HARDWARE_ID.findall(table))
        assert ids, f"{entry['id']}: no hardware id found -- the check would prove nothing"
        page = json.dumps(products[entry["id"]], ensure_ascii=False)
        assert not [i for i in ids if i in page], entry["id"]
        assert "LOCATION=" not in page, entry["id"]


def test_the_minus_terminal_is_a_pole_not_punctuation(site):
    found = site.POWER_COMMENT.search("CH1 – ON –> DVI2 K2 ON – UUT 2")
    assert found.groups() == ("CH1", "–", "2", "K2", "2")


def test_each_board_has_both_terminals(products):
    path = {(p["board"], p["pole"], p["channel"], p["relayBoard"], p["relay"])
            for p in products["privacy"]["power"]}
    assert path == {(1, "+", "CH2", 2, "K16"), (1, "−", "CH2", 2, "K4"),
                    (2, "+", "CH1", 2, "K15"), (2, "−", "CH1", 2, "K2")}


def test_a_channel_feeds_every_board_its_relays_reach(products):
    # cargo sets each channel up once, under the first pair; relays take it to the second
    feeds = {s["channel"]: s["uuts"] for s in products["cargo"]["supply"]}
    assert feeds == {"CH1": [1, 3], "CH2": [0, 2]}
    # with no relay board, the rows that set the channel up are all there is
    assert products["1168esg"]["supply"] == [
        {"channel": "CH1", "volts": 13.5, "amps": 2.0, "uuts": [0]}]


def test_the_1168esg_page_matches_its_table(products):
    p = products["1168esg"]
    assert (p["boards"], p["pointsPerBoard"], p["detection"]["hex"]) == (1, 69, True)
    volts = [c for c in p["checks"] if c["kind"] == "voltage"]
    assert [c["test"] for c in volts] == [f"VOLT_{n:02d}" for n in range(1, 33)]
    assert [c["where"] for c in volts] == [f"Data logger channel {100 + n}" for n in range(1, 33)]
    assert len(p["leds"]) == 18


def test_plain_text_dashes_are_typeset(site, products):
    assert site.typeset({"a": ["x -- y", 3]}) == {"a": ["x — y", 3]}
    assert " -- " not in json.dumps(products, ensure_ascii=False)
