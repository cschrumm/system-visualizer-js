using System.Text.Json.Nodes;
using AdvancedSample.Simulation;

namespace AdvancedSample.Tests;

/// <summary>The scene the web app serves (linked into the test output).</summary>
internal static class TestScene
{
    public static string Json { get; } = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Data", "pipeline.json"));

    public static PipelineScene Load() => PipelineScene.Parse(Json);

    /// <summary>The scene JSON with <paramref name="edit"/> applied to its parsed form.</summary>
    public static string Edited(Action<JsonObject> edit)
    {
        var root = JsonNode.Parse(Json)!.AsObject();
        edit(root);
        return root.ToJsonString();
    }

    public static PipelineSimulation Simulation(int seed = 7, Action<SimulationOptions>? configure = null)
    {
        var options = new SimulationOptions { Seed = seed };
        configure?.Invoke(options);
        return new PipelineSimulation(Load(), options);
    }
}

/// <summary>A command issued at a sim time.</summary>
internal sealed record SimCommand(double At, string Name, Action<PipelineSimulation> Apply);

/// <summary>Drives a simulation in fixed steps, landing exactly on command times, and collects its events.</summary>
internal static class SimRunner
{
    /// <summary>
    /// Advances to <paramref name="until"/> in steps of <paramref name="step"/> ms, issuing each command
    /// at its time; <paramref name="afterStep"/> sees every step's events. Returns all events.
    /// </summary>
    public static List<VizEvent> Run(PipelineSimulation sim, double until, double step,
        IEnumerable<SimCommand>? commands = null, Action<PipelineSimulation, IReadOnlyList<VizEvent>>? afterStep = null)
    {
        var events = new List<VizEvent>();
        var pending = new Queue<SimCommand>((commands ?? []).Where(c => c.At >= sim.Now).OrderBy(c => c.At));
        while (sim.Now < until)
        {
            var target = Math.Min(until, sim.Now + step);
            if (pending.TryPeek(out var next) && next.At < target) target = next.At;
            sim.AdvanceTo(target);
            while (pending.TryPeek(out var due) && due.At <= sim.Now) pending.Dequeue().Apply(sim);
            var batch = sim.DrainEvents();
            events.AddRange(batch);
            afterStep?.Invoke(sim, batch);
        }
        return events;
    }

    /// <summary>
    /// Every operator action in one script, shifted by <paramref name="offset"/> ms: with the default
    /// autopilot cycle (surge at 40 s, outage at 65 s) it covers replay and purge of the DLQ (also
    /// mid-replay), feed changes, a manual surge, two chaos presets, speed markers and the autopilot
    /// switched back on.
    /// </summary>
    public static IReadOnlyList<SimCommand> Script(double offset = 0) =>
    [
        new(offset + 100_000, "replay", s => s.ReplayDlq()),
        new(offset + 104_000, "purge", s => s.PurgeDlq()),
        new(offset + 120_000, "rate 5", s => s.SetFeedRate(5)),
        new(offset + 125_000, "speed 0.5", s => s.MarkSpeed(0.5, false)),
        new(offset + 130_000, "surge", s => s.StartSurge()),
        new(offset + 150_000, "outage on", s => s.SetChaos("risk-outage", true)),
        new(offset + 165_000, "sql on", s => s.SetChaos("sql-throttling", true)),
        new(offset + 175_000, "outage off", s => s.SetChaos("risk-outage", false)),
        new(offset + 180_000, "sql off", s => s.SetChaos("sql-throttling", false)),
        new(offset + 185_000, "replay", s => s.ReplayDlq()),
        new(offset + 186_500, "purge mid-replay", s => s.PurgeDlq()),
        new(offset + 190_000, "rate 2.4", s => s.SetFeedRate(2.4)),
        new(offset + 200_000, "pause marker", s => s.MarkSpeed(0, true)),
        new(offset + 210_000, "autopilot", s => s.SetAutopilot(true)),
        new(offset + 240_000, "replay", s => s.ReplayDlq()),
    ];

    public static string Serialize(IEnumerable<VizEvent> events) => string.Join('\n', events.Select(VizJson.Serialize));
}
