using System.Text.Json.Nodes;

namespace AdvancedSample.Simulation;

/// <summary>
/// A deterministic discrete-event simulation of the payments pipeline that produces the systemviz
/// event stream. The same scene, options and commands at the same sim times always give the same
/// events, however the caller slices time. Commands take effect at <see cref="Now"/> (on the
/// 0.1 ms grid). Not thread-safe: drive it from a single thread.
/// </summary>
public sealed class PipelineSimulation
{
    private readonly PipelineScene _scene;
    private readonly SimulationContext _ctx;
    private readonly List<MessageQueue> _queues;
    private readonly Dictionary<string, ExternalDependency> _dependencies;
    private readonly List<Stage> _stages;
    private readonly PaymentFeed _feed;
    /// <summary>One per stage, in stage order: the stage's DLQ and the way back into its input queue.</summary>
    private readonly List<DlqRedrive> _redrives;
    private readonly Autopilot _autopilot;
    private readonly List<string> _activeChaos = [];
    private string? _autopilotChaos;
    private long _purged;

    /// <summary>Builds the pipeline at t = 0: empty queues and each pool at its minimum, ready.</summary>
    /// <exception cref="InvalidOperationException">The options do not fit the scene.</exception>
    public PipelineSimulation(PipelineScene scene, SimulationOptions options)
    {
        ArgumentNullException.ThrowIfNull(scene);
        ArgumentNullException.ThrowIfNull(options);
        var errors = options.Validate(scene.Topology);
        if (errors.Count > 0)
            throw new InvalidOperationException("Invalid simulation options:" + Environment.NewLine + string.Join(Environment.NewLine, errors.Select(e => "  - " + e)));

        var topology = scene.Topology;
        _scene = scene;
        _ctx = new SimulationContext(options, topology);
        _queues = [.. topology.Queues.Select(id => new MessageQueue(id, _ctx.Scheduler, options.Timing.DeliverySlackMs))];
        var queues = _queues.ToDictionary(q => q.Id);
        _dependencies = topology.Stages
            .DistinctBy(s => s.Dependency)
            .ToDictionary(s => s.Dependency, s => new ExternalDependency(
                s.Dependency, s.DependencyLabel, options.DependencyFor(s.Dependency), options.Timing, _ctx.Fx, _ctx.Random($"dependency:{s.Dependency}")));
        _stages = [.. topology.Stages.Select(s => new Stage(_ctx, s, queues[s.Input], s.Output is null ? null : queues[s.Output], queues[s.Dlq], _dependencies[s.Dependency]))];
        _feed = new PaymentFeed(_ctx, queues[topology.Feed.Queue]);
        _redrives = [.. topology.Stages.Select(s => new DlqRedrive(_ctx, queues[s.Dlq], queues[s.Input]))];
        _autopilot = new Autopilot(options.Autopilot, options.Chaos[options.Autopilot.OutagePreset].Label);
        _ctx.Scheduler.At(SimTime.Second, Tick, SchedulePhase.Tick);
    }

    /// <summary>Sim time in milliseconds.</summary>
    public double Now => _ctx.Scheduler.Now;

    /// <summary>Runs every action due at or before <paramref name="simMs"/>.</summary>
    public void AdvanceTo(double simMs)
    {
        if (!double.IsFinite(simMs) || simMs < Now)
            throw new ArgumentOutOfRangeException(nameof(simMs), simMs, $"Sim time only moves forward (now {Now} ms).");
        _ctx.Scheduler.RunUntil(simMs);
    }

    /// <summary>Advances by <paramref name="simMs"/> milliseconds.</summary>
    public void AdvanceBy(double simMs)
    {
        if (!double.IsFinite(simMs) || simMs < 0)
            throw new ArgumentOutOfRangeException(nameof(simMs), simMs, "Advance by a finite, non-negative amount.");
        AdvanceTo(Now + simMs);
    }

    // ---------------------------------------------------------------- commands

    /// <summary>Sets the feed's base rate (payments per second), clamped to 0..MaxRate.</summary>
    public void SetFeedRate(double perSecond)
    {
        if (!double.IsFinite(perSecond)) throw new ArgumentOutOfRangeException(nameof(perSecond), perSecond, "The feed rate must be a finite number.");
        _feed.BaseRate = Math.Clamp(perSecond, 0, _ctx.Options.Feed.MaxRate);
        Log(EventSeverity.Info, FormattableString.Invariant($"Feed rate set to {_feed.BaseRate:0.0}/s"));
    }

    /// <summary>Starts the Black Friday surge now (and turns the autopilot off).</summary>
    public void StartSurge()
    {
        StopAutopilot();
        BeginSurge();
    }

    /// <summary>Switches a chaos preset on or off (and turns the autopilot off).</summary>
    /// <exception cref="ArgumentException">No such preset.</exception>
    public void SetChaos(string preset, bool on)
    {
        if (!_ctx.Options.Chaos.ContainsKey(preset)) throw new ArgumentException($"Unknown chaos preset '{preset}'.", nameof(preset));
        StopAutopilot();
        ApplyChaos(preset, on);
    }

