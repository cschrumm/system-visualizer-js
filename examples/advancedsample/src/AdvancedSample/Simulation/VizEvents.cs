using System.Buffers;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace AdvancedSample.Simulation;

/// <summary>An event of the systemviz stream; <see cref="T"/> is its sim time in milliseconds.</summary>
public abstract record VizEvent([property: JsonPropertyOrder(-10), JsonConverter(typeof(SimTimeJsonConverter))] double T);

/// <summary>
/// One message hop along an edge (<c>{from}->{to}</c>). The kind picks the queue operation in
/// systemviz: publish/enqueue add <see cref="Payload"/> to the target queue when the particle lands
/// (t + duration); consume removes the head of the source queue when it starts. A reply travels
/// back along the call or write edge.
/// </summary>
public sealed record TraversalEvent(
    double T,
    string From,
    string To,
    string Kind,
    string Status,
    [property: JsonConverter(typeof(SimTimeJsonConverter))] double Duration,
    int Size,
    string Payload,
    string TraceId,
    TraversalAttrs? Attrs = null) : VizEvent(T);

/// <summary>Why a hop failed or looped: the stage, the exception and the attempt it ended.</summary>
public sealed record TraversalAttrs(string Stage, string Error, int Attempt);

/// <summary>An event identified by its <c>type</c>: a structural change, a primitive operation or a stream marker.</summary>
public abstract record TypedEvent(double T, [property: JsonPropertyOrder(-9)] string Type) : VizEvent(T);

/// <summary>A worker instance joins its pool.</summary>
public sealed record NodeAddEvent(double T, VizNode Node) : TypedEvent(T, "node.add");

/// <summary>A patch to a node (lifecycle colour and the running indicator).</summary>
public sealed record NodeUpdateEvent(double T, string Id, NodePatch Patch) : TypedEvent(T, "node.update");

/// <summary>A worker instance leaves; systemviz drops its edges with it.</summary>
public sealed record NodeRemoveEvent(double T, string Id) : TypedEvent(T, "node.remove");

/// <summary>An edge of a new instance.</summary>
public sealed record EdgeAddEvent(double T, VizEdge Edge) : TypedEvent(T, "edge.add");

/// <summary>A patch to a pool group (its label).</summary>
public sealed record GroupUpdateEvent(double T, string Id, GroupPatch Patch) : TypedEvent(T, "group.update");

/// <summary>A queue operation that is not carried by a particle (the DLQ purge).</summary>
public sealed record PrimitiveOpEvent(double T, string Id, string Op) : TypedEvent(T, "primitive.op");

/// <summary>Queue depths as the screen should show them at <see cref="VizEvent.T"/> (arrived messages only).</summary>
public sealed record CheckpointEvent(double T, IReadOnlyDictionary<string, int> Depths) : TypedEvent(T, "sim.checkpoint");

/// <summary>The playback speed or pause state changes at <see cref="VizEvent.T"/>.</summary>
public sealed record SpeedEvent(double T, double Speed, bool Paused) : TypedEvent(T, "sim.speed");

/// <summary>A runtime node; ports are always objects.</summary>
public sealed record VizNode(
    string Id,
    string Kind,
    string Label,
    string Layer,
    string Parent,
    double Width,
    double Height,
    double Depth,
    IReadOnlyList<InstancePort> Ports,
    VizStyle Style,
    bool? LongRunning = null);

/// <summary>A runtime edge; its id is always <c>{from}->{to}</c>.</summary>
public sealed record VizEdge(string Id, string From, string To, string Kind, string? FromPort = null, string? ToPort = null);

/// <summary>Node style overrides.</summary>
public sealed record VizStyle(string Color);

/// <summary>Fields of a node to change.</summary>
public sealed record NodePatch(VizStyle? Style = null, bool? LongRunning = null);

/// <summary>Fields of a group to change.</summary>
public sealed record GroupPatch(string Label);

/// <summary>Writes times and durations rounded to 0.1 ms.</summary>
internal sealed class SimTimeJsonConverter : JsonConverter<double>
{
    public override double Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) => reader.GetDouble();

    public override void Write(Utf8JsonWriter writer, double value, JsonSerializerOptions options) => writer.WriteNumberValue(SimTime.Round(value));
}

/// <summary>Source-generated serialization metadata for the stream.</summary>
[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull)]
[JsonSerializable(typeof(TraversalEvent))]
[JsonSerializable(typeof(NodeAddEvent))]
[JsonSerializable(typeof(NodeUpdateEvent))]
[JsonSerializable(typeof(NodeRemoveEvent))]
[JsonSerializable(typeof(EdgeAddEvent))]
[JsonSerializable(typeof(GroupUpdateEvent))]
[JsonSerializable(typeof(PrimitiveOpEvent))]
[JsonSerializable(typeof(CheckpointEvent))]
[JsonSerializable(typeof(SpeedEvent))]
internal sealed partial class VizJsonContext : JsonSerializerContext;

/// <summary>
/// The JSON the page receives: camelCase, nulls omitted, times rounded to 0.1 ms and non-ASCII
/// text (the pool labels' "·" and "−") written as is.
/// </summary>
public static class VizJson
{
    private static readonly JsonSerializerOptions Options = new()
    {
        TypeInfoResolver = VizJsonContext.Default,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private static readonly JsonWriterOptions WriterOptions = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary><c>{"type":"batch","epoch":…,"now":…,"events":[…]}</c></summary>
    public static string Batch(int epoch, double now, IReadOnlyList<VizEvent> events) => Write(w =>
    {
        w.WriteString("type", "batch");
        w.WriteNumber("epoch", epoch);
        w.WriteNumber("now", SimTime.Round(now));
        w.WriteStartArray("events");
        foreach (var e in events) JsonSerializer.Serialize(w, e, Options.GetTypeInfo(e.GetType()));
        w.WriteEndArray();
    });

    /// <summary><c>{"type":"reset","epoch":…,"t":…,"speed":…,"paused":…,"model":{…}}</c></summary>
    public static string Reset(int epoch, double t, double speed, bool paused, JsonObject model) => Write(w =>
    {
        w.WriteString("type", "reset");
        w.WriteNumber("epoch", epoch);
        w.WriteNumber("t", SimTime.Round(t));
        w.WriteNumber("speed", speed);
        w.WriteBoolean("paused", paused);
        w.WritePropertyName("model");
        model.WriteTo(w, Options);
    });

    /// <summary>One event as it appears inside a batch.</summary>
    public static string Serialize(VizEvent e) => JsonSerializer.Serialize(e, Options.GetTypeInfo(e.GetType()));

    /// <summary>A DTO as a JSON node (for composing scenes).</summary>
    internal static JsonNode ToNode<T>(T value) => JsonSerializer.SerializeToNode(value, Options.GetTypeInfo(typeof(T)))!;

    private static string Write(Action<Utf8JsonWriter> body)
    {
        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer, WriterOptions))
        {
            writer.WriteStartObject();
            body(writer);
            writer.WriteEndObject();
        }
        return Encoding.UTF8.GetString(buffer.WrittenSpan);
    }
}
