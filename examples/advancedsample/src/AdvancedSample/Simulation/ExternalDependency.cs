namespace AdvancedSample.Simulation;

/// <summary>How one call to a dependency ends.</summary>
internal enum CallResult
{
    /// <summary>A success reply.</summary>
    Ok,

    /// <summary>An error reply worth retrying.</summary>
    Transient,

    /// <summary>No reply before the caller's timeout.</summary>
    Timeout,

    /// <summary>An error reply that retrying cannot fix.</summary>
    Fatal,
}

/// <summary>The course of one call, decided when it starts: request transit, service time, reply transit and outcome.</summary>
internal readonly record struct CallPlan(CallResult Result, double Request, double Service, double Reply, string? Error)
{
    public bool Retryable => Result is CallResult.Transient or CallResult.Timeout;
}

/// <summary>
/// An external API or the database a stage calls: log-normal service time, outcome probabilities,
/// payments it always rejects, and the chaos presets currently degrading it.
/// </summary>
internal sealed class ExternalDependency(string id, string label, DependencyOptions profile, TimingOptions timing, FxRates fx, SimRandom random)
{
    private readonly List<ChaosPresetOptions> _chaos = [];

    public string Id { get; } = id;

    public string Label { get; } = label;

    /// <summary>Whether a chaos preset is degrading it.</summary>
    public bool Degraded => _chaos.Count > 0;

    /// <summary>Switches a chaos preset on or off for this dependency.</summary>
    public void SetChaos(ChaosPresetOptions preset, bool on)
    {
        _chaos.Remove(preset);
        if (on) _chaos.Add(preset);
    }

    /// <summary>Plans a call for <paramref name="message"/>.</summary>
    public CallPlan Plan(PaymentMessage message)
    {
        // Every call draws the same numbers in the same order, whatever its outcome.
        var request = random.Duration(timing.CallTransit);
        var reply = random.Duration(timing.ReplyTransit);
        var latencyFactor = _chaos.Aggregate(1.0, (f, c) => f * c.LatencyFactor);
        var service = SimTime.Round(random.LogNormal(profile.MedianMs * latencyFactor, profile.Sigma));
        var u = random.NextDouble();

        var fatal = profile.FatalRate;
        var timeout = _chaos.Aggregate(profile.TimeoutRate, (r, c) => Math.Max(r, c.TimeoutRate ?? 0));
        var transient = _chaos.Aggregate(profile.TransientRate, (r, c) => Math.Max(r, c.TransientRate ?? 0));
        var result = Rejects(message.Payment) || u < fatal ? CallResult.Fatal
            : u < fatal + timeout ? CallResult.Timeout
            : u < fatal + timeout + transient ? CallResult.Transient
            : CallResult.Ok;

        // A reply that would land after the caller gave up is never seen: the call timed out.
        if (result != CallResult.Timeout && request + service + reply > timing.CallTimeoutMs) result = CallResult.Timeout;

        var error = result switch
        {
            CallResult.Transient => profile.TransientError,
            CallResult.Timeout => profile.TimeoutError,
            CallResult.Fatal => profile.FatalError,
            _ => null,
        };
        return new CallPlan(result, request, service, reply, error);
    }

    private bool Rejects(Payment payment) => profile.Rejects switch
    {
        RejectRule.MalformedPayment => payment.Malformed,
        RejectRule.UnsupportedCurrency => fx.UsdPer(payment.Currency) is null,
        _ => false,
    };
}
