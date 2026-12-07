using System.IO.Compression;
using System.Runtime.CompilerServices;
using System.Text;
using AdvancedSample.Simulation;

namespace AdvancedSample.Tests;

/// <summary>
/// A recorded stream, replayed by the root vitest suite through the page's playout and a headless
/// systemviz (test/scenario/advanced-example.test.js): the bridge between the C# simulation and
/// the JS library. This test keeps the recording in step with the simulation; after an intended
/// change, regenerate it with <c>UPDATE_GOLDEN=1 dotnet test</c>.
/// </summary>
public class GoldenStreamTests
{
    private const string FixtureName = "advanced-stream.golden.json.gz";

    /// <summary>
    /// 40 sim seconds at 1×, cut into the 100 ms batches the session sends. The pools scale out under
    /// the base feed; more poison payments and fatal FX and SQL errors than the defaults, plus a Risk
    /// API outage from 8 s to 14 s, give every stage's DLQ dead letters; then a quiet feed lets the
    /// pools drain and scale in (with a quicker scale-in window); the DLQs send their letters back to
    /// their queues at 30 s and are purged at 37 s.
    /// </summary>
    internal static string Record()
    {
        var options = new SimulationOptions { Seed = 11 };
        options.Autopilot.Enabled = false;
        options.Autoscaling.ScaleInWindowMs = 6000;
        options.Autoscaling.ScaleInIntervalMs = 2000;
        options.Feed.PoisonRate = 0.1;
        options.Dependencies["fx-rates-api"].FatalRate = 0.08;
        options.Dependencies["sqlserver"].FatalRate = 0.08;
        var sim = new PipelineSimulation(TestScene.Load(), options);
        var messages = new List<string> { VizJson.Reset(1, 0, 1, false, sim.ComposeScene()) };
        for (var step = 1; step <= 400; step++)
        {
            sim.AdvanceTo(step * 100.0);
            switch (step)
            {
                case 80:
                    sim.SetChaos("risk-outage", true);
                    break;
                case 140:
                    sim.SetChaos("risk-outage", false);
                    sim.SetFeedRate(0.3);
                    break;
                case 300:
                    sim.ReplayDlq();
                    break;
                case 370:
                    sim.PurgeDlq();
                    break;
            }
            messages.Add(VizJson.Batch(1, sim.Now, sim.DrainEvents()));
        }
        return "[\n" + string.Join(",\n", messages) + "\n]\n";
    }

    [Fact]
    public void TheRecordedStreamMatchesTheSimulation()
    {
        var path = Path.Combine(FixtureDirectory(), FixtureName);
        var current = Record();
        if (Environment.GetEnvironmentVariable("UPDATE_GOLDEN") == "1")
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            using var file = File.Create(path);
            using var gzip = new GZipStream(file, CompressionLevel.SmallestSize);
            gzip.Write(Encoding.UTF8.GetBytes(current));
            return;
        }
        Assert.True(File.Exists(path), $"{path} is missing: run UPDATE_GOLDEN=1 dotnet test");
        using var input = new GZipStream(File.OpenRead(path), CompressionMode.Decompress);
        using var reader = new StreamReader(input, Encoding.UTF8);
        var recorded = reader.ReadToEnd();
        Assert.True(recorded == current, "The simulation's stream changed: if that is intended, run UPDATE_GOLDEN=1 dotnet test and commit the fixture.");
    }

    [Fact]
    public void TheRecordingCoversScalingFailuresReplayAndPurge()
    {
        var stream = Record();
        Assert.Contains("\"type\":\"node.add\"", stream);
        Assert.Contains("\"type\":\"node.remove\"", stream);
        Assert.Contains("\"kind\":\"retry\"", stream);
        foreach (var stage in TestScene.Load().Topology.Stages)
        {
            // every DLQ receives dead letters and sends some back to its own queue
            Assert.Contains($"\"to\":\"{stage.Dlq}\",\"kind\":\"enqueue\"", stream);
            Assert.Contains($"\"from\":\"{stage.Dlq}\",\"to\":\"{stage.Input}\",\"kind\":\"move\"", stream);
        }
        Assert.Contains("\"op\":\"clear\"", stream);
        Assert.Contains("\"type\":\"sim.checkpoint\"", stream);
    }

    private static string FixtureDirectory([CallerFilePath] string source = "") => Path.Combine(Path.GetDirectoryName(source)!, "Fixtures");
}
