namespace AdvancedSample.Simulation;

/// <summary>Order of actions due at the same instant.</summary>
internal enum SchedulePhase
{
    /// <summary>Message flow: arrivals, hops, completions.</summary>
    Normal = 0,

    /// <summary>The 1 s housekeeping tick; it sees everything that happened at the same instant.</summary>
    Tick = 1,
}

/// <summary>
/// Discrete-event scheduler: a priority queue of actions keyed by (time, phase, sequence).
/// <see cref="RunUntil"/> runs every action due at or before the target, in key order, so the
/// outcome does not depend on how a caller slices time.
/// </summary>
internal sealed class Scheduler
{
    private readonly PriorityQueue<Action, (double Time, SchedulePhase Phase, long Seq)> _queue = new();
    private long _seq;

    /// <summary>The time of the running action, or the target of the last <see cref="RunUntil"/>.</summary>
    public double Now { get; private set; }

    /// <summary>The grid instant that events emitted now are stamped with.</summary>
    public double EventTime => SimTime.Floor(Now);

    /// <summary>Runs <paramref name="action"/> at <paramref name="time"/> (snapped to the grid).</summary>
    public void At(double time, Action action, SchedulePhase phase = SchedulePhase.Normal)
    {
        var t = SimTime.Round(time);
        if (t < EventTime)
            throw new InvalidOperationException($"Cannot schedule at {t} ms: the clock is already at {Now} ms.");
        _queue.Enqueue(action, (t, phase, _seq++));
    }

    /// <summary>Runs every action due at or before <paramref name="target"/>, then moves the clock there.</summary>
    public void RunUntil(double target)
    {
        while (_queue.TryPeek(out _, out var key) && key.Time <= target)
        {
            var action = _queue.Dequeue();
            Now = Math.Max(Now, key.Time);
            action();
        }
        Now = Math.Max(Now, target);
    }
}
