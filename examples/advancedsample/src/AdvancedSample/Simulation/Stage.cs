namespace AdvancedSample.Simulation;

/// <summary>
/// One pipeline stage: a pool of worker instances between an input queue and the next queue (or,
/// for the last stage, the ledger). A message goes consume → process → call → reply → publish.
/// Transient errors and timeouts loop through a retry with exponential backoff; fatal errors,
/// poison messages and exhausted retries go to the input queue's own DLQ. On the 1 s tick the stage finishes
/// warm-ups, removes drained instances and applies its autoscaler.
/// </summary>
internal sealed class Stage
{
    private const int ReplySize = 640;

    private readonly SimulationContext _ctx;
    private readonly StageOptions _options;
    private readonly TimingOptions _timing;
    private readonly AutoscalingOptions _scaling;
    private readonly InstanceTemplate _template;
    private readonly MessageQueue? _output;
    private readonly MessageQueue _dlq;
    private readonly SimRandom _random;
    private readonly Autoscaler _autoscaler;
    private readonly List<WorkerInstance> _instances = [];
    private int _nextOrdinal = 1;

    public Stage(SimulationContext ctx, StageTopology topology, MessageQueue input, MessageQueue? output, MessageQueue dlq, ExternalDependency dependency)
    {
        _ctx = ctx;
        _options = ctx.Options.StageFor(topology.Id);
        _timing = ctx.Options.Timing;
        _scaling = ctx.Options.Autoscaling;
        _template = ctx.Topology.Instance;
        _output = output;
        _dlq = dlq;
        _random = ctx.Random($"stage:{topology.Id}");
        _autoscaler = new Autoscaler(_scaling, _options);
        Topology = topology;
        Input = input;
        Dependency = dependency;
        Metrics = ctx.Metrics.Stages[topology.Id];
        Desired = _options.MinInstances;

        input.Consumable = Dispatch;
        for (var i = 0; i < _options.MinInstances; i++) _instances.Add(NewInstance(readyAt: 0, WorkerLifecycle.Ready));
    }

    public StageTopology Topology { get; }

    public StageOptions Options => _options;

    public MessageQueue Input { get; }

    /// <summary>The dead-letter queue of <see cref="Input"/>, where this stage's failures go.</summary>
    public MessageQueue Dlq => _dlq;

    public ExternalDependency Dependency { get; }

    public StageMetrics Metrics { get; }

    /// <summary>Live instances in ordinal order.</summary>
    public IReadOnlyList<WorkerInstance> Instances => _instances;

    /// <summary>What the autoscaler asked for on the last tick.</summary>
    public int Desired { get; private set; }

    /// <summary>Starting and ready instances (draining ones are on their way out).</summary>
    public int Active => _instances.Count(w => w.Lifecycle != WorkerLifecycle.Draining);

    /// <summary>Messages held by instances.</summary>
    public int InProcess => _instances.Count(w => w.Work is not null);

    /// <summary>The pool's label, e.g. "Fraud screeners · 4/8 +1": active/max, "+n" starting, "−n" draining.</summary>
    public string PoolLabel
    {
        get
        {
            var starting = _instances.Count(w => w.Lifecycle == WorkerLifecycle.Starting);
            var draining = _instances.Count(w => w.Lifecycle == WorkerLifecycle.Draining);
            return $"{Topology.Label} · {Active}/{_options.MaxInstances}"
                + (starting > 0 ? $" +{starting}" : "")
                + (draining > 0 ? $" −{draining}" : "");
        }
    }

    // ---------------------------------------------------------------- message flow

    /// <summary>Hands consumable messages to free instances, lowest ordinal first.</summary>
    public void Dispatch()
    {
        foreach (var worker in _instances)
        {
            if (!worker.CanTakeWork(_ctx.Now)) continue;
            if (!Input.TryTake(_ctx.Now, out var message)) return;
            Consume(worker, message);
        }
    }

    private void Consume(WorkerInstance worker, PaymentMessage message)
    {
        var now = _ctx.Now;
        var duration = _random.Duration(_timing.Consume);
        worker.Work = new WorkItem(message, now);
        Hop(worker, Topology.Input, worker.Id, "consume", duration, message);
        Metrics.In.Add(now);
        _ctx.Scheduler.At(now + duration, () => Process(worker));
    }

    private void Process(WorkerInstance worker)
    {
        var duration = SimTime.Round(_random.LogNormal(_options.ProcessingMedianMs, _timing.ProcessingSigma));
        _ctx.Scheduler.At(_ctx.Now + duration, () => Call(worker));
    }

    private void Call(WorkerInstance worker)
    {
        var work = worker.Work!;
        var start = _ctx.Now;
        var plan = Dependency.Plan(work.Message);
        work.Attempt++;

        if (plan.Result == CallResult.Timeout)
        {
            // Drawn red: this call never gets its reply.
            Hop(worker, worker.Id, Topology.Dependency, Topology.DependencyKind, plan.Request, work.Message, "error", Attrs(plan, work));
            _ctx.Scheduler.At(start + _timing.CallTimeoutMs, () => Failed(worker, plan, start));
            return;
        }
        Hop(worker, worker.Id, Topology.Dependency, Topology.DependencyKind, plan.Request, work.Message);
        _ctx.Scheduler.At(start + plan.Request + plan.Service, () => Reply(worker, plan, start));
    }

