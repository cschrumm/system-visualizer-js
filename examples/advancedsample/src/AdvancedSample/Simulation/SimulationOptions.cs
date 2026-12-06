namespace AdvancedSample.Simulation;

/// <summary>
/// Every tunable of the payments simulation, with the demo's defaults. Bind it from the
/// <c>Simulation</c> configuration section; dictionaries are keyed by the ids in
/// <c>x-pipeline</c> (stage ids, dependency node ids) and by chaos preset name. Times are sim
/// milliseconds unless the name says otherwise.
/// </summary>
public sealed class SimulationOptions
{
    /// <summary>Seed of every random stream; the same seed and commands replay the same run.</summary>
    public int Seed { get; set; } = 7;

    /// <summary>The fictitious payment feed.</summary>
    public FeedOptions Feed { get; set; } = new();

    /// <summary>Demo pacing of every hop, retries and delivery.</summary>
    public TimingOptions Timing { get; set; } = new();

    /// <summary>The pool autoscaler shared by all stages.</summary>
    public AutoscalingOptions Autoscaling { get; set; } = new();

    /// <summary>The dead-letter replayer.</summary>
    public DlqOptions Dlq { get; set; } = new();

    /// <summary>The demo script that runs while nobody touches the controls.</summary>
    public AutopilotOptions Autopilot { get; set; } = new();

    /// <summary>Per-stage settings by stage id; stages without an entry use the defaults.</summary>
    public Dictionary<string, StageOptions> Stages { get; set; } = new(StringComparer.OrdinalIgnoreCase)
    {
        ["authorize"] = new() { ProcessingMedianMs = 120 },
        ["fx"] = new() { ProcessingMedianMs = 160, Effect = StageEffect.ConvertCurrency },
        ["fraud"] = new() { ProcessingMedianMs = 220, Effect = StageEffect.ScoreRisk },
        ["ledger"] = new() { ProcessingMedianMs = 60, MaxInstances = 6 },
    };

    /// <summary>Behaviour of each external dependency, by node id.</summary>
    public Dictionary<string, DependencyOptions> Dependencies { get; set; } = new(StringComparer.OrdinalIgnoreCase)
    {
        ["card-network-api"] = new()
        {
            MedianMs = 90, TransientRate = 0.01, TimeoutRate = 0.003, Rejects = RejectRule.MalformedPayment,
            TransientError = "IssuerUnavailableException", TimeoutError = "CardNetworkTimeoutException", FatalError = "InvalidCardDataException",
        },
        ["fx-rates-api"] = new()
        {
            MedianMs = 140, TransientRate = 0.015, TimeoutRate = 0.005, Rejects = RejectRule.UnsupportedCurrency,
            TransientError = "FxRateUnavailableException", TimeoutError = "FxRateUnavailableException", FatalError = "UnsupportedCurrencyException",
        },
        ["risk-api"] = new()
        {
            MedianMs = 180, TransientRate = 0.01, TimeoutRate = 0.005, FatalRate = 0.004,
            TransientError = "RiskApiTimeoutException", TimeoutError = "RiskApiTimeoutException", FatalError = "RiskRequestRejectedException",
        },
        ["sqlserver"] = new()
        {
            MedianMs = 25, TransientRate = 0.006, FatalRate = 0.0015,
            TransientError = "SqlException 1205", TimeoutError = "SqlException -2", FatalError = "SqlException 2627",
        },
    };

    /// <summary>Chaos presets by name; each degrades one dependency while it is on.</summary>
    public Dictionary<string, ChaosPresetOptions> Chaos { get; set; } = new(StringComparer.OrdinalIgnoreCase)
    {
        ["risk-outage"] = new() { Label = "Risk API outage", Dependency = "risk-api", TransientRate = 0.45, TimeoutRate = 0.25, LatencyFactor = 3 },
        ["card-degraded"] = new() { Label = "Card network degraded", Dependency = "card-network-api", TransientRate = 0.05, LatencyFactor = 4 },
        ["sql-throttling"] = new() { Label = "SQL throttling", Dependency = "sqlserver", TransientRate = 0.25, LatencyFactor = 4 },
    };

