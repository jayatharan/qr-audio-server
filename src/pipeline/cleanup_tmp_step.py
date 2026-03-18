import os
import shutil
from datetime import datetime, timezone

from motia import logger, queue
from motia.iii import get_instance

config = {
    "name": "CleanupTmp",
    "description": "Removes the extract directory from tmp once all processing is complete",
    "flows": ["file-processing-flow"],
    "triggers": [queue("source::audios-processed")],
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


async def handler(input, ctx):
    job_id = input.get("jobId")
    extract_dir = input.get("extractDir")

    if not extract_dir:
        logger.warn("No extractDir provided, skipping cleanup")
        return

    if not os.path.isdir(extract_dir):
        logger.warn("extractDir not found, nothing to clean", {"path": extract_dir})
    else:
        shutil.rmtree(extract_dir)
        logger.info("Tmp directory cleaned up", {"path": extract_dir})

    # Mark job complete
    job = await get_instance()._async_trigger({"function_id": "state::get", "payload": {"scope": "jobs", "key": job_id}})
    if job:
        now = _now()
        job["status"] = "complete"
        job["completedAt"] = now
        job["steps"]["cleanup"] = {"status": "done", "at": now}
        await get_instance()._async_trigger({"function_id": "state::set", "payload": {"scope": "jobs", "key": job_id, "value": job}})

    logger.info("Job complete", {"jobId": job_id})
