// The boards, kept in the lambda's database: two tables the migration in
// resources/migrations/ makes, read and written through Entity Framework Core.
//
//   boards         one row per unit a station tested: its verdict, serial,
//                  product, station and the first test it failed
//   measurements   one row per point it judged, with the value and the limits
//
// - A context per call, on a connection of its own, disposed of when done.
// - Times are ISO 8601 text in UTC and fixed width, kept as text: they sort
//   and compare as text does, so the newest-first list, the paging cursor and
//   the summary's last board all work on the column as it is.
// - The site keeps the newest `limit` boards, the oldest going first, so the
//   database never outgrows its room. The station's own files keep everything.

public sealed class Board
{
    public string Id { get; set; }

    public string Post { get; set; }

    public int Uut { get; set; }

    public string Serial { get; set; } = "";

    public bool Passed { get; set; }

    public string Failed { get; set; } = "";

    public int Points { get; set; }

    public string Program { get; set; }

    public string Product { get; set; }

    public string Station { get; set; } = "";

    public string Operator { get; set; } = "";

    public bool Simulated { get; set; }

    /// <summary>When the station finished the board, by its own clock.</summary>
    public string Tested { get; set; }

    /// <summary>When the site took it in, by the site's clock: the order of the list.</summary>
    public string Received { get; set; }
}

public sealed class Measurement
{
    public string Board { get; set; }

    public int Seq { get; set; }

    public string Name { get; set; }

    public string Result { get; set; }

    public string Measured { get; set; } = "";

    public string Low { get; set; } = "";

    public string High { get; set; } = "";
}

/// <summary>A board in the list, and in the live stream.</summary>
public record BoardRow(string Id, string Product, string Program, string Station, int Uut, string Serial,
                       bool Passed, string Failed, int Points, bool Simulated, string Tested, string Received);

public record PointRow(string Name, string Result, string Measured, string Low, string High);

public record BoardDetail(BoardRow Board, string Operator, List<PointRow> Points);

/// <summary>A page of the list, and where the next one starts -- null at the end.</summary>
public record BoardPage(List<BoardRow> Boards, string Next);

public record ProductSummary(string Product, int Boards, int Passed, int Today, string Last);

public record FailureCount(string Product, string Test, int Boards);

public record Summary(List<ProductSummary> Products, List<FailureCount> Failures);

public sealed class BoardContext(DbConnection connection) : DbContext
{
    public DbSet<Board> Boards => Set<Board>();

    public DbSet<Measurement> Measurements => Set<Measurement>();

    protected override void OnConfiguring(DbContextOptionsBuilder options)
        => options.UseDatabase(connection);

    // the tables are the migration's; this says how to read them
    protected override void OnModelCreating(ModelBuilder model)
    {
        var board = model.Entity<Board>().ToTable("boards");

        board.Property(b => b.Passed).HasConversion<int>();
        board.Property(b => b.Simulated).HasConversion<int>();

        model.Entity<Measurement>().ToTable("measurements").HasKey(m => new { m.Board, m.Seq });
    }
}

public sealed class BoardStore(int limit)
{
    private const int PageSize = 50;

    /// <summary>Keeps a post. False when it was here already, and nothing is written.</summary>
    public async ValueTask<bool> AddAsync(List<(Board Board, List<Measurement> Points)> boards)
    {
        await using var db = new BoardContext(await Database.GetConnectionAsync());

        // all of it or none of it, and the check for a repeat inside the same
        // transaction, so two copies arriving at once cannot both be kept
        await using var transaction = await db.Database.BeginTransactionAsync();

        var post = boards[0].Board.Post;

        if (await db.Boards.AnyAsync(b => b.Post == post))
        {
            return false;
        }

        foreach (var (board, points) in boards)
        {
            db.Boards.Add(board);
            db.Measurements.AddRange(points);
        }

        await db.SaveChangesAsync();

        // the oldest go once there are too many: their points first, then them
        var excess = await db.Boards.CountAsync() - limit;

        if (excess > 0)
        {
            var oldest = await db.Boards.OrderBy(b => b.Received).ThenBy(b => b.Id).Take(excess).Select(b => b.Id).ToListAsync();

            await db.Measurements.Where(m => oldest.Contains(m.Board)).ExecuteDeleteAsync();
            await db.Boards.Where(b => oldest.Contains(b.Id)).ExecuteDeleteAsync();
        }

        await transaction.CommitAsync();

        return true;
    }