    /// <summary>Settings of the stage <paramref name="stageId"/> (defaults when it has no entry).</summary>
    public StageOptions StageFor(string stageId) => Stages.TryGetValue(stageId, out var s) ? s : new StageOptions();

    /// <summary>Profile of the dependency <paramref name="nodeId"/> (a well-behaved default when it has no entry).</summary>
    public DependencyOptions DependencyFor(string nodeId) => Dependencies.TryGetValue(nodeId, out var d) ? d : new DependencyOptions();

    /// <summary>Problems with these options for <paramref name="topology"/>; empty when they are usable.</summary>
    public IReadOnlyList<string> Validate(PipelineTopology topology)
    {
        var errors = new List<string>();
        var stageIds = topology.Stages.Select(s => s.Id).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var dependencyIds = topology.Stages.Select(s => s.Dependency).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var exactDependencyIds = topology.Stages.Select(s => s.Dependency).ToHashSet();

        foreach (var (id, stage) in Stages)
        {
            if (!stageIds.Contains(id)) errors.Add($"Stages:{id} is not a stage in x-pipeline.");
            if (stage.MinInstances < 1 || stage.MaxInstances < stage.MinInstances) errors.Add($"Stages:{id} needs 1 <= MinInstances <= MaxInstances.");
            if (stage.TargetPerInstance <= 0) errors.Add($"Stages:{id}:TargetPerInstance must be positive.");
            if (stage.ProcessingMedianMs <= 0) errors.Add($"Stages:{id}:ProcessingMedianMs must be positive.");
        }
        foreach (var (id, dependency) in Dependencies)
        {
            if (!dependencyIds.Contains(id)) errors.Add($"Dependencies:{id} is not a stage dependency in x-pipeline.");
            if (dependency.TransientRate + dependency.TimeoutRate + dependency.FatalRate > 1) errors.Add($"Dependencies:{id} failure rates add up to more than 1.");
        }
        foreach (var (name, preset) in Chaos)
        {
            if (!exactDependencyIds.Contains(preset.Dependency)) errors.Add($"Chaos:{name}:Dependency '{preset.Dependency}' is not a stage dependency.");
            if (preset.LatencyFactor <= 0) errors.Add($"Chaos:{name}:LatencyFactor must be positive.");
        }
        if (!Chaos.ContainsKey(Autopilot.OutagePreset)) errors.Add($"Autopilot:OutagePreset '{Autopilot.OutagePreset}' is not a chaos preset.");
        foreach (var (name, range) in Timing.Ranges().Append(("Dlq:Consume", Dlq.Consume)).Append(("Dlq:Publish", Dlq.Publish)))
            if (range.MinMs <= 0 || range.MaxMs < range.MinMs) errors.Add($"{name} needs 0 < MinMs <= MaxMs.");
        if (Timing.MaxAttempts < 1) errors.Add("Timing:MaxAttempts must be at least 1.");
        if (Feed.MaxRate <= 0 || Feed.BaseRate < 0) errors.Add("Feed rates must be non-negative and MaxRate positive.");
        if (Dlq.ReplayPerSecond <= 0) errors.Add("Dlq:ReplayPerSecond must be positive.");
        return errors;
    }
}

/// <summary>The payment feed: a Poisson process with a slow wave and an optional surge.</summary>
public sealed class FeedOptions
{
    /// <summary>Payments per second before the wave and the surge (the slider; 0 pauses the feed).</summary>
    public double BaseRate { get; set; } = 2.4;

    /// <summary>Upper bound of <see cref="BaseRate"/>.</summary>
    public double MaxRate { get; set; } = 15;

    /// <summary>Relative amplitude of the slow sine wave on the base rate.</summary>
    public double WaveAmplitude { get; set; } = 0.35;

    /// <summary>Period of the wave in seconds.</summary>
    public double WavePeriodSeconds { get; set; } = 120;

    /// <summary>Payments per second the Black Friday surge adds at its peak.</summary>
    public double SurgeExtraRate { get; set; } = 6;

    /// <summary>Length of the surge, ramps included.</summary>
    public double SurgeSeconds { get; set; } = 25;

