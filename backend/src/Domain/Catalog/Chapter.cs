using ComicPlatform.Domain.Common;

namespace ComicPlatform.Domain.Catalog;

public enum ChapterStatus
{
    /// <summary>Created, no content uploaded yet.</summary>
    Draft = 0,

    /// <summary>A processing job is queued/running and no version is public.</summary>
    Processing = 1,

    /// <summary>A package is built (on the block volume) and waiting to be published.</summary>
    Ready = 2,

    /// <summary>Public. A newer version may be processing or ready in the background.</summary>
    Published = 3,

    /// <summary>Was public, withdrawn by the house. Its last package can be re-published.</summary>
    Unpublished = 4,

    /// <summary>The last processing attempt failed and nothing is public.</summary>
    Failed = 5,
}

/// <summary>
/// Chapter aggregate root. All lifecycle transitions go through these methods so the
/// state machine is enforced in one place (and unit-tested).
/// </summary>
public sealed class Chapter
{
    private Chapter()
    {
    }

    public Chapter(Guid comicId, decimal chapterNumber, string? title, DateTimeOffset now)
    {
        Id = Guid.CreateVersion7();
        ComicId = comicId;
        ChapterNumber = chapterNumber;
        Title = title;
        Status = ChapterStatus.Draft;
        CreatedAt = now;
        UpdatedAt = now;
    }

    public Guid Id { get; private set; }
    public Guid ComicId { get; private set; }
    public decimal ChapterNumber { get; private set; }
    public string? Title { get; private set; }
    public ChapterStatus Status { get; private set; }
    public Guid? PublishedPackageId { get; private set; }
    public int LatestPackageVersion { get; private set; }
    public int PageCount { get; private set; }
    public DateTimeOffset? PublishedAt { get; private set; }

    /// <summary>
    /// When set, the scheduler publishes the newest processed version at (or after) this time. If processing is
    /// not finished by then, the chapter is published as soon as it is.
    /// </summary>
    public DateTimeOffset? ScheduledPublishAt { get; private set; }

    /// <summary>House member who set the schedule (for the audit trail).</summary>
    public Guid? ScheduledById { get; private set; }

    /// <summary>Why the last scheduled publish was abandoned (shown to the house until rescheduled or published).</summary>
    public string? ScheduleError { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }
    public DateTimeOffset UpdatedAt { get; private set; }
    public uint Version { get; private set; }

    public Comic? Comic { get; private set; }

    public bool IsPublished => Status == ChapterStatus.Published;

    public bool CanDelete => Status is not (ChapterStatus.Published or ChapterStatus.Processing);

    public const int ScheduleErrorMaxLength = 300;

    public void SchedulePublish(DateTimeOffset publishAt, Guid? byUserId, DateTimeOffset now)
    {
        ScheduledPublishAt = publishAt;
        ScheduledById = byUserId;
        ScheduleError = null;
        UpdatedAt = now;
    }

    public void CancelSchedule(DateTimeOffset now)
    {
        ScheduledPublishAt = null;
        ScheduledById = null;
        UpdatedAt = now;
    }

    /// <summary>Drops a schedule that cannot be carried out, keeping the reason for the house to see.</summary>
    public void AbandonSchedule(string reason, DateTimeOffset now)
    {
        CancelSchedule(now);
        ScheduleError = reason.Length > ScheduleErrorMaxLength ? reason[..ScheduleErrorMaxLength] : reason;
    }

    public void UpdateDetails(decimal chapterNumber, string? title, DateTimeOffset now)
    {
        ChapterNumber = chapterNumber;
        Title = title;
        UpdatedAt = now;
    }

    /// <summary>Starts processing a new upload and returns the new package version number.</summary>
    public int BeginProcessing(DateTimeOffset now)
    {
        if (Status == ChapterStatus.Processing)
        {
            throw new DomainException("chapter_processing", "Chương đang được xử lý, vui lòng đợi hoàn tất.");
        }

        // A published chapter stays public while the new version is processed.
        if (Status != ChapterStatus.Published)
        {
            Status = ChapterStatus.Processing;
        }

        LatestPackageVersion++;
        UpdatedAt = now;
        return LatestPackageVersion;
    }

    public void CompleteProcessing(DateTimeOffset now)
    {
        if (Status == ChapterStatus.Processing)
        {
            Status = ChapterStatus.Ready;
        }

        UpdatedAt = now;
    }

    public void FailProcessing(DateTimeOffset now)
    {
        if (Status == ChapterStatus.Processing)
        {
            Status = ChapterStatus.Failed;
        }

        UpdatedAt = now;
    }

    /// <summary>Re-queues a failed job (retry).</summary>
    public void RetryProcessing(DateTimeOffset now)
    {
        if (Status == ChapterStatus.Failed)
        {
            Status = ChapterStatus.Processing;
        }

        UpdatedAt = now;
    }

    public void Publish(Guid packageId, int pageCount, DateTimeOffset now)
    {
        if (Status is ChapterStatus.Draft or ChapterStatus.Processing or ChapterStatus.Failed)
        {
            throw new DomainException("chapter_not_ready", "Chương chưa có bản đã xử lý xong để đăng.");
        }

        if (Status == ChapterStatus.Published && PublishedPackageId == packageId)
        {
            throw new DomainException("chapter_already_published", "Phiên bản này đã được đăng.");
        }

        PublishedPackageId = packageId;
        PageCount = pageCount;
        Status = ChapterStatus.Published;
        PublishedAt ??= now;
        ScheduledPublishAt = null;
        ScheduledById = null;
        ScheduleError = null;
        UpdatedAt = now;
    }

    public void Unpublish(DateTimeOffset now)
    {
        if (Status != ChapterStatus.Published)
        {
            throw new DomainException("chapter_not_published", "Chương chưa được đăng.");
        }

        Status = ChapterStatus.Unpublished;
        PublishedPackageId = null;
        ScheduledPublishAt = null;
        ScheduledById = null;
        UpdatedAt = now;
    }
}
