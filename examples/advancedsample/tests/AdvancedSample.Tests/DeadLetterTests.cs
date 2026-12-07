using System.Text.Json.Nodes;
using AdvancedSample.Simulation;

namespace AdvancedSample.Tests;

/// <summary>The first autopilot cycle: Normal, Black Friday surge at 40 s, Risk API outage 65–85 s, Recovery.</summary>
public sealed class AutopilotCycle
{
    public AutopilotCycle()
    {
        var sim = TestScene.Simulation();
        InitialModel = sim.ComposeScene();
        Events = SimRunner.Run(sim, 120_000, 100);
    }

    public JsonObject InitialModel { get; }

    public IReadOnlyList<VizEvent> Events { get; }

    public IReadOnlyList<TraversalEvent> Traversals => [.. Events.OfType<TraversalEvent>()];
}

public class DeadLetterTests(AutopilotCycle cycle) : IClassFixture<AutopilotCycle>
{
    private static readonly TimingOptions Timing = new();

    [Fact]
    public void MalformedPaymentsGoStraightToTheDlqOfTheFirstQueue()
    {
        var hops = cycle.Traversals;
        var poison = hops.Where(e => e.Kind == "enqueue" && e.Attrs?.Error == "InvalidCardDataException").ToList();

        Assert.NotEmpty(poison);
        Assert.All(poison, dead =>
        {
            Assert.Equal(("payments.received.dlq", "error", "authorize", 1), (dead.To, dead.Status, dead.Attrs!.Stage, dead.Attrs.Attempt));
            Assert.StartsWith("authorizer-", dead.From);
            Assert.DoesNotContain(hops, e => e.Payload == dead.Payload && e.Kind == "retry");
            Assert.Contains(hops, e => e.Payload == dead.Payload && e.Kind == "reply" && e.Status == "error" && e.T < dead.T);
        });
    }

    [Fact]
    public void TransientFailuresBackOffAndRetryUntilTheySucceed()
    {
        var hops = cycle.Traversals;
        var retries = hops.Where(e => e.Kind == "retry").ToList();
        Assert.NotEmpty(retries);

        foreach (var retry in retries)
        {
            Assert.Equal(retry.From, retry.To);
            Assert.Equal("ok", retry.Status);
            var expected = Timing.BackoffBaseMs * Math.Pow(2, retry.Attrs!.Attempt - 1);
            Assert.InRange(retry.Duration, expected * (1 - Timing.BackoffJitter) - 0.1, expected * (1 + Timing.BackoffJitter) + 0.1);
            Assert.InRange(retry.Attrs.Attempt, 1, Timing.MaxAttempts - 1);

            // The next call goes out when the retry loop lands.
            var next = hops.First(e => e.Payload == retry.Payload && e.From == retry.From && e.T > retry.T);
            Assert.Equal(SimTime.Round(retry.T + retry.Duration), next.T);
            Assert.True(next.Kind is "call" or "write", $"after a retry came {next.Kind}");
        }

        var recovered = retries.Where(r => hops.Any(e => e.Payload == r.Payload && e.From == r.From && e.T > r.T && e.Kind == "publish")).ToList();
        Assert.True(recovered.Count > 5, $"only {recovered.Count} retried messages went on to publish");
    }

    [Fact]
    public void OutageDeadLettersAreErrorsDroppedIntoTheDlqOfTheFraudStagesQueue()
    {
        var edges = cycle.InitialModel["edges"]!.AsArray().OfType<JsonObject>()
            .Select(e => new VizEdge((string?)e["id"] ?? $"{e["from"]}->{e["to"]}", (string)e["from"]!, (string)e["to"]!, (string)e["kind"]!, (string?)e["fromPort"], (string?)e["toPort"]))
            .Concat(cycle.Events.OfType<EdgeAddEvent>().Select(e => e.Edge))
            .ToDictionary(e => e.Id);
        var dead = cycle.Traversals.Where(e => e.Kind == "enqueue" && e.Attrs?.Stage == "fraud").ToList();

        Assert.True(dead.Count(e => e.T is >= 65_000 and < 100_000) > 5, "the outage dead-lettered almost nothing");
        Assert.All(dead, e =>
        {
            Assert.Equal(("error", "payments.converted.dlq"), (e.Status, e.To));
            Assert.StartsWith("screener-", e.From);
            Assert.Equal(("dlq", "in"), (edges[$"{e.From}->payments.converted.dlq"].FromPort, edges[$"{e.From}->payments.converted.dlq"].ToPort));
        });
        var exhausted = dead.Where(e => e.Attrs!.Error == "RiskApiTimeoutException").ToList();
        Assert.NotEmpty(exhausted);
        Assert.All(exhausted, e => Assert.Equal(Timing.MaxAttempts, e.Attrs!.Attempt));
        Assert.Contains(cycle.Traversals, e => e.Kind == "call" && e.Status == "error" && e.Attrs!.Error == "RiskApiTimeoutException");
    }