    /// <summary>Ramp-up at the start of the surge.</summary>
    public double SurgeRampUpSeconds { get; set; } = 3;

    /// <summary>Ramp-down at the end of the surge.</summary>
    public double SurgeRampDownSeconds { get; set; } = 5;

    /// <summary>Share of payments with malformed card data (poison messages).</summary>
    public double PoisonRate { get; set; } = 0.012;
}

/// <summary>Demo pacing: how long each hop takes on screen at 1×.</summary>
public sealed class TimingOptions
{
    /// <summary>Queue → instance.</summary>
    public DurationRange Consume { get; set; } = new(340, 420);

    /// <summary>Instance → dependency.</summary>
    public DurationRange CallTransit { get; set; } = new(280, 340);

    /// <summary>Dependency → instance.</summary>
    public DurationRange ReplyTransit { get; set; } = new(280, 340);

    /// <summary>Instance or feed → queue.</summary>
    public DurationRange Publish { get; set; } = new(380, 460);

    /// <summary>Instance → dead-letter queue.</summary>
    public DurationRange DeadLetter { get; set; } = new(520, 640);

    /// <summary>A call with no reply by then fails as a timeout.</summary>
    public double CallTimeoutMs { get; set; } = 1500;

    /// <summary>Attempts per message per stage, the first one included.</summary>
    public int MaxAttempts { get; set; } = 3;

    /// <summary>Backoff after attempt n is BackoffBaseMs · 2^(n−1) · U(1 − jitter, 1 + jitter).</summary>
    public double BackoffBaseMs { get; set; } = 250;

    /// <summary>Relative jitter of the backoff.</summary>
    public double BackoffJitter { get; set; } = 0.2;

    /// <summary>A message is consumable this long after it lands, so it is on screen before it leaves.</summary>
    public double DeliverySlackMs { get; set; } = 250;

    /// <summary>Log-space spread of processing times.</summary>
    public double ProcessingSigma { get; set; } = 0.35;

    internal IEnumerable<(string Name, DurationRange Range)> Ranges() =>
    [
        ("Timing:Consume", Consume), ("Timing:CallTransit", CallTransit), ("Timing:ReplyTransit", ReplyTransit),
        ("Timing:Publish", Publish), ("Timing:DeadLetter", DeadLetter),
    ];
}

/// <summary>A uniformly distributed duration.</summary>
public sealed class DurationRange
{
    /// <summary>Creates an empty range (for configuration binding).</summary>
    public DurationRange() { }

    /// <summary>Creates the range [<paramref name="minMs"/>, <paramref name="maxMs"/>].</summary>
    public DurationRange(double minMs, double maxMs) => (MinMs, MaxMs) = (minMs, maxMs);

    /// <summary>Shortest duration.</summary>
    public double MinMs { get; set; }

    /// <summary>Longest duration.</summary>
    public double MaxMs { get; set; }
}

/// <summary>Autoscaler settings shared by every pool (per-pool bounds live in <see cref="StageOptions"/>).</summary>
public sealed class AutoscalingOptions
{
    /// <summary>A new instance takes no work until this long after it was added.</summary>
    public double WarmupMs { get; set; } = 2000;

    /// <summary>Minimum time between two scale-outs of a pool.</summary>
    public double ScaleOutCooldownMs { get; set; } = 5000;

    /// <summary>Most instances added in one scale-out.</summary>
    public int MaxScaleOutStep { get; set; } = 2;

    /// <summary>Scale-in follows the highest desired count over this window.</summary>
    public double ScaleInWindowMs { get; set; } = 20000;

    /// <summary>Minimum time between two drains in a pool.</summary>
    public double ScaleInIntervalMs { get; set; } = 4000;

    /// <summary>A drained instance is removed only this long after its last particle landed.</summary>
    public double RemovalGraceMs { get; set; } = 250;
}

/// <summary>The dead-letter replayer.</summary>
public sealed class DlqOptions
{
    /// <summary>Dead letters taken off the queue per second during a replay.</summary>
    public double ReplayPerSecond { get; set; } = 5;

    /// <summary>DLQ → replayer.</summary>
    public DurationRange Consume { get; set; } = new(300, 380);

