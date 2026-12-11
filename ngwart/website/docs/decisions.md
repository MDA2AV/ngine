# Decisions

## Where it lives

The source is in the ngine repository, `ngwart/website/`, beside the station it describes, and is deployed from there as a zip through the platform's REST API (`POST /api/v1/lambdas/{privateKey}/versions/zip?deploy=true`). The editor key is never written into that repository; it is the owner's.

## Two keys, both secrets, both closed by default

- `STATION_KEY` -- every station sends it in `X-Station-Key`. It is checked by the Authentication module's API-key concern in front of `station/results`, because a route that takes a JSON body has its headers released before it runs.
- `VIEW_KEY` -- typed once into `results.html`. `POST view` answers with a cookie, and everything under `api/` sits behind a concern reading that cookie.

Without a value the site refuses: a station gets 403, a browser 503 when it tries to open the results. The results are production data, so nothing is shown until the owner chooses to open them.

The cookie never carries the key: it carries `HMAC-SHA256(VIEW_KEY, "ngwart results")` in hex. A copied cookie does not reveal the key, and changing the key closes every browser at once, with nothing stored. HttpOnly, SameSite Strict, Secure over HTTPS, thirty days. It is set by `view` at the root, not below a folder, because a cookie without a path belongs to the folder of the address that set it -- set at the root it covers `api/` and `api/events` at the live address and below a preview alike.

Keys are compared through their SHA-256 hashes with `FixedTimeEquals`, so the time an answer takes says nothing about a guess. Secrets are read on every request rather than kept in a field, so a new value counts without a deploy.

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

`api/events` is a server-sent event stream, as `demo-live` does it. Every open stream has a bounded queue (64, the oldest dropped first); a post drops its boards into every queue and is done, so a slow browser never holds a station up. Each board is an event of type `board` with the same JSON as a row of the list. A comment every 20 seconds keeps proxies from closing a quiet stream.

The page never asks on a timer. It loads when it opens or a filter changes, adds boards from the stream, and reloads the list and the tiles once when a dropped stream comes back -- so a board that arrived while it was away is not missed. A stream that is refused (the view key changed) sends the page back to the key prompt.

## Self-check at start

Every read the results page makes needs the view key, so a query the database could not run would first appear as a broken page for somebody who opened it. `BoardStore.SelfCheckAsync` asks each of them once as the lambda starts, writes nothing, and logs `results queries: ok` -- or the exception.

## The pages

Plain HTML, one stylesheet and one module script, light and dark. The product pages are written by hand from the station's tables (`programs/<product>/<product>.yaml` in ngine): **when a table's limits, sequence or calibrations change, `products.html` changes with it.** No hardware serials are published -- the instruments are named by kind.

Every page carries `noindex`: this is an internal tool, not something to be found. The foot of every page carries the platform's "Made with GenHTTP Lambda" line, with `rel="nofollow"`.

## The station side

For context: stations publish with ngwart's `Publish RESULTS` verb, after SAVEDATA in every product's table. The POST runs on a thread of its own and the step waits at most three seconds -- DNS included -- and any failure is a warning in the station's log, never a failed board. The station key comes from the station's environment (`NGWART_RESULTS_KEY`), never from the table, which is in git.
