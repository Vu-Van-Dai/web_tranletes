using System.Text.Json;
using System.Text.RegularExpressions;
using ComicPlatform.Application.Abstractions;
using ComicPlatform.Application.Auditing;
using ComicPlatform.Application.Common;
using ComicPlatform.Application.Publishing;
using ComicPlatform.Domain.Settings;
using Microsoft.EntityFrameworkCore;

namespace ComicPlatform.Application.Settings;

/// <summary>
/// One advertisement. Formats:
/// <list type="bullet">
/// <item><c>banner</c> — inline slot(s) on public pages: image + link, or ad-network HTML (sandboxed by default; approved direct banners require the global switch).</item>
/// <item><c>popup</c> — overlay panel; closable at once (<c>button</c>) or only after a countdown (<c>countdown</c>).</item>
/// <item><c>newtab</c> — opens <c>TargetUrl</c> in a new tab when the visitor clicks (browsers block it without a click):
/// <c>Trigger</c> "any" = the next click anywhere, "content" = clicks on a story, a chapter or a marked action button.
/// The clicked link still works normally in the current tab.</item>
/// <item><c>script</c> — ad-network code injected into public pages (popunder, social bar, auto ads…).</item>
/// </list>
/// Ads never render in the translation-house workspace or the admin area (enforced by the web app).
/// </summary>
public sealed record AdUnitDto(
    string Id,
    string Name,
    bool Enabled,
    string Format,
    string? ImageUrl,
    string? TargetUrl,
    string? Html,
    IReadOnlyList<string>? Slots,
    IReadOnlyList<string>? Pages,
    string? CloseMode,
    int? CountdownSeconds,
    int? DelaySeconds,
    int? FrequencyMinutes,
    string? Trigger = null,
    string? Provider = null,
    bool ScriptApproved = false,
    string? Device = null,
    int? Width = null,
    int? Height = null,
    int? Weight = null,
    string? PlacementId = null);

public sealed record AdProviderReport(string Provider, string Month, string Currency, long Impressions, decimal Revenue);

public sealed record AdsConfigDto(bool Enabled, IReadOnlyList<AdUnitDto> Units,
    IReadOnlyDictionary<string, bool>? ProviderEnabled = null, bool AllowDirectScripts = false,
    IReadOnlyList<AdProviderReport>? Reports = null)
{
    public static readonly AdsConfigDto Empty = new(false, []);
    public int SchemaVersion => 2;
}

public sealed partial class AdsService(IAppDbContext db, IMediaService media, IPublicUrls urls, StorageOutbox outbox, IAuditLogger audit, ICurrentUser currentUser, TimeProvider clock)
{
    public const int MaxUnits = 50;
    public const int MaxHtmlLength = 20_000;
    public static readonly IReadOnlySet<string> Providers = new HashSet<string>(StringComparer.Ordinal)
        { "direct", "custom", "adsense", "adsterra", "hilltopads", "clickadu", "monetag", "exoclick", "adcash", "other" };

    private static string ProviderOf(AdUnitDto unit) => unit.Provider ?? (unit.Format == "script" || unit.Html is not null ? "custom" : "direct");
    public static bool IsUnitAllowed(AdsConfigDto config, AdUnitDto unit) => config.Enabled && unit.Enabled &&
        !(config.ProviderEnabled?.TryGetValue(ProviderOf(unit), out var enabled) == true && !enabled) &&
        ProviderOf(unit) != "adsense" && (!RequiresDirectScript(unit) || config.AllowDirectScripts && unit.ScriptApproved);

    private static bool RequiresDirectScript(AdUnitDto unit) => unit.Format == "script" ||
        (unit.Format == "banner" && unit.Provider == "adcash") ||
        (unit.Format == "banner" && unit.ScriptApproved && !string.IsNullOrWhiteSpace(unit.Html) && string.IsNullOrWhiteSpace(unit.ImageUrl));

    public static readonly IReadOnlySet<string> Formats = new HashSet<string>(StringComparer.Ordinal) { "banner", "popup", "newtab", "script" };

