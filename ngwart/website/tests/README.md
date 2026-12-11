# How it is tested

`smoke.py` checks the site from outside, with Python 3 and nothing else:

```
python tests/smoke.py <address>            reads only: the pages, the API, what is refused
python tests/smoke.py <address> --write    also: a simulated board goes in, once, and comes out again
```

Run `--write` against a feature's preview (`https://www.genhttp.dev/features/<feature>/`), not the live site: the board it sends is kept wherever it is sent. It is simulated, so the results hide it unless "Include simulated runs" is ticked. It ends with 0 when everything passed and 1, naming what failed, when something did not.

## What has to keep working

| Behaviour | Request | Expected |
|---|---|---|
| The pages are served | `GET ./`, `products.html`, `product.html?id=1168esg`, `results.html`, `site.css`, `site.js`, `product.js`, `results.js`, `products.json`, `icon.svg` | 200 |
| Every product has its data | `GET products.json` | `products: [...]`, one per product, from `tools/website_data.py` |
| A board goes in | `POST station/results` with a board | 201, `{ id, units, repeated: false }` |
| Sent twice, kept once | the same post again | 200, `repeated: true` |
| A malformed board | an id with spaces, no units, a result that is not PASS/FAIL/RETRY/IRR | 400 with the reason |
| Per product | `GET api/summary?simulated=true` | `products: [{ product, boards, passed, today, last }]`, `failures: [...]` |
| The list | `GET api/units/?product=&result=pass\|fail&search=&simulated=&before=` | `{ boards: [...], next }`, newest first, 50 a page |
| Simulated runs hidden | the same without `simulated=true` | no simulated boards |
| One board | `GET api/units/{id}` | `{ board, operator, points: [{ name, result, measured, low, high }] }` |
| An unknown board | `GET api/units/no-such-board` | 404 |
| A failed point fails the board | a unit sent as passed with a FAIL point | `passed: false`, `failed` names the point |
| Live | `GET api/events` | `text/event-stream`, an event `board` per new unit |
| Queries run | the log after a start | `results queries: ok` |
