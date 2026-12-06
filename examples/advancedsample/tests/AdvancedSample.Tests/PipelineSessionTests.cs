using System.Text.Json.Nodes;
using AdvancedSample.Runtime;
using AdvancedSample.Simulation;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using Command = AdvancedSample.Runtime.SimCommand;

namespace AdvancedSample.Tests;

/// <summary>The per-tab session: real time × speed, pause reasons, in-stream markers, resets and the backlog guard.</summary>
public class PipelineSessionTests
{
    private static PipelineSession Session(TimeProvider? time = null, Action<SimulationOptions>? configure = null)
    {
        var options = new SimulationOptions();
        configure?.Invoke(options);
        return new PipelineSession(new PipelineSceneStore(TestScene.Load), Options.Create(options), time ?? TimeProvider.System, NullLogger<PipelineSession>.Instance);
    }

    /// <summary>Every message written so far, parsed.</summary>
    private static List<JsonObject> Drain(PipelineSession session)
    {
        var messages = new List<JsonObject>();
        while (session.Stream.TryRead(out var json)) messages.Add(JsonNode.Parse(json)!.AsObject());
        return messages;
    }

    private static IEnumerable<JsonObject> Events(IEnumerable<JsonObject> batches) =>
        batches.Where(m => (string?)m["type"] == "batch").SelectMany(m => m["events"]!.AsArray().Select(e => e!.AsObject()));

    [Fact]
    public void BeginSendsTheFirstModelAsResetEpochOne()
    {
        var session = Session();
        session.Begin();
        var first = Drain(session).First();
        Assert.Equal(("reset", 1, 0.0, 1.0, false), ((string?)first["type"], (int)first["epoch"]!, (double)first["t"]!, (double)first["speed"]!, (bool)first["paused"]!));
        Assert.NotNull(first["model"]!["nodes"]);
        Assert.Null(first["model"]!["x-pipeline"]);
    }

    [Fact]
    public async Task SimTimeAdvancesByRealTimeTimesTheSpeed()
    {
        await using var session = Session();
        session.Begin();
        session.Step(100);
        Assert.Equal(100, session.Hud!.Pipeline.Now, 1);
        session.Post(new Command.SetSpeed(2));
        session.Step(100);
        Assert.Equal(300, session.Hud!.Pipeline.Now, 1);
        session.Post(new Command.SetSpeed(0.25));
        session.Step(200);
        Assert.Equal(350, session.Hud!.Pipeline.Now, 1);
        // the speed changes went into the stream, at the sim time they took effect
        var markers = Events(Drain(session)).Where(e => (string?)e["type"] == "sim.speed").Select(e => ((double)e["t"]!, (double)e["speed"]!)).ToList();
        Assert.Equal([(100.0, 2.0), (300.0, 0.25)], markers);
    }

    [Fact]
    public async Task PauseReasonsStackAndTheClockStopsUntilNoneIsLeft()
    {
        await using var session = Session();
        session.Begin();
        session.Step(100);
        session.Post(new Command.Pause(PauseReasons.User));
        session.Post(new Command.Pause(PauseReasons.Hidden));
        session.Step(500);
        Assert.Equal(100, session.Hud!.Pipeline.Now, 1);
        Assert.Equal(PauseReasons.User | PauseReasons.Hidden, session.Hud.Session.Paused);
        // the tab comes back, but the user's pause holds
        session.Post(new Command.Resume(PauseReasons.Hidden));
        session.Step(500);
        Assert.Equal(100, session.Hud!.Pipeline.Now, 1);
        session.Post(new Command.Resume(PauseReasons.User));
        session.Step(100);
        Assert.Equal(200, session.Hud!.Pipeline.Now, 1);
        // one marker when the clock stopped and one when it started again, nothing for the second reason
        var markers = Events(Drain(session)).Where(e => (string?)e["type"] == "sim.speed").Select(e => ((double)e["t"]!, (bool)e["paused"]!)).ToList();
        Assert.Equal([(100.0, true), (100.0, false)], markers);
    }

    [Fact]
    public async Task ResetStartsOverUnderANewEpochAndResyncResendsTheRunningModel()
    {
        await using var session = Session();
        session.Begin();
        for (var i = 0; i < 50; i++) session.Step(100);
        Drain(session);

        session.Post(new Command.Resync());
        session.Step(100);
        var resync = Drain(session);
        Assert.Equal(("reset", 2), ((string?)resync[0]["type"], (int)resync[0]["epoch"]!));
        Assert.Equal(5000, (double)resync[0]["t"]!, 1);
        Assert.All(resync.Skip(1), m => Assert.Equal(2, (int)m["epoch"]!));
        // the running model carries the instances the autoscaler added
        var nodes = resync[0]["model"]!["nodes"]!.AsArray().Select(n => (string)n!["id"]!).ToList();
        Assert.Contains(nodes, id => id.StartsWith("authorizer-", StringComparison.Ordinal));

        session.Post(new Command.Reset());
        session.Step(100);
        var reset = Drain(session);
        Assert.Equal(("reset", 3, 0.0), ((string?)reset[0]["type"], (int)reset[0]["epoch"]!, (double)reset[0]["t"]!));
        Assert.Equal(100, session.Hud!.Pipeline.Now, 1);
    }

    [Fact]
    public async Task APageThatStopsReadingPausesTheSessionUntilItCatchesUp()
    {
        await using var session = Session();
        session.Begin();
        // nobody reads the stream: messages pile up until the guard stops the clock
        var steps = 0;
        while (steps < 400 && !(session.Hud?.Session.Paused.HasFlag(PauseReasons.ClientLagging) ?? false))
        {
            session.Step(100);
            steps++;
        }
        Assert.True(session.Hud!.Session.Paused.HasFlag(PauseReasons.ClientLagging), $"not paused after {steps} steps");
        Assert.True(session.Stream.Count > 30);
        var frozen = session.Hud.Pipeline.Now;
        session.Step(100);
        Assert.Equal(frozen, session.Hud!.Pipeline.Now, 1);
        Drain(session);
        session.Step(100);
        Assert.False(session.Hud!.Session.IsPaused);
    }

    [Fact]
    public async Task TheLoopRunsOnTheTimeProvider()
    {
        var time = new FakeTimeProvider();
        await using var session = Session(time);
        session.Start();
        // the loop starts on the thread pool: wait for its reset message, then let fake time pass
        var reset = await ReadAsync(session);
        Assert.Equal("reset", (string?)reset["type"]);
        // one tick at a time, giving the loop a moment between them (ticks a loop misses coalesce)
        JsonObject? batch = null;
        for (var i = 0; i < 100 && batch is null; i++)
        {
            time.Advance(PipelineSession.Tick);
            await Task.Delay(5, TestContext.Current.CancellationToken);
            if (session.Stream.TryRead(out var json)) batch = JsonNode.Parse(json)!.AsObject();
        }
        Assert.NotNull(batch);
        Assert.Equal("batch", (string?)batch["type"]);
        Assert.True((double)batch["now"]! > 0);
    }

    private static async Task<JsonObject> ReadAsync(PipelineSession session)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var json = await session.Stream.ReadAsync(timeout.Token);
        return JsonNode.Parse(json)!.AsObject();
    }
}
