// Everybody watching results.html, and the boards they are told about.
//
// Every open stream gets a Listener: a small queue the feed drops new boards
// into and the stream takes them out of. A station's post never waits on a
// slow browser -- it puts the board into every queue and is done, and each
// stream writes at its own pace. A queue that falls behind forgets its oldest:
// the page reloads the list when it reconnects, so nothing is lost for good.

using System.Threading.Channels;

public sealed class Feed
{
    private readonly List<Listener> _listeners = [];

    private readonly object _lock = new();

    public Listener Listen()
    {
        var listener = new Listener(this);

        lock (_lock)
        {
            _listeners.Add(listener);
        }

        return listener;
    }

    internal void Forget(Listener listener)
    {
        lock (_lock)
        {
            _listeners.Remove(listener);
        }
    }

    public void Tell(BoardRow board)
    {
        Listener[] listeners;

        lock (_lock)
        {
            listeners = [.. _listeners];
        }

        foreach (var listener in listeners)
        {
            listener.Post(board);
        }
    }
}

public sealed class Listener(Feed feed) : IDisposable
{
    // a fixture tests at most a few boards a minute; 64 is plenty of slack
    private readonly Channel<BoardRow> _queue = Channel.CreateBounded<BoardRow>(
        new BoundedChannelOptions(64) { FullMode = BoundedChannelFullMode.DropOldest });

    internal void Post(BoardRow board) => _queue.Writer.TryWrite(board);

    /// <summary>The next board, or null when none came for as long as given.</summary>
    public async Task<BoardRow> NextAsync(TimeSpan patience)
    {
        using var timeout = new CancellationTokenSource(patience);

        try
        {
            return await _queue.Reader.ReadAsync(timeout.Token);
        }
        catch (OperationCanceledException)
        {
            return null;
        }
    }

    public void Dispose() => feed.Forget(this);
}
