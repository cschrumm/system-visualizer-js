namespace AdvancedSample.Components;

/// <summary>How <see cref="SystemVizView"/> creates its visualizer. Serialized to the JS side as camelCase JSON.</summary>
public sealed record SystemVizOptions
{
    /// <summary><c>three</c> (WebGL) or <c>svg</c>.</summary>
    public string Renderer { get; init; } = "three";

    /// <summary><c>perspective</c> or <c>orthographic</c> (top view); three.js renderer only.</summary>
    public string Camera { get; init; } = "perspective";

    /// <summary>Base theme: <c>dark</c> or <c>light</c>.</summary>
    public string Theme { get; init; } = "dark";

    /// <summary>Theme fields to override on top of <see cref="Theme"/> (background, layer, particle, item, ...).</summary>
    public object? ThemeOverrides { get; init; }

    /// <summary>Draw the translucent layer planes (off when the model has a lit ground).</summary>
    public bool LayerPlanes { get; init; } = true;

    /// <summary>Cap on the device pixel ratio, to keep the GPU cost of large screens bounded.</summary>
    public double MaxPixelRatio { get; init; } = 2;

    /// <summary>Passed to <c>createSystemViz({ traffic })</c> unchanged (mode, maxParticles, timeScale, ...).</summary>
    public object? Traffic { get; init; }

    /// <summary>
    /// Stream mode: when set, the view plays the messages given to <see cref="SystemVizView.PushAsync"/>
    /// (<c>reset</c> and <c>batch</c> messages stamped with sim time) through a playout buffer.
    /// When null, the view shows the static <see cref="SystemVizView.Model"/>.
    /// </summary>
    public PlayoutOptions? Playout { get; init; }

    /// <summary>How often <see cref="SystemVizView.OnFrameStats"/> fires, in ms (0 turns it off).</summary>
    public int FrameStatsIntervalMs { get; init; } = 1000;

    /// <summary>
    /// Node kinds that keep their own color instead of heating up with traffic: a dead-letter
    /// queue only ever receives error traffic, and queues show their load as items anyway.
    /// </summary>
    public string[] HeatExemptKinds { get; init; } = [];
}

/// <summary>Tuning of the JS playout buffer (see <c>wwwroot/js/playout.js</c>).</summary>
public sealed record PlayoutOptions
{
    /// <summary>Real milliseconds the page stays behind the server, so batches can arrive out of step.</summary>
    public double Latency { get; init; } = 250;

    /// <summary>Lag in real milliseconds past which the page asks for a resync.</summary>
    public double HardResync { get; init; } = 2500;
}

/// <summary>Rendering and playout health, reported by the JS side about once a second.</summary>
public sealed record VizFrameStats
{
    public double Fps { get; init; }
    public int Particles { get; init; }
    public double EventsPerSecond { get; init; }
    /// <summary>Real ms the playout clock trails the server.</summary>
    public double Lag { get; init; }
    /// <summary>Current playout rate (the sim speed with its drift correction; 0 while holding or paused).</summary>
    public double Rate { get; init; }
    public bool Holding { get; init; }
    public int Pending { get; init; }
    public int Late { get; init; }
    public int GuardHeals { get; init; }
    public int Corrections { get; init; }
    public int Unroutable { get; init; }
    public int MaxDiff { get; init; }
}
