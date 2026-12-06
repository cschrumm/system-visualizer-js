using System.Text.Json.Nodes;
using AdvancedSample.Simulation;
using AdvancedSample.Tests;

[assembly: AssemblyFixture(typeof(ScriptedRun))]

namespace AdvancedSample.Tests;

/// <summary>
/// Five sim minutes of the full operator script (autopilot surge and outage, replays, purges,
/// manual surge and chaos), run once for the whole test assembly: the events, the wire batches
/// and the model the page would have loaded at t = 0.
/// </summary>
public sealed class ScriptedRun
{
    private readonly Lazy<StreamMirror> _mirror;

    public ScriptedRun()
    {
        var sim = TestScene.Simulation();
        InitialModel = sim.ComposeScene();
        var batches = new List<string>();
        Events = SimRunner.Run(sim, 300_000, 100, SimRunner.Script(), (s, batch) => batches.Add(VizJson.Batch(1, s.Now, batch)));
        Batches = batches;
        _mirror = new(() =>
        {
            var mirror = new StreamMirror(InitialModel, new SimulationOptions().Timing.DeliverySlackMs);
            foreach (var batch in Batches) mirror.ApplyBatch(batch);
            return mirror;
        });
    }

    public JsonObject InitialModel { get; }

    public IReadOnlyList<VizEvent> Events { get; }

    public IReadOnlyList<string> Batches { get; }

    public IEnumerable<TraversalEvent> Traversals => Events.OfType<TraversalEvent>();

    /// <summary>The wire stream replayed through the library mirror.</summary>
    internal StreamMirror Mirror => _mirror.Value;
}
