using System.Text.Json;
using AdvancedSample.Simulation;

namespace AdvancedSample.Tests;

public class DeterminismTests
{
    private const double Duration = 200_000;

    /// <summary>The serialized stream of a scripted run and its final HUD snapshot.</summary>
    private static (string[] Events, string Snapshot) Run(int seed, double step)
    {
        var sim = TestScene.Simulation(seed);
        var events = SimRunner.Run(sim, Duration, step, SimRunner.Script()).Select(VizJson.Serialize).ToArray();
        return (events, JsonSerializer.Serialize(sim.Snapshot()));
    }

    [Fact]
    public void SameSeedAndCommandsGiveTheSameRun() => AssertSameRun(Run(7, 100), Run(7, 100));

    [Fact]
    public void HowTimeIsSlicedDoesNotChangeTheRun()
    {
        var reference = Run(7, 1000);
        AssertSameRun(reference, Run(7, 100));
        AssertSameRun(reference, Run(7, 7));
    }

    [Fact]
    public void ADifferentSeedGivesADifferentRun()
    {
        var (a, b) = (Run(7, 100), Run(8, 100));
        Assert.NotEqual(a.Events.Take(50), b.Events.Take(50));
    }

    private static void AssertSameRun((string[] Events, string Snapshot) expected, (string[] Events, string Snapshot) actual)
    {
        Assert.True(expected.Events.Length > 5000, $"only {expected.Events.Length} events");
        var difference = expected.Events.Zip(actual.Events).Select((pair, index) => (pair, index)).FirstOrDefault(x => x.pair.First != x.pair.Second);
        Assert.True(difference.pair.First is null, $"event {difference.index} differs:\n  {difference.pair.First}\n  {difference.pair.Second}");
        Assert.Equal(expected.Events.Length, actual.Events.Length);
        Assert.Equal(expected.Snapshot, actual.Snapshot);
    }
}
