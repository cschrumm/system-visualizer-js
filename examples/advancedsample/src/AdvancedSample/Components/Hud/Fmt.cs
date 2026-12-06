using System.Globalization;

namespace AdvancedSample.Components.Hud;

/// <summary>Number formats shared by the HUD (invariant culture, compact where values grow).</summary>
public static class Fmt
{
    private static readonly CultureInfo C = CultureInfo.InvariantCulture;

    /// <summary>1,284 · 12.9K · 4.2M</summary>
    public static string Count(double v) => Math.Abs(v) switch
    {
        >= 1_000_000 => (v / 1_000_000).ToString("0.#", C) + "M",
        >= 10_000 => (v / 1_000).ToString("0.#", C) + "K",
        _ => v.ToString("#,0", C),
    };

    /// <summary>3.2 below ten, 14 above.</summary>
    public static string Rate(double v) => v.ToString(v >= 10 ? "0" : "0.0", C);

    /// <summary>840 ms below a second, 1.4 s above; an en dash without samples.</summary>
    public static string Ms(double? ms) => ms switch
    {
        null => "–",
        >= 1000 => (ms.Value / 1000).ToString("0.0", C) + " s",
        _ => ms.Value.ToString("0", C) + " ms",
    };

    /// <summary>Sim time as mm:ss.</summary>
    public static string Clock(double ms)
    {
        var t = TimeSpan.FromMilliseconds(ms);
        return t.TotalHours >= 1 ? t.ToString(@"h\:mm\:ss", C) : t.ToString(@"mm\:ss", C);
    }

    /// <summary>12.50 with the currency code, as the ledger stores it.</summary>
    public static string Money(decimal amount, string currency) => amount.ToString(amount >= 1000 ? "#,0" : "#,0.00", C) + " " + currency;

    public static string Percent(double v) => v.ToString(v >= 10 ? "0" : "0.0", C) + "%";
}
