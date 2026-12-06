namespace AdvancedSample.Simulation;

/// <summary>
/// Sim time is a <see cref="double"/> in milliseconds on a 0.1 ms grid. Every scheduled time and
/// every sampled duration is snapped to the grid, so the numbers written to the wire (rounded to
/// 0.1) are exactly the numbers the simulation compared, and a client that adds
/// <c>t + duration</c> lands on the same instants.
/// </summary>
internal static class SimTime
{
    /// <summary>One simulated second.</summary>
    public const double Second = 1000;

    /// <summary>Snaps a time or duration to the nearest grid point.</summary>
    public static double Round(double ms) => Math.Round(ms * 10, MidpointRounding.AwayFromZero) / 10;

    /// <summary>The latest grid point at or before <paramref name="ms"/> (tolerant of float noise).</summary>
    public static double Floor(double ms) => Math.Floor(ms * 10 + 1e-6) / 10;
}
