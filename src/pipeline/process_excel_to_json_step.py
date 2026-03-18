import glob
import json
import os
import re
from datetime import datetime, timezone

import openpyxl

from motia import logger, queue
from motia.iii import get_instance


def to_snake_case(name: str) -> str:
    name = re.sub(r"[\s\-]+", "_", name.strip())
    name = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1_\2", name)
    name = re.sub(r"([a-z\d])([A-Z])", r"\1_\2", name)
    return name.lower()


config = {
    "name": "ProcessExcelToJson",
    "description": "Converts the first Excel file in the extract folder to source.json (all sheets)",
    "flows": ["file-processing-flow"],
    "triggers": [queue("source::zip-extracted")],
    "enqueues": ["source::json-created"],
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


async def _update_step(job_id: str, step: str, data: dict) -> None:
    job = await get_instance()._async_trigger({"function_id": "state::get", "payload": {"scope": "jobs", "key": job_id}})
    if job:
        job["steps"][step] = {"at": _now(), **data}
        await get_instance()._async_trigger({"function_id": "state::set", "payload": {"scope": "jobs", "key": job_id, "value": job}})


async def handler(input, ctx):
    logger.info(f"process_excel RAW INPUT: type={type(input).__name__} keys={list(input.keys()) if isinstance(input, dict) else 'n/a'} repr={str(input)[:500]}", {})
    job_id = input.get("jobId")
    extract_dir = input.get("extractDir")

    logger.info("Looking for Excel file", {"jobId": job_id, "extractDir": extract_dir})
    await _update_step(job_id, "excel", {"status": "processing"})

    matches = glob.glob(os.path.join(extract_dir, "**", "*.xlsx"), recursive=True)
    if not matches:
        matches = glob.glob(os.path.join(extract_dir, "*.xlsx"))

    if not matches:
        await _update_step(job_id, "excel", {"status": "failed", "error": "No Excel file found"})
        logger.error("No Excel file found in extract directory", {"extractDir": extract_dir})
        return

    excel_path = matches[0]
    logger.info("Processing Excel file", {"path": excel_path})

    wb = openpyxl.load_workbook(excel_path, data_only=True)

    result = {}
    for sheet_name in wb.sheetnames:
        ws = wb[sheet_name]
        rows = list(ws.iter_rows(values_only=True))

        if not rows:
            result[sheet_name] = []
            continue

        headers = [to_snake_case(str(h)) if h is not None else f"col_{i}" for i, h in enumerate(rows[0])]
        records = []
        for row in rows[1:]:
            if all(v is None for v in row):
                continue
            record = {}
            for header, value in zip(headers, row):
                if isinstance(value, float) and value.is_integer():
                    value = int(value)
                record[header] = value
            records.append(record)

        result[sheet_name] = records

    processed_dir = os.path.join(os.getcwd(), "data", "files", "processed")
    os.makedirs(processed_dir, exist_ok=True)
    output_path = os.path.join(processed_dir, "source.json")
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)

    total_records = sum(len(v) for v in result.values())
    await _update_step(job_id, "excel", {"status": "done", "sheets": list(result.keys()), "totalRecords": total_records})
    logger.info("source.json created", {"path": output_path, "sheets": list(result.keys()), "totalRecords": total_records})

    await get_instance()._async_trigger({
        "function_id": "enqueue",
        "payload": {
            "topic": "source::json-created",
            "data": {
                "jobId": job_id,
                "excelPath": excel_path,
                "jsonPath": output_path,
                "extractDir": extract_dir,
                "sheets": list(result.keys()),
                "totalRecords": total_records,
            },
        },
    })
