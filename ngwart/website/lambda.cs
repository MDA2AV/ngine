// ngwart -- what the end-of-line test station does, and what it has measured.
//
//   ./  products.html  results.html   the pages in resources/web/
//
//   POST station/results              one board on the fixture, from a station
//
//   GET  api/summary                  per product: boards, passed, today, last;
//                                     and which tests fail most
//   GET  api/units/?product=&result=&search=&simulated=&before=
//                                     the newest boards, filtered, a page each
//   GET  api/units/{id}               one board and every point it measured
//   GET  api/events                   boards as they arrive (server-sent events)
//
// No keys, by the owner's choice: anybody with the address reads the results,
// and a station posts without one. What bounds a careless post -- or a hostile
// one -- is in Boards.cs (what a post may hold) and Store.cs (how many boards
// are kept).
//
// The files:
//
//   lambda.cs               this one: the wiring, and bringing the database up to date
//   Boards.cs               what a station sends, checked before anything is kept
//   Store.cs                the boards in the database, through Entity Framework Core
//   Feed.cs                 everybody watching results.html, told about each new board
//   resources/migrations/   the SQL that makes the tables, applied once by Evolve
//   resources/web/          the pages, their script and their look
//   docs/, tests/           what it is for and why, and how it is tested

// every version reads the same database, so each brings it up to the schema it
// expects first; Evolve applies what is new in resources/migrations/, once each
await using (var connection = await Database.GetConnectionAsync())
{
    var evolve = new Evolve(connection, message => Console.WriteLine(message))
    {
        Locations = [Resources.Root + "migrations"],
        IsEraseDisabled = true
    };

    evolve.Migrate();
}

var store = new BoardStore(limit: 25_000);

// ask every question the results page asks once, now, so a query the database
// cannot run shows in the log rather than as a broken page
Console.WriteLine(await store.SelfCheckAsync());

var feed = new Feed();

var station = Inline.Create()
                    .Post("results", (Upload upload) => Boards.AcceptAsync(upload, store, feed));

/*
 * Boards as they arrive: one long response per browser, written to whenever a
 * station posts. A comment every 20 seconds keeps proxies from closing a
 * stream that looks idle, and tells us when the browser has gone.
 */
var events = EventSource.Create()
                        .Generator(async connection =>
                        {
                            using var listener = feed.Listen();

                            // a word at once, so the page knows it is live now rather
                            // than when the first board or keep-alive arrives
                            if (!await connection.CommentAsync("connected"))
                            {
                                return;
                            }

                            while (connection.Connected)
                            {
                                var board = await listener.NextAsync(TimeSpan.FromSeconds(20));

                                var sent = board == null
                                         ? await connection.CommentAsync("still here")
                                         : await connection.DataAsync(board, "board");

                                if (!sent)
                                {
                                    break;
                                }
                            }
                        });

var api = Layout.Create()
                .Add(Inline.Create().Get("summary", (bool simulated = false) => store.SummaryAsync(simulated)))
                .AddService("units", new Units(store))
                .Add("events", events);

return Layout.Create()
             .Add("station", station)
             .Add("api", api)
             // last, so that it only answers what nothing above did
             .Add(Resources.App("web"));
