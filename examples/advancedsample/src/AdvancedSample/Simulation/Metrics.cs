namespace AdvancedSample.Simulation;

/// <summary>Event counts in one-second buckets over the last minute.</summary>
internal sealed class RateSeries
{
    /// <summary>Completed seconds kept.</summary>
    public const int Seconds = 60;

    // One extra slot holds the second in progress.
    private readonly long[] _second = Enumerable.Repeat(-1L, Seconds + 1).ToArray();
    private readonly int[] _count = new int[Seconds + 1];

    /// <summary>Events counted since the start.</summary>
    public long Total { get; private set; }

    /// <summary>Counts one event at <paramref name="t"/>.</summary>
    public void Add(double t)
    {
        Total++;
        var s = SecondOf(t);
        var i = (int)(s % _count.Length);
        if (_second[i] != s)
        {
            _second[i] = s;
            _count[i] = 0;
        }
        _count[i]++;
    }

    /// <summary>Counts of the last <see cref="Seconds"/> completed seconds before <paramref name="now"/>, oldest first.</summary>
    public int[] LastMinute(double now)
    {
        var current = SecondOf(now);
        return [.. Enumerable.Range(0, Seconds).Select(k => CountAt(current - Seconds + k))];
    }

    /// <summary>Average per second over the last <paramref name="seconds"/> completed seconds.</summary>
    public double PerSecond(double now, int seconds = 5)
    {
        var current = SecondOf(now);
        var total = 0;
        for (var k = 1; k <= seconds; k++) total += CountAt(current - k);
        return (double)total / seconds;
    }

    /// <summary>Total over the last minute of completed seconds.</summary>
    public int LastMinuteTotal(double now) => LastMinute(now).Sum();

    private int CountAt(long second)
    {
        if (second < 0) return 0;
        var i = (int)(second % _count.Length);
        return _second[i] == second ? _count[i] : 0;
    }

    private static long SecondOf(double t) => (long)Math.Floor(t / SimTime.Second);
}

/// <summary>The latest samples of a duration, for percentiles.</summary>
internal sealed class SampleWindow(int capacity = 512)
{
    private readonly double[] _samples = new double[capacity];
    private int _count;
    private int _next;

    public void Add(double value)
    {
        _samples[_next] = value;
        _next = (_next + 1) % _samples.Length;
        _count = Math.Min(_count + 1, _samples.Length);
    }

    /// <summary>The nearest-rank percentile <paramref name="q"/> (0–1), or null before the first sample.</summary>
    public double? Percentile(double q)
    {
        if (_count == 0) return null;
        var sorted = _samples[.._count];
        Array.Sort(sorted);
        var rank = (int)Math.Ceiling(q * _count) - 1;
        return SimTime.Round(sorted[Math.Clamp(rank, 0, _count - 1)]);
    }
}

/// <summary>
/// The HUD's activity log: the latest entries, newest last. Repeats of the same exception with the
/// same outcome (retried or dead-lettered) in a stage within two seconds fold into one entry with a count.
/// </summary>
internal sealed class EventLog
{
    private const int Capacity = 200;
    private const double CoalesceMs = 2000;

    private readonly Queue<Entry> _entries = new();
    private readonly Dictionary<(string Stage, string Error, EventSeverity Severity), Entry> _latestByError = [];

    public void Add(double t, EventSeverity severity, string message) => Append(new Entry(t, severity, message, null, null));

    /// <summary>Logs an exception raised in <paramref name="stage"/>, folding repeats.</summary>
    public void Exception(double t, string stage, string error, EventSeverity severity, string message)
    {
        if (_latestByError.TryGetValue((stage, error, severity), out var open) && t - open.T < CoalesceMs)
        {
            open.Count++;
            return;
        }
        var entry = new Entry(t, severity, message, stage, error);
        _latestByError[(stage, error, severity)] = entry;
        Append(entry);
    }

    public IReadOnlyList<EventLogEntry> Snapshot() =>
        [.. _entries.Select(e => new EventLogEntry(e.T, e.Severity, e.Message, e.Count, e.Stage, e.Error))];

    private void Append(Entry entry)
    {
        _entries.Enqueue(entry);
        if (_entries.Count > Capacity) _entries.Dequeue();
    }

    private sealed class Entry(double t, EventSeverity severity, string message, string? stage, string? error)
    {
        public double T { get; } = t;
        public EventSeverity Severity { get; } = severity;
        public string Message { get; } = message;
        public string? Stage { get; } = stage;
        public string? Error { get; } = error;
        public int Count { get; set; } = 1;
    }
}

/// <summary>Per-stage counters and timings.</summary>
internal sealed class StageMetrics
{
    /// <summary>Messages consumed.</summary>
    public RateSeries In { get; } = new();

    /// <summary>Messages published onward (or committed, for the last stage).</summary>
    public RateSeries Out { get; } = new();

    /// <summary>Failed attempts.</summary>
    public RateSeries Errors { get; } = new();

    /// <summary>Retry loops started.</summary>
    public RateSeries Retries { get; } = new();

    /// <summary>Messages sent to the DLQ.</summary>
    public RateSeries DeadLettered { get; } = new();

    /// <summary>Consume start to publish, for messages that made it.</summary>
    public SampleWindow Processing { get; } = new();

    /// <summary>Call start to reply (or timeout).</summary>
    public SampleWindow DependencyLatency { get; } = new();
}

/// <summary>Everything the HUD charts: pipeline counters, per-stage metrics, the log and the latest payments.</summary>
internal sealed class PipelineMetrics(IEnumerable<string> stageIds)
{
    private const int RecentPaymentCount = 8;
    private readonly Queue<Payment> _recentPayments = new();

    public RateSeries Received { get; } = new();

    public RateSeries Written { get; } = new();

    public RateSeries DeadLettered { get; } = new();

    /// <summary>Pipeline entry (feed or replay) to ledger commit.</summary>
    public SampleWindow EndToEnd { get; } = new();

    public IReadOnlyDictionary<string, StageMetrics> Stages { get; } = stageIds.ToDictionary(id => id, _ => new StageMetrics());

    public EventLog Log { get; } = new();

    /// <summary>The latest payments from the feed, newest first.</summary>
    public IReadOnlyList<Payment> RecentPayments => [.. _recentPayments.Reverse()];

    public void PaymentReceived(Payment payment, double t)
    {
        Received.Add(t);
        _recentPayments.Enqueue(payment);
        if (_recentPayments.Count > RecentPaymentCount) _recentPayments.Dequeue();
    }
}
