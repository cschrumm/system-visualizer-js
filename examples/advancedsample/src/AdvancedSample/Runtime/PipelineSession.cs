using System.Threading.Channels;
using AdvancedSample.Simulation;
using Microsoft.Extensions.Options;

namespace AdvancedSample.Runtime;

/// <summary>What the HUD shows about the session itself (next to the simulation's own snapshot).</summary>
public sealed record SessionStatus(double Speed, PauseReasons Paused, int Epoch, string? Error)
{
    public bool IsPaused => Paused != PauseReasons.None;
}

/// <summary>
/// One running simulation per browser tab (a scoped service, so one per Blazor circuit).
/// A single loop owns the simulation: every 100 ms it applies the queued commands,
/// advances sim time by the real time elapsed × speed, and writes the events as one
/// pre-serialized <c>batch</c> message to <see cref="Stream"/>; every 250 ms it publishes
/// an immutable HUD snapshot. Speed and pause changes travel in the stream as
/// <c>sim.speed</c> markers, so the page applies them at the exact sim time.
/// </summary>
public sealed class PipelineSession : IAsyncDisposable
{
    /// <summary>Loop period, real ms.</summary>
    public static readonly TimeSpan Tick = TimeSpan.FromMilliseconds(100);
    private const double MaxStepMs = 250;
    private const double SnapshotEveryMs = 250;
    private const double HeartbeatEveryMs = 1000;
    /// <summary>Unread messages past which the session pauses until the page catches up...</summary>
    private const int BacklogLimit = 30;
    /// <summary>...to this many (heartbeats keep coming while paused).</summary>
    private const int BacklogResume = 2;

    private readonly PipelineSceneStore _scenes;
    private readonly SimulationOptions _options;
    private readonly TimeProvider _time;
    private readonly ILogger<PipelineSession> _log;
    private readonly Channel<SimCommand> _commands = Channel.CreateUnbounded<SimCommand>(new() { SingleReader = true });
    // multi-reader options on purpose: only that channel can count its backlog (CanCount), which the guard reads
    private readonly Channel<string> _stream = Channel.CreateUnbounded<string>(new() { SingleWriter = true });
    private readonly CancellationTokenSource _stop = new();
    private Task? _loop;
    private PipelineSimulation? _sim;
    private double _speed = 1;
    private PauseReasons _paused;
    private int _epoch;
    private string? _error;
    private double _sinceSnapshot = SnapshotEveryMs;
    private double _sinceBatch;
    private HudState? _hud;
    private long _version;

    public PipelineSession(PipelineSceneStore scenes, IOptions<SimulationOptions> options, TimeProvider time, ILogger<PipelineSession> log)
    {
        _scenes = scenes;
        _options = options.Value;
        _time = time;
        _log = log;
    }

    /// <summary>Messages for the page, in order: <c>reset</c> (a model snapshot) and <c>batch</c> (events).</summary>
    public ChannelReader<string> Stream => _stream.Reader;

    /// <summary>The latest HUD snapshot, or null before the first tick. Safe to read from any thread.</summary>
    public HudState? Hud => Volatile.Read(ref _hud);

    /// <summary>Start the loop (once; later calls do nothing).</summary>
    public void Start()
    {
        _loop ??= Task.Run(() => RunAsync(_stop.Token));
    }

    /// <summary>Queue a command for the next tick. Thread-safe.</summary>
    public void Post(SimCommand command) => _commands.Writer.TryWrite(command);

