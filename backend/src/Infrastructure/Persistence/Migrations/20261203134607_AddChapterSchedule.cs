using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ComicPlatform.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddChapterSchedule : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "schedule_error",
                table: "chapters",
                type: "character varying(300)",
                maxLength: 300,
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "scheduled_by_id",
                table: "chapters",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "scheduled_publish_at",
                table: "chapters",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_chapters_scheduled_publish_at",
                table: "chapters",
                column: "scheduled_publish_at",
                filter: "scheduled_publish_at IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_chapters_scheduled_publish_at",
                table: "chapters");

            migrationBuilder.DropColumn(
                name: "schedule_error",
                table: "chapters");

            migrationBuilder.DropColumn(
                name: "scheduled_by_id",
                table: "chapters");

            migrationBuilder.DropColumn(
                name: "scheduled_publish_at",
                table: "chapters");
        }
    }
}