    /// <summary>Inline banner positions rendered by the web app.</summary>
    public static readonly IReadOnlySet<string> Slots = new HashSet<string>(StringComparer.Ordinal)
    {
        "site_top", "site_bottom", "home_top", "home_middle", "browse_top", "comic_top", "comic_chapters", "house_top", "reader_top", "reader_bottom", "home_extra", "side_left", "side_right",
    };

    /// <summary>Public page groups a popup / new-tab / script ad can target (empty list = every public page).</summary>
    public static readonly IReadOnlySet<string> Pages = new HashSet<string>(StringComparer.Ordinal)
    {
        "home", "browse", "comic", "reader", "house", "library", "other",
    };

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public async Task<AdsConfigDto> GetAsync(CancellationToken ct) => Parse(await ReadRawAsync(db, ct));

    /// <summary>What visitors receive: only enabled units, nothing at all when ads are switched off.</summary>
    public async Task<AdsConfigDto> GetPublicAsync(CancellationToken ct)
    {
        var config = await GetAsync(ct);
        return config.Enabled ? config with { Units = config.Units.Where(u => IsUnitAllowed(config, u)).ToList(), Reports = null } : AdsConfigDto.Empty;
    }

    public async Task<AdsConfigDto> UpdateAsync(AdsConfigDto request, CancellationToken ct)
    {
        var clean = Validate(request);
        var json = JsonSerializer.Serialize(clean, Json);
        var oldRaw = await ReadRawAsync(db, ct);
        var now = clock.GetUtcNow();
        var row = await db.SystemSettings.FirstOrDefaultAsync(s => s.Key == SystemSetting.Ads, ct);
        if (row is null)
        {
            db.SystemSettings.Add(new SystemSetting(SystemSetting.Ads, json, now, currentUser.UserId));
        }
        else
        {
            row.Set(json, now, currentUser.UserId);
        }

        // Uploaded creatives that are no longer used are withdrawn (the outbox re-checks references first).
        var stillUsed = AdImageKeys(json).ToHashSet(StringComparer.Ordinal);
        foreach (var key in AdImageKeys(oldRaw ?? "").Where(k => !stillUsed.Contains(k)).Distinct())
        {
            outbox.Withdraw(key, null);
        }

        audit.Add(AuditActions.AdsUpdated, "settings", null, null, new { clean.Enabled, units = clean.Units.Count });
        await db.SaveChangesAsync(ct);
        return clean;
    }

    /// <summary>Stores an ad creative as WebP and returns its public URL (to be referenced from the config).</summary>
    public async Task<string> UploadImageAsync(Stream image, CancellationToken ct)
    {
        var stored = await media.StoreAdImageAsync(image, ct);
        return urls.ObjectUrl(stored.Key)!;
    }

    /// <summary>True when the saved ads config references the object key (used before serving/deleting it).</summary>
    public static async Task<bool> ReferencesAsync(IAppDbContext db, string key, CancellationToken ct) =>
        (await ReadRawAsync(db, ct))?.Contains(key, StringComparison.Ordinal) == true;

    private static async Task<string?> ReadRawAsync(IAppDbContext db, CancellationToken ct) =>
        await db.SystemSettings.AsNoTracking().Where(s => s.Key == SystemSetting.Ads).Select(s => s.Value).FirstOrDefaultAsync(ct);

    private static AdsConfigDto Parse(string? json)
    {
        if (string.IsNullOrEmpty(json))
        {
            return AdsConfigDto.Empty;
        }

        try
        {
            return JsonSerializer.Deserialize<AdsConfigDto>(json, Json) ?? AdsConfigDto.Empty;
        }
        catch (JsonException)
        {
            return AdsConfigDto.Empty;
        }
    }

    private static IEnumerable<string> AdImageKeys(string json) => AdKeyRegex().Matches(json).Select(m => m.Value);

