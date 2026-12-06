namespace AdvancedSample;

/// <summary>Where the systemviz browser bundle is served from.</summary>
public sealed record VizBundle(string Directory, bool Available)
{
    public const string FileName = "systemviz.iife.min.js";
    public const string Url = "/vendor/systemviz/" + FileName;

    public string BundlePath => Path.Combine(Directory, FileName);

    public static VizBundle Resolve(IConfiguration config, IWebHostEnvironment env)
    {
        var configured = Environment.GetEnvironmentVariable("SYSTEMVIZ_DIST") ?? config["SystemViz:Dist"];
        // ContentRoot is examples/advancedsample/src/AdvancedSample; the repo root is four levels up.
        var dir = Path.GetFullPath(configured ?? Path.Combine(env.ContentRootPath, "..", "..", "..", "..", "packages", "systemviz", "dist"));
        return new VizBundle(dir, File.Exists(Path.Combine(dir, FileName)));
    }
}
