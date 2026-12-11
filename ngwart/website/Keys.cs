// The two keys, and the cookie the view key opens.
//
// Both are secrets the owner enters under Secrets in the editor; the code
// reads them by name, on every request, so a new value counts at once. Without
// a value nothing is let in: a station is refused, and so is a browser. The
// results are production data -- serial numbers and measurements of customer
// boards -- so the site is closed until somebody chooses to open it.
//
//   STATION_KEY   sent by a station in X-Station-Key with every board
//   VIEW_KEY      typed once into results.html; the browser then holds a cookie
//
// The cookie does not carry the key. It carries an HMAC of a fixed text keyed
// with it, so a copied cookie does not reveal the key, and changing VIEW_KEY
// closes every browser that was open. HttpOnly: no script can read it. SameSite
// Strict: no other site can make the browser send it.
//
// Keys are compared through their hashes in constant time, so how long an
// answer takes says nothing about how close a guess was.

using System.Security.Cryptography;

using GenHTTP.Api.Content.Authentication;

/// <summary>What results.html sends to open the results.</summary>
public record Opening(string Key);

/// <summary>What it gets back: the cookie travels beside it.</summary>
public record Opened(bool Open);

/// <summary>A station that sent the right key.</summary>
public sealed class Station : IUser
{
    public string DisplayName => "station";
}

/// <summary>A browser that opened the results.</summary>
public sealed class Viewer : IUser
{
    public string DisplayName => "viewer";
}

public static class Keys
{
    public const string Cookie = "view";

    private const string StationSecret = "STATION_KEY";

    private const string ViewSecret = "VIEW_KEY";

    private static readonly TimeSpan Lifetime = TimeSpan.FromDays(30);

    /// <summary>The station, or null -- which the authentication concern refuses.</summary>
    public static async ValueTask<IUser> StationAsync(string key)
    {
        var secret = await ReadAsync(StationSecret);

        return secret != null && Same(key, secret) ? new Station() : null;
    }

    /// <summary>Checks the view key and hands the browser its cookie.</summary>
    public static async ValueTask<Result<Opened>> OpenAsync(Opening opening, IRequest request)
    {
        var secret = await ReadAsync(ViewSecret)
                  ?? throw new ProviderException(ResponseStatus.ServiceUnavailable, "The results are closed: VIEW_KEY has not been set yet.");

        if (!Same(opening?.Key, secret))
        {
            throw new ProviderException(ResponseStatus.Unauthorized, "That is not the view key.");
        }

        return new Result<Opened>(new Opened(true)).Cookie(Cookie, Token(secret), Options(request));
    }

    /// <summary>An empty answer that tells the browser to forget the cookie.</summary>
    public static IResponseBuilder Close(IRequest request)
        => request.Respond()
                  .Status(ResponseStatus.NoContent)
                  .Cookie(Cookie, "", Options(request, expire: true));

    /// <summary>A viewer, when the cookie was made from the view key as it is now.</summary>
    public static async ValueTask<IUser> ViewerAsync(string token)
    {
        var secret = await ReadAsync(ViewSecret);

        return secret != null && !string.IsNullOrEmpty(token) && Same(token, Token(secret)) ? new Viewer() : null;
    }

    /// <summary>A secret's value, or null where it is not set -- or set to nothing.</summary>
    private static async ValueTask<string> ReadAsync(string name)
    {
        if (!await Secret.ExistsAsync(name))
        {
            return null;
        }

        var value = (await Secret.ReadAsync(name))?.Trim();

        return string.IsNullOrEmpty(value) ? null : value;
    }

    private static string Token(string key)
        => Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(key), Encoding.UTF8.GetBytes("ngwart results")));

    private static bool Same(string given, string expected)
        => CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(given ?? "")),
                                                   SHA256.HashData(Encoding.UTF8.GetBytes(expected ?? "")));

    private static CookieOptions Options(IRequest request, bool expire = false) => new()
    {
        HttpOnly = true,
        SameSite = SameSite.Strict,
        Secure = request.Client.Protocol == ClientProtocol.Https,
        MaxAge = expire ? TimeSpan.Zero : Lifetime
    };
}