    public static AdsConfigDto Validate(AdsConfigDto request)
    {
        var v = new Validator();
        var units = request.Units ?? [];
        v.Must(units.Count <= MaxUnits, "units", $"Tối đa {MaxUnits} quảng cáo.");
        v.ThrowIfInvalid();

        var providerEnabled = request.ProviderEnabled ?? new Dictionary<string, bool>();
        v.Must(providerEnabled.Count <= Providers.Count && providerEnabled.Keys.All(Providers.Contains), "providerEnabled", "Nhà cung cấp không hợp lệ.");
        var reports = request.Reports ?? [];
        v.Must(reports.Count <= 360, "reports", "Tối đa 360 báo cáo.");
        v.ThrowIfInvalid();
        var reportKeys = new HashSet<(string, string, string)>();
        foreach (var report in reports)
        {
            v.Must(report is not null && report.Provider is not null && Providers.Contains(report.Provider) &&
                report.Month is not null && Regex.IsMatch(report.Month, @"^\d{4}-(0[1-9]|1[0-2])$") &&
                report.Currency is not null && Regex.IsMatch(report.Currency, "^[A-Z]{3}$") &&
                report.Impressions is >= 0 and <= 1_000_000_000_000 && report.Revenue is >= 0 and <= 1_000_000_000_000m &&
                reportKeys.Add((report.Provider, report.Month, report.Currency)), "reports", "Báo cáo không hợp lệ hoặc trùng nhà cung cấp/tháng/tiền tệ.");
        }
        var result = new List<AdUnitDto>(units.Count);
        var ids = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < units.Count; i++)
        {
            var u = units[i];
            var f = $"units[{i}]";
            var format = u.Format?.Trim().ToLowerInvariant() ?? "";
            var provider = ProviderOf(u);
            v.Must(Providers.Contains(provider) && provider != "adsense", f + ".provider", "Nhà cung cấp không hợp lệ (AdSense Auto Ads cấu hình riêng).");
            v.Must(u.Id is not null && IdRegex().IsMatch(u.Id) && ids.Add(u.Id), f + ".id", "Mã quảng cáo không hợp lệ hoặc bị trùng.");
            v.Required(f + ".name", u.Name, "Tên quảng cáo").Length(f + ".name", u.Name, "Tên quảng cáo", 1, 100);
            v.Must(Formats.Contains(format), f + ".format", "Loại quảng cáo không hợp lệ.");
            // Uploaded creatives may be served from a relative URL (PUBLIC_IMAGE_URL=/cdn in development).
            if (u.ImageUrl is not { } image || !OwnAdImageRegex().IsMatch(image))
            {
                v.Url(f + ".imageUrl", u.ImageUrl, "Ảnh quảng cáo");
            }

            v.Url(f + ".targetUrl", u.TargetUrl, "Liên kết đích");
            v.MaxLength(f + ".html", u.Html, "Mã quảng cáo", MaxHtmlLength);

            var hasImage = !string.IsNullOrWhiteSpace(u.ImageUrl) && !string.IsNullOrWhiteSpace(u.TargetUrl);
            var hasHtml = !string.IsNullOrWhiteSpace(u.Html);
            var isAdcash = provider == "adcash";
            var validAdcashZone = Regex.IsMatch(u.PlacementId ?? "", @"^\d{1,20}$");
            v.Must(!isAdcash || format == "banner", f + ".format", "Adcash hiện chỉ hỗ trợ Display Banner.");
            v.Must(!isAdcash || validAdcashZone, f + ".placementId", "Adcash Display cần Zone ID dạng số.");
            v.Must(!isAdcash || (string.IsNullOrWhiteSpace(u.ImageUrl) && string.IsNullOrWhiteSpace(u.TargetUrl) && !hasHtml),
                f + ".html", "Adcash Display dùng Zone ID; không dán mã HTML, ảnh hoặc liên kết thủ công vào quảng cáo này.");
            var slots = (u.Slots ?? []).Distinct().ToList();
            var pages = (u.Pages ?? []).Distinct().ToList();
            switch (format)
            {
                case "banner":
                    v.Must(isAdcash ? validAdcashZone : hasImage || hasHtml, f + ".imageUrl",
                        isAdcash ? "Adcash Display cần Zone ID hợp lệ." : "Banner cần ảnh + liên kết đích, hoặc mã HTML của mạng quảng cáo.");
                    v.Must(slots.Count > 0 && slots.All(Slots.Contains), f + ".slots", "Hãy chọn ít nhất một vị trí hiển thị hợp lệ.");
                    break;
                case "popup":
                    v.Must(hasImage || hasHtml, f + ".imageUrl", "Pop-up cần ảnh + liên kết đích, hoặc mã HTML của mạng quảng cáo.");
                    v.Must(u.CloseMode is "button" or "countdown", f + ".closeMode", "Cách đóng pop-up không hợp lệ.");
                    v.Must(u.CloseMode != "countdown" || u.CountdownSeconds is >= 3 and <= 60, f + ".countdownSeconds", "Thời gian bắt buộc xem phải từ 3 đến 60 giây.");
                    break;
                case "newtab":
                    v.Must(!string.IsNullOrWhiteSpace(u.TargetUrl), f + ".targetUrl", "Hãy nhập liên kết sẽ mở trong tab mới.");
                    v.Must(u.Trigger is null or "any" or "content", f + ".trigger", "Cách kích hoạt không hợp lệ.");
                    break;
                case "script":
                    v.Must(hasHtml, f + ".html", "Hãy dán mã quảng cáo của mạng quảng cáo.");
                    v.Must(u.Trigger != "background" || (provider == "adsterra" && u.ScriptApproved),
                        f + ".trigger", "Chỉ dùng phạm vi vùng nền với mã Adsterra đã xác minh và phê duyệt.");
                    break;
            }

            v.Must(pages.All(Pages.Contains), f + ".pages", "Trang hiển thị không hợp lệ.");
            v.Must(u.DelaySeconds is null or >= 0 and <= 300, f + ".delaySeconds", "Độ trễ phải từ 0 đến 300 giây.");
            v.Must(u.FrequencyMinutes is null or >= 0 and <= 10_080, f + ".frequencyMinutes", "Tần suất phải từ 0 đến 10080 phút (7 ngày).");

            v.Must(u.Device is null or "all" or "desktop" or "mobile", f + ".device", "Thiết bị không hợp lệ.");
            v.Must((u.Width is null && u.Height is null) || (u.Width is >= 1 and <= 2000 && u.Height is >= 1 and <= 1200), f + ".width", "Cần cả chiều rộng và chiều cao hợp lệ.");
            v.Must(u.Weight is null or >= 1 and <= 100, f + ".weight", "Trọng số từ 1 đến 100.");
            v.MaxLength(f + ".placementId", u.PlacementId, "Placement ID", 80);
            result.Add(new AdUnitDto(
                u.Id ?? "",
                u.Name?.Trim() ?? "",
                u.Enabled,
                format,
                Clean(u.ImageUrl),
                Clean(u.TargetUrl),
                string.IsNullOrWhiteSpace(u.Html) ? null : u.Html.Trim(),
                format == "banner" ? slots : [],
                format == "banner" ? [] : pages,
                format == "popup" ? u.CloseMode : null,
                format == "popup" && u.CloseMode == "countdown" ? u.CountdownSeconds : null,
                u.DelaySeconds,
                u.FrequencyMinutes,
                format == "newtab" ? u.Trigger ?? "any" : format == "script" && provider == "adsterra" && u.ScriptApproved && u.Trigger == "background" ? "background" : null,
                provider, u.ScriptApproved && (format == "script" ||
                    (format == "banner" && ((hasHtml && !hasImage) || (isAdcash && validAdcashZone)))),
                u.Device, u.Width, u.Height, u.Weight, Clean(u.PlacementId)));
        }

        v.ThrowIfInvalid();
        return new AdsConfigDto(request.Enabled, result, providerEnabled, request.AllowDirectScripts, reports);
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    [GeneratedRegex("^[a-z0-9-]{1,40}$")]
    private static partial Regex IdRegex();

    [GeneratedRegex(@"ads/[0-9a-f]{16}\.webp")]
    private static partial Regex AdKeyRegex();

    [GeneratedRegex(@"^/[A-Za-z0-9/_-]*/ads/[0-9a-f]{16}\.webp$")]
    private static partial Regex OwnAdImageRegex();
}
