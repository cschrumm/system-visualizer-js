namespace AdvancedSample.Simulation;

/// <summary>
/// The wiring of the payments pipeline, read from the scene's <c>x-pipeline</c> block: which node
/// feeds which queue, the stages with their pools and dependencies, the dead-letter lane and the
/// template for runtime worker instances.
/// </summary>
public sealed record PipelineTopology(
    FeedTopology Feed,
    IReadOnlyList<StageTopology> Stages,
    DlqTopology Dlq,
    QueuePorts QueuePorts,
    InstanceTemplate Instance)
{
    /// <summary>Every queue in flow order: the stage inputs, the last output if any, then the DLQ.</summary>
    public IReadOnlyList<string> Queues { get; } =
        Stages.Select(s => s.Input)
            .Concat(Stages.Select(s => s.Output).OfType<string>())
            .Append(Dlq.Node)
            .Distinct()
            .ToArray();
}

/// <summary>The feed node and the queue it publishes to.</summary>
public sealed record FeedTopology(string Node, string Queue, string FromPort, string ToPort);

/// <summary>
/// One stage: a pool of instances named <c>{Prefix}-{n}</c> consuming <see cref="Input"/>, calling
/// (or writing to) <see cref="Dependency"/> and publishing to <see cref="Output"/>; the last stage has
/// no output and commits to its dependency.
/// </summary>
public sealed record StageTopology(
    string Id,
    string Label,
    string App,
    string Prefix,
    string Pool,
    string Layer,
    string Input,
    string? Output,
    string Dependency,
    string DependencyLabel,
    string DependencyKind,
    string? DependencyPort,
    string DlqPort);

/// <summary>The dead-letter queue, its replayer and where replayed messages go.</summary>
public sealed record DlqTopology(string Node, string Replayer, string ReplayTo, string ReplayPort, string OutPort);

/// <summary>Port ids every queue (and instance) uses for its way in and out.</summary>
public sealed record QueuePorts(string In, string Out);

/// <summary>What a runtime worker instance looks like and which of its ports face which way.</summary>
public sealed record InstanceTemplate(
    string Kind,
    double Width,
    double Height,
    double Depth,
    IReadOnlyList<InstancePort> Ports,
    InstanceColors Colors,
    string InPort,
    string OutPort,
    string DlqPort);

/// <summary>A port of a runtime instance (always an object: the string shorthand is expanded only at load).</summary>
public sealed record InstancePort(string Id, string Side, double Position);

/// <summary>Instance colours by lifecycle: dim while starting, lit when ready, amber while draining.</summary>
public sealed record InstanceColors(string Starting, string Ready, string Draining);
