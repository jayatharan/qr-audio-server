import json
import os
from datetime import datetime, timezone

from pydub import AudioSegment

from motia import logger, queue
from motia.iii import get_instance

OUTPUT_FORMAT = "ipod"  # AAC in .m4a container — best native format for iOS & Android
OUTPUT_EXT = ".m4a"
BITRATE = "128k"

config = {
    "name": "ProcessAudios",
    "description": "Converts audio files to AAC/m4a at 128kbps for mobile, copies to processed/audios, and updates source.json with audio_ready flag",
    "flows": ["file-processing-flow"],
    "triggers": [queue("source::images-processed")],
    "enqueues": ["source::audios-processed"],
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
    json_path = input.get("jsonPath")
    extract_dir = input.get("extractDir")

    logger.info("Starting audio processing", {"jobId": job_id, "jsonPath": json_path})
    await _update_step(job_id, "audios", {"status": "processing"})

    with open(json_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    audios_out_dir = os.path.join(os.getcwd(), "data", "files", "processed", "audios")

    unique_audio_paths = {
        record["audio_path"]
        for sheet_records in data.values()
        for record in sheet_records
        if record.get("audio_path")
    }

    # Maps original rel_path -> (ready: bool, new_rel_path: str)
    audio_result_map: dict[str, tuple[bool, str]] = {}
    processed_count = 0
    failed_count = 0

    for rel_path in unique_audio_paths:
        src_path = os.path.join(extract_dir, rel_path)

        rel_no_ext = os.path.splitext(rel_path)[0]          # audios/en/001
        rel_subpath = os.path.relpath(rel_no_ext, "audios")  # en/001
        dest_path = os.path.join(audios_out_dir, rel_subpath + OUTPUT_EXT)
        new_rel_path = os.path.join("audios", rel_subpath + OUTPUT_EXT)
        os.makedirs(os.path.dirname(dest_path), exist_ok=True)

        if not os.path.isfile(src_path):
            audio_result_map[rel_path] = (False, rel_path)
            failed_count += 1
            logger.warn("Audio file not found", {"path": src_path})
            continue

        try:
            audio = AudioSegment.from_file(src_path)
            audio.export(dest_path, format=OUTPUT_FORMAT, bitrate=BITRATE)
            audio_result_map[rel_path] = (True, new_rel_path)
            processed_count += 1
            logger.info("Audio processed", {"src": src_path, "dest": dest_path})

        except Exception as e:
            audio_result_map[rel_path] = (False, rel_path)
            failed_count += 1
            logger.warn("Audio processing failed", {"path": rel_path, "error": str(e)})

    for sheet_records in data.values():
        for record in sheet_records:
            orig_path = record.get("audio_path")
            ready, new_path = audio_result_map.get(orig_path, (False, orig_path))
            record["audio_ready"] = ready
            record["audio_path"] = new_path

    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    await _update_step(job_id, "audios", {"status": "done", "processed": processed_count, "failed": failed_count})
    logger.info("Audio processing complete", {"processed": processed_count, "failed": failed_count})

    await get_instance()._async_trigger({
        "function_id": "enqueue",
        "payload": {
            "topic": "source::audios-processed",
            "data": {
                "jobId": job_id,
                "jsonPath": json_path,
                "extractDir": extract_dir,
                "audiosDir": audios_out_dir,
                "processedCount": processed_count,
                "failedCount": failed_count,
            },
        },
    })