    private async Task RunAsync(CancellationToken ct)
    {
        try
        {
            Begin();
            using var timer = new PeriodicTimer(Tick, _time);
            var last = _time.GetTimestamp();
            while (await timer.WaitForNextTickAsync(ct))
            {
                var now = _time.GetTimestamp();
                Step(Math.Min(_time.GetElapsedTime(last, now).TotalMilliseconds, MaxStepMs));
                last = now;
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        catch (Exception e)
        {
            // the HUD shows the error; the page keeps the last picture
            _log.LogError(e, "The pipeline simulation stopped");
            _error = e.Message;
            PublishHud();
        }
        finally
        {
            _stream.Writer.TryComplete();
        }
    }

    /// <summary>What the loop does first: a simulation and its reset message (tests call it, then <see cref="Step"/>).</summary>
    internal void Begin() => NewSimulation();

    /// <summary>One loop iteration: commands, sim time, the batch, the backlog guard, the HUD snapshot.</summary>
    internal void Step(double realMs)
    {
        while (_commands.Reader.TryRead(out var command)) Apply(command);
        var sim = _sim!;
        if (_paused == PauseReasons.None) sim.AdvanceBy(realMs * _speed);
        _sinceBatch += realMs;
        var events = sim.DrainEvents();
        if (events.Count > 0 || _sinceBatch >= HeartbeatEveryMs)
        {
            _stream.Writer.TryWrite(VizJson.Batch(_epoch, sim.Now, events));
            _sinceBatch = 0;
        }
        // a page that stops reading (slow link, busy tab) would otherwise fall ever further behind
        var backlog = _stream.Reader.CanCount ? _stream.Reader.Count : 0;
        if (backlog > BacklogLimit && !_paused.HasFlag(PauseReasons.ClientLagging)) Apply(new SimCommand.Pause(PauseReasons.ClientLagging));
        else if (backlog <= BacklogResume && _paused.HasFlag(PauseReasons.ClientLagging)) Apply(new SimCommand.Resume(PauseReasons.ClientLagging));
        _sinceSnapshot += realMs;
        if (_sinceSnapshot >= SnapshotEveryMs)
        {
            _sinceSnapshot = 0;
            PublishHud();
        }
    }

    private void Apply(SimCommand command)
    {
        var sim = _sim!;
        switch (command)
        {
            case SimCommand.SetSpeed s:
                _speed = Math.Clamp(s.Speed, 0.05, 4);
                MarkSpeed();
                break;
            case SimCommand.Pause p:
                SetPaused(_paused | p.Reason);
                break;
            case SimCommand.Resume r:
                SetPaused(_paused & ~r.Reason);
                break;
            case SimCommand.SetFeedRate f:
                sim.SetFeedRate(f.PerSecond);
                break;
            case SimCommand.Surge:
                sim.StartSurge();
                break;
            case SimCommand.SetChaos c:
                sim.SetChaos(c.Preset, c.On);
                break;
            case SimCommand.SetAutopilot a:
                sim.SetAutopilot(a.On);
                break;
            case SimCommand.ReplayDlq:
                sim.ReplayDlq();
                break;
            case SimCommand.PurgeDlq:
                sim.PurgeDlq();
                break;
            case SimCommand.Reset:
                NewSimulation();
                break;
            case SimCommand.Resync:
                SendReset();
                break;
        }
        _sinceSnapshot = SnapshotEveryMs; // show the change on the next tick
    }

    private void SetPaused(PauseReasons paused)
    {
        var was = _paused != PauseReasons.None;
        _paused = paused;
        if (was != (paused != PauseReasons.None)) MarkSpeed();
    }

    private void MarkSpeed() => _sim!.MarkSpeed(_speed, _paused != PauseReasons.None);

    /// <summary>A fresh simulation from the scene, and a reset message for the page.</summary>
    private void NewSimulation()
    {
        _sim = new PipelineSimulation(_scenes.Scene, _options);
        SendReset();
    }

    /// <summary>
    /// The model as it stands, under a new epoch: the page reloads it and drops any batch
    /// of an older epoch still on its way.
    /// </summary>
    private void SendReset()
    {
        var sim = _sim!;
        sim.DrainEvents(); // already reflected in the composed model
        _epoch++;
        _stream.Writer.TryWrite(VizJson.Reset(_epoch, sim.Now, _speed, _paused != PauseReasons.None, sim.ComposeScene()));
        _sinceBatch = 0;
    }

    private void PublishHud()
    {
        var sim = _sim;
        if (sim is null) return;
        var hud = new HudState(++_version, sim.Snapshot(), new SessionStatus(_speed, _paused, _epoch, _error));
        Volatile.Write(ref _hud, hud);
    }

    public async ValueTask DisposeAsync()
    {
        await _stop.CancelAsync();
        if (_loop is not null)
        {
            try { await _loop; }
            catch (OperationCanceledException) { }
        }
        _stop.Dispose();
    }
}

/// <summary>One HUD frame: the simulation's snapshot and the session's own status, with a version that changes on every publish.</summary>
public sealed record HudState(long Version, PipelineSnapshot Pipeline, SessionStatus Session);
