namespace AdvancedSample.Simulation;

/// <summary>A phase of the autopilot script.</summary>
/// <param name="Name">Shown in the HUD.</param>
/// <param name="DurationMs">How long it lasts.</param>
/// <param name="Surge">Whether it starts the Black Friday surge.</param>
/// <param name="Chaos">Chaos preset it keeps on, if any.</param>
internal sealed record AutopilotPhase(string Name, double DurationMs, bool Surge = false, string? Chaos = null);

/// <summary>
/// The demo script that runs while nobody touches the controls: Normal → Black Friday surge →
/// outage → Recovery, over and over. It advances on the 1 s tick; the simulation applies each
/// phase's surge and chaos.
/// </summary>
internal sealed class Autopilot
{
    private readonly AutopilotPhase[] _phases;
    private int _index;
    private double _startedAt;

    public Autopilot(AutopilotOptions options, string outageLabel)
    {
        _phases =
        [
            new("Normal", options.NormalSeconds * SimTime.Second),
            new("Black Friday surge", options.SurgeSeconds * SimTime.Second, Surge: true),
            new(outageLabel, options.OutageSeconds * SimTime.Second, Chaos: options.OutagePreset),
            new("Recovery", options.RecoverySeconds * SimTime.Second),
        ];
        Enabled = options.Enabled;
    }

    public bool Enabled { get; private set; }

    public AutopilotPhase Phase => _phases[_index];

    /// <summary>How far the current phase is, 0–1.</summary>
    public double Progress(double now) => Math.Clamp((now - _startedAt) / Phase.DurationMs, 0, 1);

    /// <summary>Seconds left in the current phase.</summary>
    public double RemainingSeconds(double now) => Math.Max(0, (_startedAt + Phase.DurationMs - now) / SimTime.Second);

    /// <summary>Starts the script from its first phase.</summary>
    public void Start(double now)
    {
        Enabled = true;
        _index = 0;
        _startedAt = now;
    }

    public void Stop() => Enabled = false;

    /// <summary>Enters the next phase if the current one is over; returns the phase entered.</summary>
    public AutopilotPhase? Advance(double now)
    {
        if (!Enabled || now < _startedAt + Phase.DurationMs) return null;
        _index = (_index + 1) % _phases.Length;
        _startedAt = now;
        return Phase;
    }
}
