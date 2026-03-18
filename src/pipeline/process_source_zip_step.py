import os
import zipfile
from datetime import datetime, timezone

from motia import logger, queue
from motia.iii import get_instance

TMP_DIR = os.path.join(os.getcwd(), "data", "files", "tmp")

config = {
    "name": "ProcessSourceZip",
    "description": "Extracts the uploaded ZIP file into data/tmp",
    "flows": ["file-processing-flow"],
    "triggers": [queue("source::zip-uploaded")],
    "enqueues": ["source::zip-extracted"],
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


async def _update_step(job_id: str, step: str, data: dict) -> None:
    job = await get_instance()._async_trigger({"function_id": "state::get", "payload": {"scope": "jobs", "key": job_id}})
    if job:
        job["steps"][step] = {"at": _now(), **data}
        await get_instance()._async_trigger({"function_id": "state::set", "payload": {"scope": "jobs", "key": job_id, "value": job}})


async def handler(input, ctx):
    job_id = input.get("jobId")
    zip_path = input.get("path")
    stored_name = input.get("storedName")
    original_name = input.get("originalName", stored_name)

    logger.info("Starting ZIP extraction", {"jobId": job_id, "zipPath": zip_path})
    await _update_step(job_id, "extract", {"status": "processing"})

    if not zip_path or not os.path.isfile(zip_path):
        _update_step(job_id, "extract", {"status": "failed", "error": "ZIP file not found"})
        logger.error("ZIP file not found", {"path": zip_path})
        return

    base_name = os.path.splitext(stored_name)[0] if stored_name else "extracted"
    extract_dir = os.path.join(TMP_DIR, base_name)
    os.makedirs(extract_dir, exist_ok=True)

    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            zf.extractall(extract_dir)
            extracted_files = zf.namelist()

        await _update_step(job_id, "extract", {"status": "done", "fileCount": len(extracted_files)})
        logger.info("ZIP extracted successfully", {"storedName": stored_name, "extractDir": extract_dir, "fileCount": len(extracted_files)})

        await get_instance()._async_trigger({
            "function_id": "enqueue",
            "payload": {
                "topic": "source::zip-extracted",
                "data": {
                    "jobId": job_id,
                    "originalName": original_name,
                    "storedName": stored_name,
                    "zipPath": zip_path,
                    "extractDir": extract_dir,
                    "extractedFiles": extracted_files,
                    "fileCount": len(extracted_files),
                },
            },
        })

    except zipfile.BadZipFile as e:
        await _update_step(job_id, "extract", {"status": "failed", "error": str(e)})
        logger.error("Invalid ZIP file", {"path": zip_path, "error": str(e)})
    except Exception as e:
        await _update_step(job_id, "extract", {"status": "failed", "error": str(e)})
        logger.error("Failed to extract ZIP", {"path": zip_path, "error": str(e)})
        raise