    /// <summary>
    /// Sends every dead letter that has landed back into the queue it failed from: each DLQ replays
    /// its own messages, oldest first, at its own pace.
    /// </summary>
    public void ReplayDlq()
    {
        var count = _redrives.Sum(r => r.Replay());
        Log(EventSeverity.Info, count > 0 ? $"Replaying {count} dead letters into their queues" : "Nothing to replay");
    }

    /// <summary>Removes the dead letters that have landed in every DLQ; ones still in flight land afterwards.</summary>
    public void PurgeDlq()
    {
        var now = _ctx.Now;
        var removed = 0;
        foreach (var redrive in _redrives)
        {
            removed += redrive.Dlq.RemoveArrived(now);
            redrive.Cancel();
            _ctx.Emit(new PrimitiveOpEvent(now, redrive.Dlq.Id, "clear"));
        }
        _purged += removed;
        Log(EventSeverity.Info, $"Purged {removed} dead letters");
    }

    /// <summary>Turns the autopilot on (from its first phase) or off.</summary>
    public void SetAutopilot(bool on)
    {
        if (on == _autopilot.Enabled) return;
        if (!on)
        {
            StopAutopilot();
            return;
        }
        _autopilot.Start(_ctx.Now);
        Log(EventSeverity.Info, $"Autopilot on: {_autopilot.Phase.Name}");
    }

    /// <summary>Records a playback speed change in the stream at <see cref="Now"/> (a <c>sim.speed</c> marker).</summary>
    public void MarkSpeed(double speed, bool paused)
    {
        if (!double.IsFinite(speed) || speed < 0) throw new ArgumentOutOfRangeException(nameof(speed), speed, "The speed must be a finite number >= 0.");
        _ctx.Emit(new SpeedEvent(_ctx.Now, speed, paused));
    }

    // ---------------------------------------------------------------- outputs

    /// <summary>The events emitted since the last call, in emission order (t never decreases).</summary>
    public IReadOnlyList<VizEvent> DrainEvents() => _ctx.DrainEvents();

    /// <summary>The full systemviz model now: base scene, live instances and their edges, pool labels and queue items (in-transit ones included).</summary>
    public JsonObject ComposeScene() => SceneComposer.Compose(_scene.Base, _stages, _queues);

    /// <summary>Where every produced payment is now.</summary>
    public ConservationReport Conservation() => new(
        Produced: _feed.Produced,
        Queued: _queues.Sum(q => (long)q.Count),
        InProcess: _stages.Sum(s => s.InProcess),
        Written: _ctx.Ledger.Rows,
        Purged: _purged);

    /// <summary>An immutable picture of the pipeline for the HUD.</summary>
    public PipelineSnapshot Snapshot()
    {
        var now = _ctx.Now;
        var metrics = _ctx.Metrics;
        var ledger = _ctx.Ledger;
        var totals = new PipelineTotals(
            Received: _feed.Produced,
            ReceivedPerSecond: metrics.Received.PerSecond(now),
            InPipeline: _queues.Where(q => _redrives.All(r => r.Dlq != q)).Sum(q => (long)q.Count) + _stages.Sum(s => s.InProcess),
            InTransit: _queues.Sum(q => q.CountInTransit(now)),
            Written: ledger.Rows,
            WrittenPerSecond: metrics.Written.PerSecond(now),
            DeadLettered: metrics.DeadLettered.Total,
            DlqDepth: _redrives.Sum(r => r.Dlq.CountArrived(now)),
            DlqInTransit: _redrives.Sum(r => r.Dlq.CountInTransit(now)),
            Replayed: _redrives.Sum(r => r.Replayed),
            ReplayPending: _redrives.Sum(r => r.Pending),
            Purged: _purged,
            EndToEndP50Ms: metrics.EndToEnd.Percentile(0.50),
            EndToEndP95Ms: metrics.EndToEnd.Percentile(0.95),
            Instances: _stages.Sum(s => s.Instances.Count));

        return new PipelineSnapshot(
            Now: Now,
            Totals: totals,
            Feed: new FeedSnapshot(_feed.BaseRate, _ctx.Options.Feed.MaxRate, _feed.RateAt(now), _feed.SurgeRemainingSeconds(now)),
            Autopilot: new AutopilotSnapshot(_autopilot.Enabled, _autopilot.Phase.Name, _autopilot.Progress(now), _autopilot.RemainingSeconds(now)),
            Chaos: [.. _ctx.Options.Chaos.Select(c => new ChaosSnapshot(c.Key, c.Value.Label, c.Value.Dependency, _activeChaos.Contains(c.Key)))],
            Stages: [.. _stages.Select(s => StageSnapshotOf(s, now))],
            Throughput: new ThroughputSeries(metrics.Received.LastMinute(now), metrics.Written.LastMinute(now), metrics.DeadLettered.LastMinute(now)),
            Ledger: new LedgerSnapshot(ledger.Rows, ledger.TotalUsd, ledger.Approved, ledger.Review, ledger.Declined, ledger.Latest),
            RecentPayments: metrics.RecentPayments,
            Log: metrics.Log.Snapshot());
    }