    [Fact]
    public void ReplaySendsEachDeadLetterBackToTheQueueItFailedFrom()
    {
        var sim = TestScene.Simulation();
        var stages = TestScene.Load().Topology.Stages;
        var before = SimRunner.Run(sim, 110_000, 100).OfType<TraversalEvent>().ToList();
        var waiting = sim.Snapshot().Stages.ToDictionary(s => s.Dlq, s => s.DlqDepth);
        Assert.True(waiting.Values.Sum() > 5, $"only {waiting.Values.Sum()} dead letters to replay");
        Assert.True(waiting.Count(w => w.Value > 0) >= 2, "dead letters in fewer than two DLQs");

        sim.ReplayDlq();
        var after = sim.DrainEvents().Concat(SimRunner.Run(sim, 200_000, 100)).OfType<TraversalEvent>().ToList();

        Assert.Equal(waiting.Values.Sum(), after.Count(e => e.Kind == "move"));
        foreach (var stage in stages)
        {
            // each DLQ moves its own letters back into its own queue, oldest first, at its own pace
            var moved = after.Where(e => e.Kind == "move" && e.From == stage.Dlq).ToList();
            Assert.Equal(waiting[stage.Dlq], moved.Count);
            Assert.All(moved, e => Assert.Equal(stage.Input, e.To));
            Assert.All(moved.Zip(moved.Skip(1)), p => Assert.True(p.Second.T - p.First.T >= 200, "faster than 5/s"));
            if (moved.Count > 0) Assert.Equal(110_000, moved[0].T);
            var landingOrder = before.Where(e => e.Kind == "enqueue" && e.To == stage.Dlq).OrderBy(e => SimTime.Round(e.T + e.Duration)).Select(e => e.Payload).Take(waiting[stage.Dlq]);
            Assert.Equal(landingOrder, moved.Select(e => e.Payload));

            // the stage that failed takes each one up again, after it has landed
            foreach (var move in moved)
                Assert.Contains(after, e => e.Kind == "consume" && e.From == stage.Input && e.Payload == move.Payload && e.T >= SimTime.Round(move.T + move.Duration));
        }

        // Poison stays poison: replayed malformed payments fail at the first stage again.
        var replayed = after.Where(e => e.Kind == "move").Select(e => e.Payload).ToHashSet();
        var poison = before.Where(e => e.Kind == "enqueue" && e.Attrs?.Error == "InvalidCardDataException" && replayed.Contains(e.Payload)).Select(e => e.Payload).ToList();
        Assert.NotEmpty(poison);
        Assert.All(poison, payload => Assert.Contains(after, e => e.Kind == "enqueue" && e.To == "payments.received.dlq" && e.Payload == payload && e.Attrs?.Error == "InvalidCardDataException"));
        Assert.Equal(waiting.Values.Sum(), sim.Snapshot().Totals.Replayed);
    }

    [Fact]
    public void PurgeRemovesOnlyDeadLettersThatHaveLanded()
    {
        var sim = TestScene.Simulation();
        SimRunner.Run(sim, 66_000, 100);
        while (sim.Now < 120_000 && sim.Snapshot().Totals is { DlqDepth: 0 } or { DlqInTransit: 0 }) sim.AdvanceBy(10);
        sim.DrainEvents();
        var before = sim.Snapshot().Totals;
        Assert.True(before is { DlqDepth: > 0, DlqInTransit: > 0 }, "never had dead letters both landed and in flight");

        sim.PurgeDlq();

        // one clear per DLQ
        var purges = sim.DrainEvents();
        Assert.Equal<VizEvent>([.. TestScene.Load().Topology.Stages.Select(s => new PrimitiveOpEvent(SimTime.Floor(sim.Now), s.Dlq, "clear"))], purges);
        var after = sim.Snapshot().Totals;
        Assert.Equal((0, before.DlqInTransit, before.DlqDepth), (after.DlqDepth, after.DlqInTransit, after.Purged));
        Assert.All(sim.Snapshot().Stages, s => Assert.Equal(0, s.DlqDepth));
        Assert.True(sim.Conservation().Balanced);

        sim.AdvanceBy(Timing.DeadLetter.MaxMs);
        Assert.True(sim.Snapshot().Totals.DlqDepth >= before.DlqInTransit, "the dead letters in flight did not land after the purge");
    }
}
