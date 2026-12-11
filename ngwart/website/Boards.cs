// What a station sends, checked before anything is kept.
//
// One post is one board on the fixture: up to sixteen units -- a fixture tests
// one, two or four at a time -- each with its verdict, its serial when the
// table scanned one, and every point it judged, with the value and the limits
// it was judged against. The station names the post, so a post that arrives
// twice is kept once.
//
// Everything is checked and bounded, because a station is a program and a
// program can be wrong: what does not fit is refused with 400 and the reason,
// which the station writes to its log.

using System.Text.RegularExpressions;

public record PointUpload(string Name, string Result, string Measured, string Low, string High);

public record UnitUpload(int Uut, string Serial, bool Passed, List<PointUpload> Points);

public record Upload(string Id, string Program, string Product, string Station, string Operator,
                     bool Simulated, string Tested, List<UnitUpload> Units);

/// <summary>What a station is told: what was kept, and whether it had been already.</summary>
public record Accepted(string Id, int Units, bool Repeated);

public static class Boards
{
    private const int MaxUnits = 16;

    private const int MaxPoints = 2000;

    private const int MaxText = 64;

    private static readonly Regex PostId = new("^[A-Za-z0-9_-]{8,64}$");

    private static readonly HashSet<string> Results = ["PASS", "FAIL", "RETRY", "IRR"];

    public static async ValueTask<Result<Accepted>> AcceptAsync(Upload upload, BoardStore store, Feed feed)
    {
        var boards = Check(upload);

        var added = await store.AddAsync(boards);

        if (added)
        {
            foreach (var (board, _) in boards)
            {
                feed.Tell(BoardStore.Row(board));
            }
        }

        // 201 for something new, 200 for a post that was here already
        return new Result<Accepted>(new Accepted(upload.Id, boards.Count, !added))
                  .Status(added ? ResponseStatus.Created : ResponseStatus.Ok);
    }

    /// <summary>The post as rows for the tables, or 400 with what is wrong.</summary>
    internal static List<(Board Board, List<Measurement> Points)> Check(Upload upload)
    {
        if (upload == null)
        {
            throw Refuse("Send the board as JSON.");
        }

        if (upload.Id == null || !PostId.IsMatch(upload.Id))
        {
            throw Refuse("id is 8 to 64 letters, digits, dashes or underscores.");
        }

        var program = Text(upload.Program, "program", required: true);
        var product = Text(upload.Product, "product");
        var station = Text(upload.Station, "station");
        var operatorName = Text(upload.Operator, "operator");

        var units = upload.Units ?? [];

        if (units.Count is 0 or > MaxUnits)
        {
            throw Refuse($"A board has 1 to {MaxUnits} units.");
        }

        if (units.Any(u => u == null) || units.Select(u => u.Uut).Distinct().Count() != units.Count)
        {
            throw Refuse("Each unit is sent once.");
        }

        var received = Stamp(DateTime.UtcNow, withMilliseconds: true);
        var tested = Tested(upload.Tested) ?? received[..19] + "Z";

        var rows = new List<(Board, List<Measurement>)>();

        foreach (var unit in units)
        {
            if (unit.Uut is < 0 or >= MaxUnits)
            {
                throw Refuse($"uut is 0 to {MaxUnits - 1}.");
            }

            var points = unit.Points ?? [];

            if (points.Count > MaxPoints)
            {
                throw Refuse($"A unit has at most {MaxPoints} points.");
            }

            var id = $"{upload.Id}-{unit.Uut}";

            var measurements = points.Select((point, seq) => new Measurement
            {
                Board = id,
                Seq = seq,
                Name = Text(point?.Name, "name", required: true),
                Result = Verdict(point?.Result),
                Measured = Text(point?.Measured, "measured"),
                Low = Text(point?.Low, "low"),
                High = Text(point?.High, "high")
            }).ToList();

            // a unit with a failed point never shows as passed, whatever it says
            var failed = measurements.FirstOrDefault(m => m.Result == "FAIL")?.Name ?? "";

            rows.Add((new Board
            {
                Id = id,
                Post = upload.Id,
                Uut = unit.Uut,
                Serial = Text(unit.Serial, "serial"),
                Passed = unit.Passed && failed.Length == 0 && measurements.Count > 0,
                Failed = failed,
                Points = measurements.Count,
                Program = program,
                Product = product.Length > 0 ? product : program,
                Station = station,
                Operator = operatorName,
                Simulated = upload.Simulated,
                Tested = tested,
                Received = received
            }, measurements));
        }

        return rows;
    }

    private static string Text(string value, string field, bool required = false)
    {
        var text = (value ?? "").Trim();

        if (required && text.Length == 0)
        {
            throw Refuse($"{field} is needed.");
        }

        if (text.Length > MaxText)
        {
            throw Refuse($"{field} has at most {MaxText} characters.");
        }

        return text;
    }

    private static string Verdict(string value)
    {
        var result = (value ?? "").Trim().ToUpperInvariant();

        return Results.Contains(result) ? result : throw Refuse("result is PASS, FAIL, RETRY or IRR.");
    }

    /// <summary>The station's time as UTC text, or null where it sent none it could mean.</summary>
    private static string Tested(string value)
    {
        if (string.IsNullOrWhiteSpace(value) ||
            !DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var time))
        {
            return null;
        }

        return Stamp(time.UtcDateTime, withMilliseconds: false);
    }

    /// <summary>ISO 8601 in UTC, fixed width, so text order is time order.</summary>
    internal static string Stamp(DateTime utc, bool withMilliseconds)
        => utc.ToString(withMilliseconds ? "yyyy-MM-dd'T'HH:mm:ss.fff'Z'" : "yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);

    private static ProviderException Refuse(string why) => new(ResponseStatus.BadRequest, why);
}
