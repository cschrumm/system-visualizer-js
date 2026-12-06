using AdvancedSample;
using AdvancedSample.Components;
using AdvancedSample.Runtime;
using AdvancedSample.Simulation;
using Microsoft.AspNetCore.Components.Server.Circuits;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Options;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddRazorComponents()
    .AddInteractiveServerComponents();

// The page loads the systemviz bundle straight from the repository's build output
// (packages/systemviz/dist), so run `corepack pnpm build` in the repo root first.
// Override with the SYSTEMVIZ_DIST environment variable or the SystemViz:Dist setting.
var bundle = VizBundle.Resolve(builder.Configuration, builder.Environment);
builder.Services.AddSingleton(bundle);

// The payments simulation: one scene for the app, one running simulation per browser tab (circuit).
builder.Services.Configure<SimulationOptions>(builder.Configuration.GetSection("Simulation"));
builder.Services.AddSingleton<PipelineSceneStore>();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<PipelineSession>();
builder.Services.AddScoped<CircuitHandler, PipelineCircuitHandler>();

var app = builder.Build();

// a broken scene or simulation setting fails here, before any page is served
var scene = app.Services.GetRequiredService<PipelineSceneStore>().Scene;
var problems = app.Services.GetRequiredService<IOptions<SimulationOptions>>().Value.Validate(scene.Topology);
if (problems.Count > 0) throw new InvalidOperationException("Invalid Simulation settings: " + string.Join(" ", problems));

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Error", createScopeForErrors: true);
    app.UseHsts();
}
app.UseStatusCodePagesWithReExecute("/not-found", createScopeForStatusCodePages: true);
app.UseHttpsRedirection();

if (bundle.Available)
{
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(bundle.Directory),
        RequestPath = "/vendor/systemviz",
    });
}
else
{
    app.Logger.LogWarning("systemviz bundle not found at {Path}. Run `corepack pnpm install && corepack pnpm build` in the repository root.", bundle.BundlePath);
}

app.UseAntiforgery();
app.MapStaticAssets();
app.MapRazorComponents<App>()
    .AddInteractiveServerRenderMode();

app.Run();
