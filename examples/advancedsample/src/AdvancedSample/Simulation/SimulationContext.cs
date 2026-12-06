namespace AdvancedSample.Simulation;

/// <summary>What the parts of one simulation share: the clock, the outgoing events, metrics, rates and the ledger.</summary>
internal sealed class SimulationContext(SimulationOptions options, PipelineTopology topology)
{
    private List<VizEvent> _events = [];

    public SimulationOptions Options { get; } = options;

    public PipelineTopology Topology { get; } = topology;

    public Scheduler Scheduler { get; } = new();

    public PipelineMetrics Metrics { get; } = new(topology.Stages.Select(s => s.Id));

    public FxRates Fx { get; } = new(options.Seed);

    public SqlServerSink Ledger { get; } = new();

    /// <summary>The instant events emitted now are stamped with.</summary>
    public double Now => Scheduler.EventTime;

    /// <summary>The random stream of a subsystem.</summary>
    public SimRandom Random(string stream) => new(Options.Seed, stream);

    public void Emit(VizEvent e) => _events.Add(e);

    /// <summary>Emits a hop of <paramref name="message"/> from <paramref name="from"/> to <paramref name="to"/> starting now.</summary>
    public void Traverse(string from, string to, string kind, double duration, PaymentMessage message,
        string status = "ok", TraversalAttrs? attrs = null, int? size = null) =>
        Emit(new TraversalEvent(Now, from, to, kind, status, duration, size ?? message.Size, message.Payment.TxnId, message.TraceId, attrs));

    /// <summary>The events emitted since the last drain, in emission order.</summary>
    public IReadOnlyList<VizEvent> DrainEvents()
    {
        var drained = _events;
        _events = [];
        return drained;
    }
}
