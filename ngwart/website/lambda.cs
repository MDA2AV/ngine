// ngwart -- what the end-of-line test station does, and what it has measured.
//
//   ./  products.html               the pages in resources/web/, open to anybody
//   results.html                    the boards the stations sent; opens with the view key
//
//   POST station/results            one board on the fixture, from a station    X-Station-Key
//   POST view    { "key": "..." }   opens the results in this browser (a cookie)
//   POST leave                      closes them again
//
//   GET  api/summary                per product: boards, passed, today, last;  \
//                                   and which tests fail most                  |
//   GET  api/units/?product=&result=&search=&simulated=&before=                |  the view
//                                   the newest boards, filtered, a page each   |  cookie
//   GET  api/units/{id}             one board and every point it measured      |
//   GET  api/events                 boards as they arrive (server-sent events) /
//
// Two secrets, entered by the owner under Secrets in the editor:
//
//   STATION_KEY   what a station sends in X-Station-Key; nothing is taken in without it
//   VIEW_KEY      what a person types to open results.html; nothing is shown without it
//
// The files:
//
//   lambda.cs               this one: the wiring, and bringing the database up to date
//   Keys.cs                 the two keys, and the cookie the view key opens
//   Boards.cs               what a station sends, checked before anything is kept
//   Store.cs                the boards in the database, through Entity Framework Core
//   Feed.cs                 everybody watching results.html, told about each new board
//   resources/migrations/   the SQL that makes the tables, applied once by Evolve
//   resources/web/          the pages, their script and their look
//   docs/, tests/           what it is for and why, and how it is tested

using GenHTTP.Api.Content.Authentication;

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

// every read the results page makes sits behind the view key; ask them once
// now, so a query the database cannot run shows in the log rather than on a page
Console.WriteLine(await store.SelfCheckAsync());

var feed = new Feed();

/*
 * Stations. One route, behind the station key: the header is checked by the
 * authentication concern in front of the route, because a route that takes a
 * body has its headers released before it runs.
 */
var station = Inline.Create()
                    .Post("results", (Upload upload) => Boards.AcceptAsync(upload, store, feed))
                    .Authentication(ApiKeyAuthentication.Create()
                                                        .WithHeader("X-Station-Key")
                                                        .Authenticator(async (_, key) => await Keys.StationAsync(key)));

/*
 * Boards as they arrive: one long response per browser, written to whenever a
 * station posts. A comment every 20 seconds keeps proxies from closing a
 * stream that looks idle, and tells us when the browser has gone.
 */
var events = EventSource.Create()
                        .Generator(async connection =>
                        {
                            using var listener = feed.Listen();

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

/*
 * Everything a person reads about the boards, behind the view cookie. The
 * cookie is set at the root (see Keys.cs), so it reaches api/ and the stream
 * below it alike.
 */
var api = Layout.Create()
                .Add(Inline.Create().Get("summary", (bool simulated = false) => store.SummaryAsync(simulated)))
                .AddService("units", new Units(store))
                .Add("events", events)
                .Authentication(ApiKeyAuthentication.Create()
                                                    .WithCookie(Keys.Cookie)
                                                    .Authenticator(async (_, token) => await Keys.ViewerAsync(token)));

/*
 * At the root rather than below a folder: a cookie set without a path belongs
 * to the folder of the address that set it, and "view" covers the whole site
 * -- at the root of its address or below a feature's preview alike.
 */
var viewing = Inline.Create()
                    .Post("view", (Opening opening, IRequest request) => Keys.OpenAsync(opening, request))
                    .Post("leave", (IRequest request) => Keys.Close(request));

return Layout.Create()
             .Add("station", station)
             .Add("api", api)
             .Add(viewing)
             // last, so that it only answers what nothing above did
             .Add(Resources.App("web"));