    // ---------------------------------------------------------------- internals

    /// <summary>
    /// The 1 s tick: autopilot, FX drift, pool lifecycles and autoscaling (all structural events),
    /// the queue-depth checkpoint, then work for instances that just became ready.
    /// </summary>
    private void Tick()
    {
        var now = _ctx.Now;
        if (_autopilot.Advance(now) is { } phase) EnterPhase(phase);
        _ctx.Fx.Step();
        foreach (var stage in _stages) stage.Tick();
        _ctx.Emit(new CheckpointEvent(now, _queues.ToDictionary(q => q.Id, q => q.CountArrived(now))));
        foreach (var stage in _stages) stage.Dispatch();
        _ctx.Scheduler.At(now + SimTime.Second, Tick, SchedulePhase.Tick);
    }

    private void EnterPhase(AutopilotPhase phase)
    {
        ReleaseAutopilotChaos();
        Log(EventSeverity.Info, $"Autopilot: {phase.Name}");
        if (phase.Surge) BeginSurge();
        if (phase.Chaos is { } preset && !_activeChaos.Contains(preset))
        {
            ApplyChaos(preset, true);
            _autopilotChaos = preset;
        }
    }

    private void StopAutopilot()
    {
        if (!_autopilot.Enabled) return;
        _autopilot.Stop();
        ReleaseAutopilotChaos();
        Log(EventSeverity.Info, "Autopilot off");
    }

    // The autopilot switches off only the chaos it switched on.
    private void ReleaseAutopilotChaos()
    {
        if (_autopilotChaos is { } preset) ApplyChaos(preset, false);
        _autopilotChaos = null;
    }

    private void BeginSurge()
    {
        var feed = _ctx.Options.Feed;
        _feed.StartSurge(_ctx.Now);
        Log(EventSeverity.Info, FormattableString.Invariant($"Black Friday surge: up to +{feed.SurgeExtraRate:0.#}/s for {feed.SurgeSeconds:0.#} s"));
    }

    private void ApplyChaos(string preset, bool on)
    {
        if (on == _activeChaos.Contains(preset)) return;
        var options = _ctx.Options.Chaos[preset];
        _dependencies[options.Dependency].SetChaos(options, on);
        if (on) _activeChaos.Add(preset);
        else _activeChaos.Remove(preset);
        Log(on ? EventSeverity.Warning : EventSeverity.Info, $"Chaos {(on ? "on" : "off")}: {options.Label}");
    }

    private void Log(EventSeverity severity, string message) => _ctx.Metrics.Log.Add(_ctx.Now, severity, message);

    private static StageSnapshot StageSnapshotOf(Stage stage, double now)
    {
        var m = stage.Metrics;
        var t = stage.Topology;
        var finished = m.Out.LastMinuteTotal(now);
        var dead = m.DeadLettered.LastMinuteTotal(now);
        return new StageSnapshot(
            t.Id, t.Label, t.App, t.Pool, t.Input, t.Output,
            QueueDepth: stage.Input.CountArrived(now),
            QueueInTransit: stage.Input.CountInTransit(now),
            Backlog: stage.Input.Count,
            Threshold: stage.Options.TargetPerInstance * stage.Active,
            Active: stage.Active,
            Desired: stage.Desired,
            Min: stage.Options.MinInstances,
            Max: stage.Options.MaxInstances,
            Instances: [.. stage.Instances.Select(w => new InstanceSnapshot(w.Id, w.Ordinal, w.State))],
            InPerSecond: m.In.PerSecond(now),
            OutPerSecond: m.Out.PerSecond(now),
            RetriesLastMinute: m.Retries.LastMinuteTotal(now),
            ErrorsLastMinute: m.Errors.LastMinuteTotal(now),
            FailurePercent: finished + dead == 0 ? 0 : 100.0 * dead / (finished + dead),
            ProcessingP50Ms: m.Processing.Percentile(0.50),
            ProcessingP95Ms: m.Processing.Percentile(0.95),
            Dependency: new DependencySnapshot(stage.Dependency.Id, stage.Dependency.Label, t.DependencyKind, stage.Dependency.Degraded,
                m.DependencyLatency.Percentile(0.50), m.DependencyLatency.Percentile(0.95)),
            Series: new StageSeries(m.In.LastMinute(now), m.Out.LastMinute(now), m.Errors.LastMinute(now), m.Retries.LastMinute(now)),
            Dlq: stage.Dlq.Id,
            DlqDepth: stage.Dlq.CountArrived(now),
            DlqInTransit: stage.Dlq.CountInTransit(now));
    }
}