    /// <summary>The newest boards first, filtered; a page at a time.</summary>
    public async ValueTask<BoardPage> ListAsync(string product, string result, string search, bool simulated, string before)
    {
        await using var db = new BoardContext(await Database.GetConnectionAsync());

        var boards = db.Boards.AsNoTracking();

        if (!simulated)
        {
            boards = boards.Where(b => !b.Simulated);
        }

        if (!string.IsNullOrWhiteSpace(product))
        {
            boards = boards.Where(b => b.Product == product);
        }

        if (result == "pass")
        {
            boards = boards.Where(b => b.Passed);
        }
        else if (result == "fail")
        {
            boards = boards.Where(b => !b.Passed);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            // a search for "SN_1" looks for "SN_1": % and _ are taken as they are
            var term = "%" + search.Trim().ToLowerInvariant().Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";

            boards = boards.Where(b => EF.Functions.Like(b.Serial.ToLower(), term, "\\")
                                    || EF.Functions.Like(b.Failed.ToLower(), term, "\\")
                                    || EF.Functions.Like(b.Station.ToLower(), term, "\\"));
        }

        // the cursor is where the last page ended: its time and its id, since
        // the units of one post share a time and must not be split or lost
        if (!string.IsNullOrEmpty(before) && before.Split('|') is [var time, var id])
        {
            boards = boards.Where(b => string.Compare(b.Received, time) < 0
                                    || (b.Received == time && string.Compare(b.Id, id) < 0));
        }

        var page = await boards.OrderByDescending(b => b.Received)
                               .ThenByDescending(b => b.Id)
                               .Take(PageSize + 1)
                               .ToListAsync();

        var next = page.Count > PageSize ? $"{page[PageSize - 1].Received}|{page[PageSize - 1].Id}" : null;

        return new BoardPage(page.Take(PageSize).Select(Row).ToList(), next);
    }

    public async ValueTask<BoardDetail> FindAsync(string id)
    {
        await using var db = new BoardContext(await Database.GetConnectionAsync());

        var board = await db.Boards.AsNoTracking().FirstOrDefaultAsync(b => b.Id == id);

        if (board == null)
        {
            return null;
        }

        var points = await db.Measurements.AsNoTracking()
                                          .Where(m => m.Board == id)
                                          .OrderBy(m => m.Seq)
                                          .Select(m => new PointRow(m.Name, m.Result, m.Measured, m.Low, m.High))
                                          .ToListAsync();

        return new BoardDetail(Row(board), board.Operator, points);
    }

    /// <summary>Per product: how many boards, how many passed, how many today, the last one; and the tests that fail most.</summary>
    public async ValueTask<Summary> SummaryAsync(bool simulated)
    {
        await using var db = new BoardContext(await Database.GetConnectionAsync());

        var boards = db.Boards.AsNoTracking();

        if (!simulated)
        {
            boards = boards.Where(b => !b.Simulated);
        }

        var today = Boards.Stamp(DateTime.UtcNow.Date, withMilliseconds: true);

        var products = await boards.GroupBy(b => b.Product)
                                   .Select(g => new ProductSummary(g.Key,
                                                                   g.Count(),
                                                                   g.Count(b => b.Passed),
                                                                   g.Count(b => string.Compare(b.Received, today) >= 0),
                                                                   g.Max(b => b.Received)))
                                   .ToListAsync();

        // ordered before it is projected: a query can sort by a count, not by
        // a field of a record it has not made yet
        var failures = await boards.Where(b => !b.Passed && b.Failed != "")
                                   .GroupBy(b => new { b.Product, b.Failed })
                                   .OrderByDescending(g => g.Count())
                                   .Take(40)
                                   .Select(g => new FailureCount(g.Key.Product, g.Key.Failed, g.Count()))
                                   .ToListAsync();

        return new Summary(products.OrderByDescending(p => p.Last).ToList(), failures);
    }

    /// <summary>
    /// Asks every question the results page asks, once, as the lambda starts.
    /// They all sit behind the view key, so a query the database cannot run
    /// would otherwise first show as a broken page for somebody who opened it;
    /// this puts it in the log at once, with nothing written.
    /// </summary>
    public async ValueTask<string> SelfCheckAsync()
    {
        try
        {
            await SummaryAsync(simulated: true);
            await ListAsync("x", "fail", "x_%", simulated: false, before: "9999|z");
            await FindAsync("none");

            return "results queries: ok";
        }
        catch (Exception e)
        {
            return $"results queries: FAILED - {e}";
        }
    }

    internal static BoardRow Row(Board b)
        => new(b.Id, b.Product, b.Program, b.Station, b.Uut, b.Serial, b.Passed, b.Failed, b.Points, b.Simulated, b.Tested, b.Received);
}

/// <summary>The list and one board, as routes.</summary>
public class Units(BoardStore store)
{
    [ResourceMethod]
    [Summary("The newest boards first, filtered; 50 a page, the next starting at `next`.")]
    public ValueTask<BoardPage> List(string product = null, string result = null, string search = null,
                                     bool simulated = false, string before = null)
        => store.ListAsync(product, result, search, simulated, before);

    [ResourceMethod(":id")]
    [Summary("One board and every point it measured.")]
    public async ValueTask<BoardDetail> Get(string id)
        => await store.FindAsync(id) ?? throw new ProviderException(ResponseStatus.NotFound, $"There is no board '{id}'.");
}
