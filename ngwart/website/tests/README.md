# How it is tested

`smoke.py` checks the site from outside, with Python 3 and nothing else:

```
python tests/smoke.py <address>                          what anybody can reach, and what must be closed
python tests/smoke.py <address> <station-key>            also: a board goes in, once
python tests/smoke.py <address> <station-key> <view-key> also: it comes out again, then the results close
```

Run the keyed forms against a feature's preview (`https://ngwart.genhttp.run/features/<feature>/`), not the live site: the board it sends is kept wherever it is sent. It is simulated, so the results hide it unless "Include simulated runs" is ticked. It ends with 0 when everything passed and 1, naming what failed, when something did not.

## What has to keep working

| Behaviour | Request | Expected |
|---|---|---|
| The pages are served | `GET ./`, `products.html`, `results.html`, `site.css`, `results.js`, `icon.svg` | 200 |
| The results are closed | `GET api/summary`, `GET api/units/` without the cookie | 401 or 403 |
| Stations need the key | `POST station/results` without `X-Station-Key`, or with a wrong one | 401 or 403 |
| A wrong view key | `POST view` with `{ "key": "wrong" }` | 401 (503 while `VIEW_KEY` is not set) |
| A board goes in | `POST station/results` with the key and a board | 201, `{ id, units, repeated: false }` |
| Sent twice, kept once | the same post again | 200, `repeated: true` |
| A malformed board | an id with spaces, no units, a result that is not PASS/FAIL/RETRY/IRR | 400 with the reason |
| The view key opens | `POST view` with `{ "key": "<VIEW_KEY>" }` | 200 and a `view` cookie |
| Per product | `GET api/summary?simulated=true` | `products: [{ product, boards, passed, today, last }]`, `failures: [...]` |
| The list | `GET api/units/?product=&result=pass\|fail&search=&simulated=&before=` | `{ boards: [...], next }`, newest first, 50 a page |
| Simulated runs hidden | the same without `simulated=true` | no simulated boards |
| One board | `GET api/units/{id}` | `{ board, operator, points: [{ name, result, measured, low, high }] }` |
| A failed point fails the board | a unit sent as passed with a FAIL point | `passed: false`, `failed` names the point |
| Live | `GET api/events` with the cookie | `text/event-stream`, an event `board` per new unit |
| Closing | `POST leave` | 204, and `api/` closed again |
| Queries run | the log after a start | `results queries: ok` |
