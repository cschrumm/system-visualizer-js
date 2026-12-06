using AdvancedSample.Simulation;

namespace AdvancedSample;

/// <summary>
/// The payments pipeline scene (<c>Data/pipeline.json</c>), read and checked once at
/// startup: a bad id in its <c>x-pipeline</c> wiring fails the app before any page loads.
/// </summary>
public sealed class PipelineSceneStore
{
    private readonly Lazy<PipelineScene> _scene;

    public PipelineSceneStore(IWebHostEnvironment env)
        : this(() => PipelineScene.Parse(File.ReadAllText(Path.Combine(env.ContentRootPath, "Data", "pipeline.json"))))
    {
    }

    /// <summary>A store over any scene source (tests).</summary>
    internal PipelineSceneStore(Func<PipelineScene> load) => _scene = new(load);

    public PipelineScene Scene => _scene.Value;
}
