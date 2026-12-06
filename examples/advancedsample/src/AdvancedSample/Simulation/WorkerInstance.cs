namespace AdvancedSample.Simulation;

/// <summary>Where an instance is in its life.</summary>
internal enum WorkerLifecycle
{
    /// <summary>Added by a scale-out and warming up; takes no work before <see cref="WorkerInstance.ReadyAt"/>.</summary>
    Starting,

    /// <summary>Serving.</summary>
    Ready,

    /// <summary>Chosen by a scale-in: finishes its message, takes no new one, then leaves.</summary>
    Draining,
}

/// <summary>What an instance is doing, as the HUD shows it.</summary>
public enum InstanceState
{
    /// <summary>Warming up.</summary>
    Starting,

    /// <summary>Ready and waiting for a message.</summary>
    Idle,

    /// <summary>Working on a message.</summary>
    Busy,

    /// <summary>Working on a message whose earlier attempt failed.</summary>
    Retrying,

    /// <summary>Finishing up before removal.</summary>
    Draining,
}

/// <summary>The message an instance is working on.</summary>
internal sealed class WorkItem(PaymentMessage message, double startedAt)
{
    public PaymentMessage Message { get; } = message;

    /// <summary>When the consume started (for the stage's processing time).</summary>
    public double StartedAt { get; } = startedAt;

    /// <summary>Attempts made so far, the current one included.</summary>
    public int Attempt { get; set; }

    /// <summary>Whether an attempt failed and the instance is backing off or trying again.</summary>
    public bool Retrying { get; set; }
}

/// <summary>One worker of a pool. It handles one message at a time.</summary>
internal sealed class WorkerInstance(string id, int ordinal, double readyAt, WorkerLifecycle lifecycle)
{
    /// <summary>Node id: <c>{prefix}-{ordinal}</c>.</summary>
    public string Id { get; } = id;

    /// <summary>Position in the pool's history, from 1; never reused.</summary>
    public int Ordinal { get; } = ordinal;

    /// <summary>End of the warm-up.</summary>
    public double ReadyAt { get; } = readyAt;

    public WorkerLifecycle Lifecycle { get; set; } = lifecycle;

    /// <summary>The message in hand, if any.</summary>
    public WorkItem? Work { get; set; }

    /// <summary>When the last particle it sent or received lands; removal waits for it.</summary>
    public double LastHopEnd { get; private set; }

    /// <summary>Ready, idle and past its warm-up.</summary>
    public bool CanTakeWork(double now) => Lifecycle == WorkerLifecycle.Ready && Work is null && now >= ReadyAt;

    /// <summary>Records a particle to or from this instance that lands at <paramref name="hopEnd"/>.</summary>
    public void Touch(double hopEnd) => LastHopEnd = Math.Max(LastHopEnd, SimTime.Round(hopEnd));

    public InstanceState State => Lifecycle switch
    {
        WorkerLifecycle.Starting => InstanceState.Starting,
        WorkerLifecycle.Draining => InstanceState.Draining,
        _ when Work is null => InstanceState.Idle,
        _ when Work.Retrying => InstanceState.Retrying,
        _ => InstanceState.Busy,
    };
}
