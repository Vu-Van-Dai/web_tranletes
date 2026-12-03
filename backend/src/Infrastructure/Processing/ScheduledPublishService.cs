using ComicPlatform.Application.Abstractions;
using ComicPlatform.Application.Common;
using ComicPlatform.Application.Publishing;
using ComicPlatform.Domain.Catalog;
using ComicPlatform.Domain.Publishing;
using ComicPlatform.Domain.Tenancy;
using ComicPlatform.Infrastructure.Configuration;
using ComicPlatform.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace ComicPlatform.Infrastructure.Processing;

/// <summary>
/// Publishes chapters whose scheduled time has come, through the same path as the "publish" button
/// (object store upload, version swap, comic stats, audit). Each chapter runs in its own scope with the
/// tenant context set to the chapter's house, so the usual tenant filters and guards still apply.
/// A chapter whose processing is not finished yet stays scheduled and is published once it is ready;
/// one that can never be published (e.g. its package file is gone) has its schedule dropped with the reason.
/// </summary>
public sealed class ScheduledPublishService(
    IServiceScopeFactory scopes,
    IDistributedLock locks,
    ProcessingSettings settings,
    TimeProvider clock,
    ILogger<ScheduledPublishService> logger) : BackgroundService
{
    private const int BatchSize = 50;

    /// <summary>One scheduler at a time, should several API instances share the database.</summary>
    private const string LockKey = "scheduled-publish";

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(settings.ScheduleInterval);
        do
        {
            try
            {
                // A full batch published means more may be due (e.g. a large bulk schedule): keep going.
                while (await RunOnceAsync(stoppingToken) >= BatchSize && !stoppingToken.IsCancellationRequested)
                {
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Scheduled publishing run failed");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false));
    }

    private sealed record DueChapter(Guid ChapterId, Guid HouseId, Guid? ScheduledById);

    /// <summary>Publishes one batch of due chapters; returns how many were published.</summary>
    public async Task<int> RunOnceAsync(CancellationToken ct)
    {
        await using var _ = await locks.AcquireAsync(LockKey, ct);

        var due = await FindDueAsync(ct);
        var published = 0;
        foreach (var chapter in due)
        {
            try
            {
                await using var scope = CreateHouseScope(chapter);
                var outcome = await scope.ServiceProvider.GetRequiredService<PublishingService>().PublishScheduledAsync(chapter.ChapterId, ct);
                if (outcome == ScheduledPublishOutcome.Published)
                {
                    published++;
                }
            }
            catch (AppException ex) when (ex.Status is >= 400 and < 500)
            {
                // Not something waiting will fix (missing package file, chapter state changed): stop retrying.
                await AbandonAsync(chapter, ex.Message, ct);
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                // Object store unreachable, concurrent edit, …: keep the schedule and retry on the next run.
                logger.LogWarning(ex, "Scheduled publish of chapter {ChapterId} failed, will retry", chapter.ChapterId);
            }
        }

        if (published > 0)
        {
            logger.LogInformation("Published {Count} scheduled chapter(s)", published);
        }

        return published;
    }

    private async Task<List<DueChapter>> FindDueAsync(CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var now = clock.GetUtcNow();

        var packages = db.ChapterPackages.IgnoreQueryFilters([QueryFilters.Tenant]);
        var jobs = db.ProcessingJobs.IgnoreQueryFilters([QueryFilters.Tenant]);

        // Only chapters that can be published right now, so chapters still processing never crowd out the batch.
        return await db.Chapters.IgnoreQueryFilters([QueryFilters.Tenant])
            .Where(ch => ch.ScheduledPublishAt != null && ch.ScheduledPublishAt <= now
                && ch.Comic!.DeletedAt == null
                && ch.Comic.TranslationHouse!.Status == HouseStatus.Active
                && packages.Any(p => p.ChapterId == ch.Id && p.Status == PackageStatus.Ready)
                && !jobs.Any(j => j.ChapterId == ch.Id && (j.Status == JobStatus.Queued || j.Status == JobStatus.Running)))
            .OrderBy(ch => ch.ScheduledPublishAt)
            .ThenBy(ch => ch.ComicId)
            .ThenBy(ch => ch.ChapterNumber)
            .Select(ch => new DueChapter(ch.Id, ch.Comic!.TranslationHouseId, ch.ScheduledById))
            .Take(BatchSize)
            .ToListAsync(ct);
    }

    private AsyncServiceScope CreateHouseScope(DueChapter chapter)
    {
        var scope = scopes.CreateAsyncScope();
        scope.ServiceProvider.GetRequiredService<TenantContext>()
            .Set(chapter.HouseId, chapter.ScheduledById ?? Guid.Empty, Guid.Empty, HouseRole.Staff, HousePermissions.PublishChapters);
        return scope;
    }

    private async Task AbandonAsync(DueChapter chapter, string reason, CancellationToken ct)
    {
        try
        {
            await using var scope = CreateHouseScope(chapter);
            await scope.ServiceProvider.GetRequiredService<PublishingService>().AbandonScheduleAsync(chapter.ChapterId, reason, ct);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning(ex, "Could not record the failed schedule of chapter {ChapterId}", chapter.ChapterId);
        }
    }
}
