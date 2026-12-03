using System.Net;
using System.Text.Json;
using ComicPlatform.Application.Abstractions;
using ComicPlatform.Infrastructure.Processing;
using ComicPlatform.IntegrationTests.Infrastructure;
using Microsoft.Extensions.DependencyInjection;

namespace ComicPlatform.IntegrationTests;

public class ScheduledPublishingTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    private readonly Scenario _s = new(factory);

    private async Task<ApiClient> OwnerAsync() =>
        (await _s.CreateHouseAsync(await _s.AdminAsync(), "Nhóm " + Guid.NewGuid().ToString("N")[..6], "chu_" + Guid.NewGuid().ToString("N")[..8])).Owner;

    private Task RunSchedulerAsync() => factory.Services.GetRequiredService<ScheduledPublishService>().RunOnceAsync(CancellationToken.None);

    private static string Iso(DateTimeOffset at) => at.ToString("O", System.Globalization.CultureInfo.InvariantCulture);

    private static Task<JsonElement> ScheduleAsync(ApiClient owner, Guid chapterId, DateTimeOffset? at, HttpStatusCode expected = HttpStatusCode.OK) =>
        owner.PutAsync($"/api/translation-house/chapters/{chapterId}/schedule", new { publishAt = at is null ? null : Iso(at.Value) }, expected);

    private static Task<JsonElement> DetailAsync(ApiClient owner, Guid chapterId) => owner.GetAsync($"/api/translation-house/chapters/{chapterId}");

    /// <summary>Schedules a few seconds ahead (the API refuses past times) and waits until that time has passed.</summary>
    private static async Task ScheduleSoonAsync(ApiClient owner, Guid chapterId)
    {
        await ScheduleAsync(owner, chapterId, DateTimeOffset.UtcNow.AddSeconds(1));
        await Task.Delay(1500);
    }

    [Fact]
    public async Task Ready_chapter_is_published_when_its_time_comes_and_not_before()
    {
        var owner = await OwnerAsync();
        var comicId = await _s.CreateComicAsync(owner, "Hẹn Giờ " + Guid.NewGuid().ToString("N")[..6], "Hành động");
        var chapterId = await _s.CreateChapterAsync(owner, comicId, 1);
        await _s.UploadAndWaitAsync(owner, chapterId);

        var later = DateTimeOffset.UtcNow.AddHours(1);
        var scheduled = await ScheduleAsync(owner, chapterId, later);
        Assert.Equal("ready", scheduled.Str("status"));
        Assert.Equal(later.ToUnixTimeSeconds(), scheduled.GetProperty("scheduledPublishAt").GetDateTimeOffset().ToUnixTimeSeconds());

        await RunSchedulerAsync();
        Assert.Equal("ready", (await DetailAsync(owner, chapterId)).Str("status"));
        await _s.Anonymous().ProblemAsync(HttpMethod.Get, $"/api/chapters/{chapterId}/reader", null, HttpStatusCode.NotFound);

        await ScheduleSoonAsync(owner, chapterId);
        await RunSchedulerAsync();

        var detail = await DetailAsync(owner, chapterId);
        Assert.Equal("published", detail.Str("status"));
        Assert.Equal(JsonValueKind.Null, detail.GetProperty("scheduledPublishAt").ValueKind);
        await _s.Anonymous().GetAsync($"/api/chapters/{chapterId}/reader");
        var comic = await _s.Anonymous().GetAsync($"/api/comics/{comicId}");
        Assert.Equal(1, comic.Int("chapterCount"));
    }

    [Fact]
    public async Task Draft_scheduled_before_upload_waits_for_processing_then_publishes()
    {
        var owner = await OwnerAsync();
        var comicId = await _s.CreateComicAsync(owner, "Chờ Xử Lý " + Guid.NewGuid().ToString("N")[..6], "Hành động");
        var chapterId = await _s.CreateChapterAsync(owner, comicId, 1);

        await ScheduleSoonAsync(owner, chapterId);
        await RunSchedulerAsync();
        var waiting = await DetailAsync(owner, chapterId);
        Assert.Equal("draft", waiting.Str("status"));
        Assert.NotEqual(JsonValueKind.Null, waiting.GetProperty("scheduledPublishAt").ValueKind); // kept while nothing is processed

        await _s.UploadAndWaitAsync(owner, chapterId);
        await RunSchedulerAsync();
        Assert.Equal("published", (await DetailAsync(owner, chapterId)).Str("status"));
    }

    [Fact]
    public async Task Schedule_validation_cancel_and_permissions()
    {
        var owner = await OwnerAsync();
        var (_, publishedId) = await _s.PublishedChapterAsync(owner, "Đã Đăng " + Guid.NewGuid().ToString("N")[..6]);

        // Nothing new to publish for an already public chapter.
        Assert.Equal("nothing_to_schedule", await owner.ProblemAsync(HttpMethod.Put, $"/api/translation-house/chapters/{publishedId}/schedule",
            new { publishAt = Iso(DateTimeOffset.UtcNow.AddHours(1)) }, HttpStatusCode.Conflict));

        var comicId = await _s.CreateComicAsync(owner, "Kiểm Tra " + Guid.NewGuid().ToString("N")[..6], "Hành động");
        var chapterId = await _s.CreateChapterAsync(owner, comicId, 1);
        await owner.ProblemAsync(HttpMethod.Put, $"/api/translation-house/chapters/{chapterId}/schedule",
            new { publishAt = Iso(DateTimeOffset.UtcNow.AddHours(-2)) }, HttpStatusCode.BadRequest);
        await owner.ProblemAsync(HttpMethod.Put, $"/api/translation-house/chapters/{chapterId}/schedule",
            new { publishAt = Iso(DateTimeOffset.UtcNow.AddDays(400)) }, HttpStatusCode.BadRequest);

        await ScheduleAsync(owner, chapterId, DateTimeOffset.UtcNow.AddDays(3));
        var canceled = await ScheduleAsync(owner, chapterId, null);
        Assert.Equal(JsonValueKind.Null, canceled.GetProperty("scheduledPublishAt").ValueKind);

        // Another house cannot schedule this chapter.
        var other = await OwnerAsync();
        await other.ProblemAsync(HttpMethod.Put, $"/api/translation-house/chapters/{chapterId}/schedule",
            new { publishAt = Iso(DateTimeOffset.UtcNow.AddHours(1)) }, HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Bulk_schedule_sets_and_clears_times_for_many_chapters()
    {
        var owner = await OwnerAsync();
        var comicId = await _s.CreateComicAsync(owner, "Hàng Loạt " + Guid.NewGuid().ToString("N")[..6], "Hành động");
        var ids = new List<Guid>();
        for (var n = 1; n <= 3; n++)
        {
            ids.Add(await _s.CreateChapterAsync(owner, comicId, n));
        }

        var start = DateTimeOffset.UtcNow.AddDays(1);
        var url = $"/api/translation-house/comics/{comicId}/chapters/schedule";
        var list = await owner.PutAsync(url, new { items = ids.Select((id, i) => new { chapterId = id, publishAt = Iso(start.AddHours(i * 12)) }) });
        var byId = list.EnumerateArray().ToDictionary(c => c.Id(), c => c.GetProperty("scheduledPublishAt"));
        for (var i = 0; i < ids.Count; i++)
        {
            Assert.Equal(start.AddHours(i * 12).ToUnixTimeSeconds(), byId[ids[i]].GetDateTimeOffset().ToUnixTimeSeconds());
        }

        // One invalid time rejects the whole batch.
        await owner.ProblemAsync(HttpMethod.Put, url, new { items = new object[]
        {
            new { chapterId = ids[0], publishAt = Iso(start) },
            new { chapterId = ids[1], publishAt = Iso(DateTimeOffset.UtcNow.AddDays(-1)) },
        } }, HttpStatusCode.BadRequest);

        // A chapter of another comic is not accepted.
        var otherComic = await _s.CreateComicAsync(owner, "Khác " + Guid.NewGuid().ToString("N")[..6], "Hành động");
        var foreign = await _s.CreateChapterAsync(owner, otherComic, 1);
        await owner.ProblemAsync(HttpMethod.Put, url, new { items = new[] { new { chapterId = foreign, publishAt = Iso(start) } } }, HttpStatusCode.NotFound);

        var cleared = await owner.PutAsync(url, new { items = ids.Select(id => new { chapterId = id, publishAt = (string?)null }) });
        Assert.All(cleared.EnumerateArray(), c => Assert.Equal(JsonValueKind.Null, c.GetProperty("scheduledPublishAt").ValueKind));
    }

    [Fact]
    public async Task Schedule_that_cannot_be_carried_out_is_dropped_with_the_reason()
    {
        var owner = await OwnerAsync();
        var comicId = await _s.CreateComicAsync(owner, "Mất Tệp " + Guid.NewGuid().ToString("N")[..6], "Hành động");
        var chapterId = await _s.CreateChapterAsync(owner, comicId, 1);
        await _s.UploadAndWaitAsync(owner, chapterId);

        File.Delete(factory.Services.GetRequiredService<IStoragePaths>().PackagePath(comicId, chapterId, 1));
        await ScheduleSoonAsync(owner, chapterId);
        await RunSchedulerAsync();

        var detail = await DetailAsync(owner, chapterId);
        Assert.Equal("ready", detail.Str("status"));
        Assert.Equal(JsonValueKind.Null, detail.GetProperty("scheduledPublishAt").ValueKind);
        Assert.Contains("Không tìm thấy tệp gói chương", detail.Str("scheduleError"));
    }
}
