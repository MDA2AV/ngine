# Decisions

## Where it lives

The source is in the ngine repository, `ngwart/website/`, beside the station it describes, and is deployed from there as a zip through the platform's REST API (`POST /api/v1/lambdas/{privateKey}/versions/zip?deploy=true`). The editor key is never written into that repository; it is the owner's.

## No keys, by the owner's choice

The first version had two secrets: `STATION_KEY`, which a station sent to post, and `VIEW_KEY`, which opened the results. The owner removed both (2026-12-11): anybody with the address reads the results, and a station posts without a key. Do not put them back unless asked.

What that leaves open, and what bounds it: anybody who finds the address can send boards in. A post is checked and bounded (below), simulated boards are hidden unless asked for, and the oldest boards go once 25 000 are kept -- so junk can be added, but it cannot grow without end. Secrets are still switched on in the editor and hold nothing; nothing reads them.

## The data

Two tables, made by `resources/migrations/V1__Create_boards.sql` and mapped by `BoardContext` in `Store.cs`:

- `boards`: one row per unit a station tested -- its verdict, serial, first failed test, number of points, product, program, station, operator, whether the run was simulated, and two times.
- `measurements`: one row per judged point -- name, result, measured value, low and high limit -- keyed by board and position.

Decisions that a change must keep in mind:

- **Times are text**, ISO 8601 in UTC and fixed width (`yyyy-MM-ddTHH:mm:ss.fffZ` for `received`). Text order is then time order, so the list, the paging cursor and the summary's last board are plain comparisons on the column, with no converter for a query to trip on.
- **`received` orders the list**, `tested` is shown. `tested` is the station's clock; `received` is the site's, and only the site's is the same for every station.
- **Product and station are on every board**, not in a table of posts. The list and the summary filter and group on them, and a board is never read without them.
- **A post is named by the station** (a fresh id per board on the fixture), and its units are `{post}-{uut}`. A post seen before answers 200 with `repeated: true` and writes nothing; the check and the write are one transaction.
- **A board with a failed point never shows as passed**, whatever the station said; and a board with no points never passes.
- **25 000 boards are kept**, the oldest going first with their points, in the same transaction as the post that crossed the line. At 69 points a board that stays well inside the sandbox's 500 MB.
- A change to the schema is a new migration, additive: older versions run against a newer schema after a rollback.

## Checking what a station sends

Everything is bounded and refused with 400 and the reason, which the station writes to its log: 1 to 16 units, each once; up to 2000 points a unit; texts up to 64 characters; a result of PASS, FAIL, RETRY or IRR; an id of 8 to 64 letters, digits, dashes or underscores. A `tested` time that cannot be read becomes the time it was received.

## Live updates

`api/events` is a server-sent event stream, as `demo-live` does it. It opens with a comment, so a browser knows at once that it is connected rather than waiting for the first board. Every open stream has a bounded queue (64, the oldest dropped first); a post drops its boards into every queue and is done, so a slow browser never holds a station up. Each board is an event of type `board` with the same JSON as a row of the list. A comment every 20 seconds keeps proxies from closing a quiet stream.

The page never asks on a timer. It loads when it opens or a filter changes, adds boards from the stream, and reloads the list and the tiles once when a dropped stream comes back -- so a board that arrived while it was away is not missed. A stream that is refused (the site was being redeployed) is opened again a few seconds later, with the page's data reloaded.

## Self-check at start

A query the database could not run would first appear as a broken results page for whoever opened it next. `BoardStore.SelfCheckAsync` asks each of them once as the lambda starts, writes nothing, and logs `results queries: ok` -- or the exception.

## The pages

Plain HTML, one stylesheet (`site.css`), a shared module (`site.js`: the theme switch and what the pages have in common) and a module per page where it needs one.

**Light and dark.** Colours are tokens on `:root`, with a dark set chosen for dark rather than inverted. The device's preference picks one; the switch in the bar overrides it and is remembered in that browser (`localStorage`, `ngwart-theme`). A line in each page's head applies the choice before anything is drawn, so a page never flashes the other theme. Status is never colour alone: pass and fail carry an icon and a word.

**The product pages are generated, not written.** `ngwart/tools/website_data.py` reads each product's table, values file and calibrations and writes `resources/web/products.json`; the home page, `products.html` and `product.html?id=<id>` are drawn from it. `tools/deploy_website.py` runs it before every deploy, so the site cannot describe a table other than the one in the repository. What a table cannot say for itself -- a product's tagline, its description, its notes -- is in `PRODUCTS` at the top of the generator, and a new product is a new entry there.

- **No hardware serials or USB ids**, ever: instruments are named by kind. `tests/test_website_data.py` checks every table's ids against what is written.
- **The power path comes from the comments** on the rows that close the relays (`CH1 + ON –> DVI2 K15 ON – UUT 2`: a supply terminal, through a relay, to a board). The dash after the channel is the minus terminal. A channel feeds every board its relays reach; only without relays do the rows that set a channel up say which boards it feeds.
- **Plain-text dashes are typeset**: the ` -- ` of the tables and calibration notes is written as a dash.

Every page carries `noindex`: this is an internal tool, not something to be found. The foot of every page carries the platform's "Made with GenHTTP Lambda" line, with `rel="nofollow"`.

## The station side

For context: stations publish with ngwart's `Publish RESULTS` verb, after SAVEDATA in every product's table. The POST runs on a thread of its own and the step waits at most three seconds -- DNS included -- and any failure is a warning in the station's log, never a failed board.
