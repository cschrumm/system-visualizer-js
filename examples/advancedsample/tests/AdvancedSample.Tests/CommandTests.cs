using AdvancedSample.Simulation;

namespace AdvancedSample.Tests;

public class CommandTests
{
    [Fact]
    public void TheAutopilotCyclesThroughItsPhases()
    {
        var sim = TestScene.Simulation();

        sim.AdvanceTo(30_000);
        var normal = sim.Snapshot();
        Assert.Equal(new AutopilotSnapshot(true, "Normal", 0.75, 10), normal.Autopilot);
        Assert.Equal(0, normal.Feed.SurgeRemainingSeconds);

        sim.AdvanceTo(45_000);
        var surge = sim.Snapshot();
        Assert.Equal(("Black Friday surge", 20.0), (surge.Autopilot.Phase, surge.Feed.SurgeRemainingSeconds));
        var feed = new SimulationOptions().Feed;
        Assert.True(surge.Feed.CurrentRate > feed.BaseRate + 0.8 * feed.SurgeExtraRate, $"surge rate {surge.Feed.CurrentRate}/s");

        sim.AdvanceTo(70_000);
        var outage = sim.Snapshot();
        Assert.Equal("Risk API outage", outage.Autopilot.Phase);
        Assert.True(outage.Chaos.Single(c => c.Preset == "risk-outage").Active);
        Assert.Equal([false, false, true, false], outage.Stages.Select(s => s.Dependency.Degraded));

        sim.AdvanceTo(90_000);
        var recovery = sim.Snapshot();
        Assert.Equal("Recovery", recovery.Autopilot.Phase);
        Assert.DoesNotContain(recovery.Chaos, c => c.Active);

        sim.AdvanceTo(120_000);
        Assert.Equal("Normal", sim.Snapshot().Autopilot.Phase);
    }

    [Fact]
    public void AManualCommandTakesOverFromTheAutopilot()
    {
        var sim = TestScene.Simulation();
        sim.AdvanceTo(70_000);

        sim.SetChaos("card-degraded", true);

        var manual = sim.Snapshot();
        Assert.False(manual.Autopilot.Enabled);
        Assert.Equal(["card-degraded"], manual.Chaos.Where(c => c.Active).Select(c => c.Preset));
        Assert.Equal([true, false, false, false], manual.Stages.Select(s => s.Dependency.Degraded));

        sim.AdvanceTo(200_000);
        Assert.Equal(["card-degraded"], sim.Snapshot().Chaos.Where(c => c.Active).Select(c => c.Preset));

        sim.SetAutopilot(true);
        Assert.Equal(new AutopilotSnapshot(true, "Normal", 0, 40), sim.Snapshot().Autopilot);

        sim.StartSurge();
        var surge = sim.Snapshot();
        Assert.False(surge.Autopilot.Enabled);
        Assert.Equal(25, surge.Feed.SurgeRemainingSeconds);
    }

    [Fact]
    public void TheFeedRateIsClampedAndZeroStopsTheFeed()
    {
        var sim = TestScene.Simulation(configure: o => o.Autopilot.Enabled = false);

        sim.SetFeedRate(99);
        Assert.Equal(15, sim.Snapshot().Feed.BaseRate);
        sim.SetFeedRate(-3);
        Assert.Equal(0, sim.Snapshot().Feed.BaseRate);

        var events = SimRunner.Run(sim, 60_000, 100);
        Assert.DoesNotContain(events, e => e is TraversalEvent { From: "feed" });
        Assert.Equal(0, sim.Conservation().Produced);
        Assert.Equal(60, events.OfType<CheckpointEvent>().Count());
    }

    [Fact]
    public void SpeedMarkersAreStampedAtTheCurrentInstant()
    {
        var sim = TestScene.Simulation();
        sim.AdvanceTo(1234.56);
        sim.DrainEvents();

        sim.MarkSpeed(0.25, paused: false);

        Assert.Equal(new SpeedEvent(1234.5, 0.25, false), Assert.Single(sim.DrainEvents()));
        Assert.Equal(1234.56, sim.Now);
    }

    [Fact]
    public void InvalidCommandsAreRejected()
    {
        var sim = TestScene.Simulation();
        sim.AdvanceTo(1000);

        Assert.Throws<ArgumentException>(() => sim.SetChaos("meteor-strike", true));
        Assert.Throws<ArgumentOutOfRangeException>(() => sim.AdvanceTo(999));
        Assert.Throws<ArgumentOutOfRangeException>(() => sim.AdvanceTo(double.PositiveInfinity));
        Assert.Throws<ArgumentOutOfRangeException>(() => sim.AdvanceBy(-1));
        Assert.Throws<ArgumentOutOfRangeException>(() => sim.SetFeedRate(double.NaN));
        Assert.Throws<ArgumentOutOfRangeException>(() => sim.MarkSpeed(-1, false));
    }
}
