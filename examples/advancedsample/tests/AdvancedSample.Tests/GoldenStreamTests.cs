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
    /// the base feed; a Risk API outage from 8 s to 14 s sends payments to the DLQ; then a quiet feed
    /// lets the pools drain and scale in (with a quicker scale-in window); the DLQ is replayed at 30 s
    /// and purged at 37 s.
    /// </summary>
    internal static string Record()
    {
        var options = new SimulationOptions { Seed = 11 };
        options.Autopilot.Enabled = false;
        options.Autoscaling.ScaleInWindowMs = 6000;
        options.Autoscaling.ScaleInIntervalMs = 2000;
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
        Assert.Contains("\"to\":\"payments.dlq\"", stream);
        Assert.Contains("\"to\":\"dlq-replayer\"", stream);
        Assert.Contains("\"op\":\"clear\"", stream);
        Assert.Contains("\"type\":\"sim.checkpoint\"", stream);
    }

    private static string FixtureDirectory([CallerFilePath] string source = "") => Path.Combine(Path.GetDirectoryName(source)!, "Fixtures");
}
