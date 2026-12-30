from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger

from app.config import Settings
from app.ingestion import run_ingestion


def build_scheduler(settings: Settings) -> AsyncIOScheduler:
    scheduler = AsyncIOScheduler(timezone=settings.timezone)

    async def primary_job() -> None:
        await run_ingestion(settings, job_type="primary_daily", sync_rosters=True)

    async def reconcile_job() -> None:
        await run_ingestion(settings, job_type="reconciliation", sync_rosters=False)

    # Primary ingestion: 2:30 AM America/New_York
    scheduler.add_job(
        primary_job,
        CronTrigger(
            hour=settings.primary_cron_hour,
            minute=settings.primary_cron_minute,
            timezone=settings.timezone,
        ),
        id="primary_daily_ingestion",
        replace_existing=True,
        coalesce=True,
        max_instances=1,
    )

    # Reconciliation: 6:00 AM America/New_York
    scheduler.add_job(
        reconcile_job,
        CronTrigger(
            hour=settings.reconcile_cron_hour,
            minute=settings.reconcile_cron_minute,
            timezone=settings.timezone,
        ),
        id="reconciliation_ingestion",
        replace_existing=True,
        coalesce=True,
        max_instances=1,
    )
    return scheduler
