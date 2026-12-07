using AdvancedSample.Simulation;

namespace AdvancedSample.Tests;

public class DeliveryTests(ScriptedRun run)
{
    private static readonly double Slack = new SimulationOptions().Timing.DeliverySlackMs;

    [Fact]
    public void EveryConsumeFollowsTheDeliveryOfItsMessageBySlackOrMore()
    {
        var landed = new Dictionary<(string Queue, string Payload), double>();
        var consumes = 0;
        foreach (var hop in run.Traversals)
        {
            // a move (a DLQ sending a message back to its queue) takes from one queue and delivers to another
            if (hop.Kind is "consume" or "move")
            {
                Assert.True(landed.Remove((hop.From, hop.Payload), out var at), $"{hop.Payload} taken from {hop.From} at {hop.T} was never delivered there");
                Assert.True(SimTime.Round(at + Slack) <= hop.T, $"{hop.Payload} landed in {hop.From} at {at} but was taken at {hop.T}");
                consumes++;
            }
            if (hop.Kind is "publish" or "enqueue" or "move")
                landed.Add((hop.To, hop.Payload), SimTime.Round(hop.T + hop.Duration));
        }
        Assert.True(consumes > 3000, $"only {consumes} consumes");
    }

    [Fact]
    public void QueuesHandOutMessagesInTheOrderTheyLanded()
    {
        var mirror = run.Mirror;
        Assert.Empty(mirror.ProblemsIn("empty", "fifo", "slack"));
        Assert.True(mirror.Consumes > 3000, $"only {mirror.Consumes} consumes");
    }
}