    private void Reply(WorkerInstance worker, CallPlan plan, double callStart)
    {
        var work = worker.Work!;
        if (plan.Result == CallResult.Ok) Hop(worker, Topology.Dependency, worker.Id, "reply", plan.Reply, work.Message, size: ReplySize);
        else Hop(worker, Topology.Dependency, worker.Id, "reply", plan.Reply, work.Message, "error", Attrs(plan, work), ReplySize);
        _ctx.Scheduler.At(_ctx.Now + plan.Reply, () =>
        {
            if (plan.Result == CallResult.Ok) Succeeded(worker, callStart);
            else Failed(worker, plan, callStart);
        });
    }

    private void Succeeded(WorkerInstance worker, double callStart)
    {
        var now = _ctx.Now;
        var work = worker.Work!;
        Metrics.DependencyLatency.Add(now - callStart);
        ApplyEffect(work.Message);
        if (_output is null)
        {
            _ctx.Ledger.Commit(work.Message, now);
            _ctx.Metrics.Written.Add(now);
            _ctx.Metrics.EndToEnd.Add(now - work.Message.EnteredAt);
        }
        else
        {
            var duration = _random.Duration(_timing.Publish);
            Hop(worker, worker.Id, _output.Id, "publish", duration, work.Message);
            _output.Add(work.Message, now + duration);
        }
        Metrics.Out.Add(now);
        Metrics.Processing.Add(now - work.StartedAt);
        Release(worker);
    }

    private void Failed(WorkerInstance worker, CallPlan plan, double callStart)
    {
        var now = _ctx.Now;
        var work = worker.Work!;
        Metrics.DependencyLatency.Add(now - callStart);
        Metrics.Errors.Add(now);

        if (plan.Retryable && work.Attempt < _timing.MaxAttempts)
        {
            var jitter = _random.Uniform(1 - _timing.BackoffJitter, 1 + _timing.BackoffJitter);
            var backoff = SimTime.Round(_timing.BackoffBaseMs * Math.Pow(2, work.Attempt - 1) * jitter);
            work.Retrying = true;
            Hop(worker, worker.Id, worker.Id, "retry", backoff, work.Message, attrs: Attrs(plan, work));
            Metrics.Retries.Add(now);
            LogFailure(plan, EventSeverity.Warning, "retrying");
            _ctx.Scheduler.At(now + backoff, () => Call(worker));
            return;
        }

        var duration = _random.Duration(_timing.DeadLetter);
        Hop(worker, worker.Id, _dlq.Id, "enqueue", duration, work.Message, "error", Attrs(plan, work));
        _dlq.Add(work.Message, now + duration);
        Metrics.DeadLettered.Add(now);
        _ctx.Metrics.DeadLettered.Add(now);
        LogFailure(plan, EventSeverity.Error, "dead-lettered");
        Release(worker);
    }

    /// <summary>Frees the instance; it may take the next message at once (overlapping its last particle).</summary>
    private void Release(WorkerInstance worker)
    {
        worker.Work = null;
        Dispatch();
    }

    private void ApplyEffect(PaymentMessage message)
    {
        switch (_options.Effect)
        {
            case StageEffect.ConvertCurrency:
                message.AmountUsd = _ctx.Fx.ToUsd(message.Payment.Currency, message.Payment.Amount);
                break;
            case StageEffect.ScoreRisk:
                (message.RiskScore, message.Decision) = RiskModel.Score(message, _random);
                break;
        }
    }

    /// <summary>Emits a hop that involves <paramref name="worker"/>; its removal waits until the particle lands.</summary>
    private void Hop(WorkerInstance worker, string from, string to, string kind, double duration, PaymentMessage message,
        string status = "ok", TraversalAttrs? attrs = null, int? size = null)
    {
        _ctx.Traverse(from, to, kind, duration, message, status, attrs, size);
        worker.Touch(_ctx.Now + duration);
    }

    private TraversalAttrs Attrs(CallPlan plan, WorkItem work) => new(Topology.Id, plan.Error!, work.Attempt);

    private void LogFailure(CallPlan plan, EventSeverity severity, string outcome) =>
        _ctx.Metrics.Log.Exception(_ctx.Now, Topology.Id, plan.Error!, severity, $"{plan.Error} from {Dependency.Label} · {outcome}");

    // ---------------------------------------------------------------- pool lifecycle

