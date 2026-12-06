namespace AdvancedSample.Runtime;

/// <summary>Why the simulation clock is stopped. Several can hold at once; it runs when none does.</summary>
[Flags]
public enum PauseReasons
{
    None = 0,
    /// <summary>The pause button.</summary>
    User = 1,
    /// <summary>The browser tab is hidden (requestAnimationFrame has stopped there).</summary>
    Hidden = 2,
    /// <summary>The circuit lost its connection.</summary>
    Disconnected = 4,
    /// <summary>The page has not taken the messages already sent.</summary>
    ClientLagging = 8,
}

/// <summary>
/// A request to a <see cref="PipelineSession"/>. Commands are queued and applied by the
/// session loop at its next tick, so the simulation is only ever touched by one thread.
/// </summary>
public abstract record SimCommand
{
    /// <summary>Sim milliseconds per real millisecond (0.1 to 3).</summary>
    public sealed record SetSpeed(double Speed) : SimCommand;
    public sealed record Pause(PauseReasons Reason) : SimCommand;
    public sealed record Resume(PauseReasons Reason) : SimCommand;
    /// <summary>Base payments per second of the feed.</summary>
    public sealed record SetFeedRate(double PerSecond) : SimCommand;
    /// <summary>Start a Black Friday surge.</summary>
    public sealed record Surge : SimCommand;
    public sealed record SetChaos(string Preset, bool On) : SimCommand;
    public sealed record SetAutopilot(bool On) : SimCommand;
    public sealed record ReplayDlq : SimCommand;
    public sealed record PurgeDlq : SimCommand;
    /// <summary>Start over with a fresh simulation.</summary>
    public sealed record Reset : SimCommand;
    /// <summary>Send the page a fresh snapshot of the running simulation.</summary>
    public sealed record Resync : SimCommand;
}
