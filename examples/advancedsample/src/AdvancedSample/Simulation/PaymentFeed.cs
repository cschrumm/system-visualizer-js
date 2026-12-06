namespace AdvancedSample.Simulation;

/// <summary>
/// The payment feed: a Poisson process whose rate is <c>base × (1 + a·sin(2πt/period))</c> plus the
/// Black Friday surge envelope. Arrivals come from thinning a process at the highest possible
/// rate, so changing the rate or starting a surge never reschedules anything.
/// </summary>
internal sealed class PaymentFeed
{
    private readonly SimulationContext _ctx;
    private readonly FeedOptions _options;
    private readonly MessageQueue _queue;
    private readonly PaymentGenerator _generator;
    private readonly SimRandom _random;
    private readonly double _peakRate;
    private double _surgeStartedAt = double.NaN;

    public PaymentFeed(SimulationContext ctx, MessageQueue queue)
    {
        _ctx = ctx;
        _options = ctx.Options.Feed;
        _queue = queue;
        _generator = new PaymentGenerator(ctx.Options.Seed, _options.PoisonRate, ctx.Fx);
        _random = ctx.Random("feed");
        _peakRate = _options.MaxRate * (1 + _options.WaveAmplitude) + _options.SurgeExtraRate;
        BaseRate = Math.Clamp(_options.BaseRate, 0, _options.MaxRate);
        ScheduleNextCandidate();
    }

    /// <summary>Payments per second before the wave and the surge.</summary>
    public double BaseRate { get; set; }

    /// <summary>Payments published so far (replays are not new payments).</summary>
    public long Produced { get; private set; }

    /// <summary>The arrival rate at <paramref name="t"/> in payments per second.</summary>
    public double RateAt(double t)
    {
        var wave = 1 + _options.WaveAmplitude * Math.Sin(2 * Math.PI * t / (_options.WavePeriodSeconds * SimTime.Second));
        return BaseRate * wave + _options.SurgeExtraRate * SurgeLevel(t);
    }

    /// <summary>Seconds of surge left at <paramref name="t"/> (0 when none is running).</summary>
    public double SurgeRemainingSeconds(double t)
    {
        var elapsed = (t - _surgeStartedAt) / SimTime.Second;
        return elapsed >= 0 && elapsed < _options.SurgeSeconds ? _options.SurgeSeconds - elapsed : 0;
    }

    /// <summary>Starts (or restarts) the surge envelope at <paramref name="t"/>.</summary>
    public void StartSurge(double t) => _surgeStartedAt = t;

    // 0..1: ramp up, hold, ramp down.
    private double SurgeLevel(double t)
    {
        var s = (t - _surgeStartedAt) / SimTime.Second;
        var length = _options.SurgeSeconds;
        if (!(s >= 0 && s < length)) return 0;
        if (s < _options.SurgeRampUpSeconds) return s / _options.SurgeRampUpSeconds;
        if (s > length - _options.SurgeRampDownSeconds) return (length - s) / _options.SurgeRampDownSeconds;
        return 1;
    }

    private void ScheduleNextCandidate() =>
        _ctx.Scheduler.At(_ctx.Now + _random.Exponential(SimTime.Second / _peakRate), Candidate);

    private void Candidate()
    {
        if (_random.NextDouble() * _peakRate < RateAt(_ctx.Now)) Publish();
        ScheduleNextCandidate();
    }

    private void Publish()
    {
        var now = _ctx.Now;
        var message = _generator.Next(now);
        var duration = _random.Duration(_ctx.Options.Timing.Publish);
        var feed = _ctx.Topology.Feed;
        _ctx.Traverse(feed.Node, feed.Queue, "publish", duration, message);
        _queue.Add(message, now + duration);
        Produced++;
        _ctx.Metrics.PaymentReceived(message.Payment, now);
    }
}
