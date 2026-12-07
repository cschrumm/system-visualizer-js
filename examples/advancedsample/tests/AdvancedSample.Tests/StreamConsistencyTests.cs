using System.Text.Json.Nodes;
using AdvancedSample.Simulation;

namespace AdvancedSample.Tests;

public class StreamConsistencyTests(ScriptedRun run)
{
    [Fact]
    public void TheWireStreamReplaysCleanlyThroughTheLibraryModel()
    {
        var mirror = run.Mirror;

        Assert.Empty(mirror.Problems.Select(p => $"{p.Category} at {p.T}: {p.Message}"));
        Assert.Equal(300, mirror.Checkpoints);
        Assert.True(mirror.Traversals > 10_000, $"only {mirror.Traversals} traversals");
        Assert.True(mirror.MaxDepth > 12, $"queues never overflowed their 12 slots (max {mirror.MaxDepth})");
        Assert.Contains(run.Events, e => e is PrimitiveOpEvent { Op: "clear" });
        Assert.True(mirror.Moves > 0, "no dead letter was sent back to its queue");
        Assert.Contains(run.Events, e => e is SpeedEvent { Paused: true });
    }

    [Fact]
    public void AResetModelPicksUpTheStreamThatFollows()
    {
        var sim = TestScene.Simulation();
        SimRunner.Run(sim, 72_350, 50);
        var resetAt = sim.Now;
        var snapshot = sim.Snapshot();
        var model = sim.ComposeScene();

        // Queue items include messages still in flight: the reset drops the particles that would deliver them.
        var items = model["nodes"]!.AsArray().OfType<JsonObject>()
            .Where(n => (string?)n["kind"] == "queue")
            .ToDictionary(n => (string)n["id"]!, n => n["items"]!.AsArray().Count);
        foreach (var stage in snapshot.Stages) Assert.Equal(stage.Backlog, items[stage.Input]);
        foreach (var stage in snapshot.Stages) Assert.Equal(stage.DlqDepth + stage.DlqInTransit, items[stage.Dlq]);
        Assert.Equal(snapshot.Totals.DlqDepth + snapshot.Totals.DlqInTransit, snapshot.Stages.Sum(s => items[s.Dlq]));
        Assert.True(snapshot.Stages.Sum(s => s.QueueInTransit) > 0, "nothing was in flight at the reset");

        var mirror = new StreamMirror(model, new SimulationOptions().Timing.DeliverySlackMs);
        SimRunner.Run(sim, 150_000, 100, afterStep: (s, batch) => mirror.ApplyBatch(VizJson.Batch(2, s.Now, batch)));

        // Until the in-flight messages land in the simulation, the screen is ahead of the checkpoints.
        var settled = resetAt + new SimulationOptions().Timing.DeadLetter.MaxMs;
        Assert.Empty(mirror.Problems.Where(p => p.Category != "checkpoint" || p.T > settled).Select(p => $"{p.Category} at {p.T}: {p.Message}"));
        Assert.True(mirror.Consumes > 500);
    }
}
