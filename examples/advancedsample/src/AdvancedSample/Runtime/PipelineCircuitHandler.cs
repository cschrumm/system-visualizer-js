using Microsoft.AspNetCore.Components.Server.Circuits;

namespace AdvancedSample.Runtime;

/// <summary>
/// Pauses the tab's simulation while its circuit has lost the connection, and on
/// reconnect resumes it with a fresh model snapshot, so the page never plays a
/// gap. Scoped like the session: one per circuit.
/// </summary>
public sealed class PipelineCircuitHandler(PipelineSession session) : CircuitHandler
{
    public override Task OnConnectionDownAsync(Circuit circuit, CancellationToken cancellationToken)
    {
        session.Post(new SimCommand.Pause(PauseReasons.Disconnected));
        return Task.CompletedTask;
    }

    public override Task OnConnectionUpAsync(Circuit circuit, CancellationToken cancellationToken)
    {
        session.Post(new SimCommand.Resync());
        session.Post(new SimCommand.Resume(PauseReasons.Disconnected));
        return Task.CompletedTask;
    }
}
