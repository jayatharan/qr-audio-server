import json
import os
from datetime import datetime, timezone

from PIL import Image

from motia import logger, queue
from motia.iii import get_instance

TARGET_SIZE = (300, 300)

config = {
    "name": "ProcessImages",
    "description": "Resizes images to 300x300px, copies to processed/images, and updates source.json with image_ready flag",
    "flows": ["file-processing-flow"],
    "triggers": [queue("source::json-created")],
    "enqueues": ["source::images-processed"],
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


async def _update_step(job_id: str, step: str, data: dict) -> None:
    job = await get_instance()._async_trigger({"function_id": "state::get", "payload": {"scope": "jobs", "key": job_id}})
    if job:
        job["steps"][step] = {"at": _now(), **data}
        await get_instance()._async_trigger({"function_id": "state::set", "payload": {"scope": "jobs", "key": job_id, "value": job}})


async def handler(input, ctx):
    logger.info(f"process_images RAW INPUT: type={type(input).__name__} keys={list(input.keys()) if isinstance(input, dict) else 'n/a'} repr={str(input)[:500]}", {})
    job_id = input.get("jobId")
    json_path = input.get("jsonPath")
    extract_dir = input.get("extractDir")

    logger.info("Starting image processing", {"jobId": job_id, "jsonPath": json_path})
    await _update_step(job_id, "images", {"status": "processing"})

    with open(json_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    images_out_dir = os.path.join(os.getcwd(), "data", "files", "processed", "images")
    os.makedirs(images_out_dir, exist_ok=True)

    unique_image_paths = {
        record["image_path"]
        for sheet_records in data.values()
        for record in sheet_records
        if record.get("image_path")
    }

    image_ready_map: dict[str, bool] = {}
    processed_count = 0
    failed_count = 0

    for rel_path in unique_image_paths:
        src_path = os.path.join(extract_dir, rel_path)
        filename = os.path.basename(rel_path)
        dest_path = os.path.join(images_out_dir, filename)

        if not os.path.isfile(src_path):
            image_ready_map[rel_path] = False
            failed_count += 1
            logger.warn("Image not found", {"path": src_path})
            continue

        try:
            with Image.open(src_path) as img:
                img = img.convert("RGB")
                img = img.resize(TARGET_SIZE, Image.LANCZOS)
                img.save(dest_path)

            image_ready_map[rel_path] = True
            processed_count += 1
            logger.info("Image processed", {"src": src_path, "dest": dest_path})

        except Exception as e:
            image_ready_map[rel_path] = False
            failed_count += 1
            logger.warn("Image processing failed", {"path": rel_path, "error": str(e)})

    for sheet_records in data.values():
        for record in sheet_records:
            rel_path = record.get("image_path")
            record["image_ready"] = image_ready_map.get(rel_path, False)

    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    await _update_step(job_id, "images", {"status": "done", "processed": processed_count, "failed": failed_count})
    logger.info("Image processing complete", {"processed": processed_count, "failed": failed_count})

    await get_instance()._async_trigger({
        "function_id": "enqueue",
        "payload": {
            "topic": "source::images-processed",
            "data": {
                "jobId": job_id,
                "jsonPath": json_path,
                "extractDir": extract_dir,
                "imagesDir": images_out_dir,
                "processedCount": processed_count,
                "failedCount": failed_count,
            },
        },
    })