    /// <summary>
    /// The 1 s tick: promotes warmed-up instances, removes drained ones whose particles have all
    /// landed, applies the autoscaler and relabels the pool if anything changed. All structural
    /// events of a stage happen here, so the scene relayouts at most once per sim second.
    /// </summary>
    public void Tick()
    {
        var now = _ctx.Now;
        var changed = false;

        foreach (var worker in _instances.Where(w => w.Lifecycle == WorkerLifecycle.Starting && now >= w.ReadyAt))
        {
            worker.Lifecycle = WorkerLifecycle.Ready;
            _ctx.Emit(new NodeUpdateEvent(now, worker.Id, new NodePatch(new VizStyle(_template.Colors.Ready), LongRunning: true)));
            changed = true;
        }

        foreach (var worker in _instances.Where(CanRemove).ToList())
        {
            _instances.Remove(worker);
            _ctx.Emit(new NodeRemoveEvent(now, worker.Id));
            _ctx.Metrics.Log.Add(now, EventSeverity.Info, $"{worker.Id} drained and removed");
            changed = true;
        }

        var decision = _autoscaler.Evaluate(now, Input.Count, Active, canDrain: _instances.Any(w => w.Lifecycle == WorkerLifecycle.Ready));
        Desired = decision.Desired;
        if (decision.ScaleOut > 0)
        {
            for (var i = 0; i < decision.ScaleOut; i++) AddInstance(now);
            _ctx.Metrics.Log.Add(now, EventSeverity.Info, $"{Topology.Label} scaled out +{decision.ScaleOut} (backlog {Input.Count})");
            changed = true;
        }
        if (decision.Drain)
        {
            Drain(now);
            changed = true;
        }

        if (changed) _ctx.Emit(new GroupUpdateEvent(now, Topology.Pool, new GroupPatch(PoolLabel)));
    }

    private bool CanRemove(WorkerInstance worker) =>
        worker.Lifecycle == WorkerLifecycle.Draining && worker.Work is null
        && _ctx.Now >= SimTime.Round(worker.LastHopEnd + _scaling.RemovalGraceMs);

    private void AddInstance(double now)
    {
        var worker = NewInstance(SimTime.Round(now + _scaling.WarmupMs), WorkerLifecycle.Starting);
        _instances.Add(worker);
        _ctx.Emit(new NodeAddEvent(now, NodeFor(worker)));
        foreach (var edge in EdgesFor(worker)) _ctx.Emit(new EdgeAddEvent(now, edge));
    }

    /// <summary>Drains the newest idle ready instance, else the newest busy one.</summary>
    private void Drain(double now)
    {
        var ready = _instances.Where(w => w.Lifecycle == WorkerLifecycle.Ready).ToList();
        var worker = ready.LastOrDefault(w => w.Work is null) ?? ready[^1];
        worker.Lifecycle = WorkerLifecycle.Draining;
        _ctx.Emit(new NodeUpdateEvent(now, worker.Id, new NodePatch(new VizStyle(_template.Colors.Draining))));
        _ctx.Metrics.Log.Add(now, EventSeverity.Info, $"{Topology.Label} scaling in: draining {worker.Id} (backlog {Input.Count})");
    }

    private WorkerInstance NewInstance(double readyAt, WorkerLifecycle lifecycle)
    {
        var ordinal = _nextOrdinal++;
        return new WorkerInstance($"{Topology.Prefix}-{ordinal}", ordinal, readyAt, lifecycle);
    }

    // ---------------------------------------------------------------- scene shapes

    /// <summary>The node of <paramref name="worker"/> as systemviz should show it now.</summary>
    public VizNode NodeFor(WorkerInstance worker)
    {
        var (color, running) = worker.Lifecycle switch
        {
            WorkerLifecycle.Starting => (_template.Colors.Starting, (bool?)null),
            WorkerLifecycle.Draining => (_template.Colors.Draining, true),
            _ => (_template.Colors.Ready, true),
        };
        return new VizNode(worker.Id, _template.Kind, worker.Id, Topology.Layer, Topology.Pool,
            _template.Width, _template.Height, _template.Depth, _template.Ports, new VizStyle(color), running);
    }

    /// <summary>The edges of <paramref name="worker"/>: consume, call or write, publish (not on the last stage), enqueue to the stage's DLQ and the retry loop.</summary>
    public IEnumerable<VizEdge> EdgesFor(WorkerInstance worker)
    {
        var queuePorts = _ctx.Topology.QueuePorts;
        yield return Edge(Topology.Input, worker.Id, "consume", queuePorts.Out, _template.InPort);
        yield return Edge(worker.Id, Topology.Dependency, Topology.DependencyKind, null, Topology.DependencyPort);
        if (_output is not null) yield return Edge(worker.Id, _output.Id, "publish", _template.OutPort, queuePorts.In);
        yield return Edge(worker.Id, _dlq.Id, "enqueue", _template.DlqPort, _ctx.Topology.Dlq.InPort);
        yield return Edge(worker.Id, worker.Id, "retry", null, null);
    }

    private static VizEdge Edge(string from, string to, string kind, string? fromPort, string? toPort) =>
        new($"{from}->{to}", from, to, kind, fromPort, toPort);
}