    /// <summary>Replayer → first queue.</summary>
    public DurationRange Publish { get; set; } = new(380, 460);
}

/// <summary>The autopilot cycle: Normal → Black Friday surge → outage → Recovery.</summary>
public sealed class AutopilotOptions
{
    /// <summary>Whether the autopilot runs from the start.</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>Length of the Normal phase.</summary>
    public double NormalSeconds { get; set; } = 40;

    /// <summary>Length of the surge phase.</summary>
    public double SurgeSeconds { get; set; } = 25;

    /// <summary>Length of the outage phase.</summary>
    public double OutageSeconds { get; set; } = 20;

    /// <summary>Length of the Recovery phase.</summary>
    public double RecoverySeconds { get; set; } = 30;

    /// <summary>Chaos preset switched on during the outage phase.</summary>
    public string OutagePreset { get; set; } = "risk-outage";
}

/// <summary>Business work a stage does to a payment once its dependency call succeeds.</summary>
public enum StageEffect
{
    /// <summary>Nothing beyond the call.</summary>
    None,

    /// <summary>Converts the amount to USD at the current rate.</summary>
    ConvertCurrency,

    /// <summary>Scores the payment's risk and decides Approved, Review or Declined.</summary>
    ScoreRisk,
}

/// <summary>One stage: its processing time, pool bounds and business effect.</summary>
public sealed class StageOptions
{
    /// <summary>Median of the log-normal processing time inside an instance.</summary>
    public double ProcessingMedianMs { get; set; } = 120;

    /// <summary>The pool never shrinks below this.</summary>
    public int MinInstances { get; set; } = 1;

    /// <summary>The pool never grows beyond this.</summary>
    public int MaxInstances { get; set; } = 8;

    /// <summary>Backlog one instance is expected to absorb; desired = ceil(backlog / target).</summary>
    public double TargetPerInstance { get; set; } = 4;

    /// <summary>What a successful call does to the payment.</summary>
    public StageEffect Effect { get; set; }
}

/// <summary>Payments a dependency always rejects as fatal, whatever the dice say.</summary>
public enum RejectRule
{
    /// <summary>No rule.</summary>
    None,

    /// <summary>Malformed card data (poison messages).</summary>
    MalformedPayment,

    /// <summary>Currencies without an exchange rate.</summary>
    UnsupportedCurrency,
}

/// <summary>How an external dependency behaves: service time, failure rates and the exceptions they raise.</summary>
public sealed class DependencyOptions
{
    /// <summary>Median service time.</summary>
    public double MedianMs { get; set; } = 100;

    /// <summary>Log-space spread of the service time.</summary>
    public double Sigma { get; set; } = 0.45;

    /// <summary>Share of calls that fail with a retryable error reply.</summary>
    public double TransientRate { get; set; }

    /// <summary>Share of calls that never reply.</summary>
    public double TimeoutRate { get; set; }

    /// <summary>Share of calls that fail with a non-retryable error reply.</summary>
    public double FatalRate { get; set; }

    /// <summary>Payments the dependency always rejects.</summary>
    public RejectRule Rejects { get; set; }

    /// <summary>Exception raised by a transient failure.</summary>
    public string TransientError { get; set; } = "TransientException";

    /// <summary>Exception raised when the call times out.</summary>
    public string TimeoutError { get; set; } = "TimeoutException";

    /// <summary>Exception raised by a fatal failure or a rejected payment.</summary>
    public string FatalError { get; set; } = "FatalException";
}

/// <summary>A named way to degrade one dependency.</summary>
public sealed class ChaosPresetOptions
{
    /// <summary>Text for the HUD and the event log.</summary>
    public string Label { get; set; } = "";

    /// <summary>Node id of the dependency it degrades.</summary>
    public string Dependency { get; set; } = "";

    /// <summary>Transient failure share while on (replaces the profile's when higher).</summary>
    public double? TransientRate { get; set; }

    /// <summary>Timeout share while on (replaces the profile's when higher).</summary>
    public double? TimeoutRate { get; set; }

    /// <summary>Service time multiplier while on.</summary>
    public double LatencyFactor { get; set; } = 1;
}
