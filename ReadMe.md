# qr-audio

A file-processing pipeline built with [Motia](https://motia.dev) that accepts a ZIP upload containing an Excel spreadsheet, images, and audio files — processes them all, and exposes the results via a REST API for mobile consumption.

---

## Overview

Upload a ZIP file containing:
- An Excel file (`.xlsx`) — the data source with records referencing images and audio
- An `images/` folder — one image per record
- An `audios/<lang>/` folder — one audio file per record per language

The pipeline extracts, converts, and stores everything in a structured output directory, then exposes REST endpoints to query and download the results. Every upload is tracked as a **job** with real-time step-by-step progress available via API.

---

## Architecture

The project uses **Motia** as the runtime, which coordinates TypeScript and Python steps via an internal queue system. Steps communicate by publishing and consuming queue topics. Job progress is stored in Motia's built-in `stateManager` (file-based KV store).

### Runtime

- **HTTP API** — exposed on `http://127.0.0.1:3111`
- **TypeScript steps** — handled by `npx motia dev`
- **Python steps** — handled by `.venv/bin/motia run`
- Both are auto-reloaded on file changes via `iii-config.yaml`

### Project Structure

```
src/
  api/                            # HTTP endpoint steps (TypeScript)
    upload-source.step.ts
    list-source-zips.step.ts
    download-source-zip.step.ts
    get-source.step.ts
    download-processed-file.step.ts
    get-job-progress.step.ts
  pipeline/                       # Queue processing steps (Python)
    process_source_zip_step.py
    process_excel_to_json_step.py
    process_images_step.py
    process_audios_step.py
    cleanup_tmp_step.py
```

---

## Pipeline Flow

```
POST /upload/source-zip
        │  creates job in stateManager, returns jobId
        ▼ topic: source::zip-uploaded
ProcessSourceZip          (Python)  — extracts ZIP to data/files/tmp/<timestamp>/
        │  state: steps.extract = done
        ▼ topic: source::zip-extracted
ProcessExcelToJson        (Python)  — parses .xlsx → data/files/processed/source.json
        │  state: steps.excel = done
        ▼ topic: source::json-created
ProcessImages             (Python)  — resizes images to 300×300px → data/files/processed/images/
        │  state: steps.images = done
        ▼ topic: source::images-processed
ProcessAudios             (Python)  — converts audio to AAC/m4a 128kbps → data/files/processed/audios/
        │  state: steps.audios = done
        ▼ topic: source::audios-processed
CleanupTmp                (Python)  — removes tmp extract directory, marks job complete
           state: status = complete
```

---

## Steps

### HTTP Endpoints (TypeScript) — `src/api/`

| Step | Method | Path | Description |
|---|---|---|---|
| `UploadZipFile` | `POST` | `/upload/source-zip` | Upload a ZIP file to kick off processing |
| `GetJobProgress` | `GET` | `/jobs/:jobId` | Poll processing progress for an uploaded file |
| `ListSourceZips` | `GET` | `/source/zips` | List all uploaded ZIP files |
| `DownloadSourceZip` | `GET` | `/source/zips/:name` | Download an uploaded ZIP by filename |
| `GetSource` | `GET` | `/source` | Return the processed `source.json` |
| `DownloadProcessedFile` | `GET` | `/processed/files?path=` | Download a processed image or audio file |

### Queue Steps (Python) — `src/pipeline/`

| Step | Trigger topic | Publishes topic | Description |
|---|---|---|---|
| `ProcessSourceZip` | `source::zip-uploaded` | `source::zip-extracted` | Extracts the uploaded ZIP |
| `ProcessExcelToJson` | `source::zip-extracted` | `source::json-created` | Converts first `.xlsx` to `source.json` |
| `ProcessImages` | `source::json-created` | `source::images-processed` | Resizes images to 300×300px, sets `image_ready` |
| `ProcessAudios` | `source::images-processed` | `source::audios-processed` | Converts audio to AAC `.m4a`, sets `audio_ready` |
| `CleanupTmp` | `source::audios-processed` | — | Deletes tmp directory, marks job complete |

---

## API Reference

### `POST /upload/source-zip`

Upload a ZIP file to start the pipeline.

**Headers:**
- `Content-Type: application/zip` or `application/octet-stream`
- `X-Filename: my-file.zip` (optional, for original filename)

**Body:** raw ZIP binary

**Response:**
```json
{
  "success": true,
  "jobId": "20260318_170152",
  "originalName": "my-file.zip",
  "storedName": "20260318_170152.zip",
  "size": 204800,
  "message": "File uploaded. Track progress at GET /jobs/20260318_170152"
}
```

---

### `GET /jobs/:jobId`

Poll the processing progress of an uploaded file. The `jobId` is returned by the upload endpoint.

**Example:** `GET /jobs/20260318_170152`

**Response — in progress:**
```json
{
  "jobId": "20260318_170152",
  "originalName": "my-file.zip",
  "storedName": "20260318_170152.zip",
  "status": "processing",
  "startedAt": "2026-03-18T17:01:52.000Z",
  "completedAt": null,
  "steps": {
    "upload":  { "status": "done",       "at": "2026-03-18T17:01:52.000Z" },
    "extract": { "status": "done",       "at": "2026-03-18T17:01:53.000Z", "fileCount": 24 },
    "excel":   { "status": "done",       "at": "2026-03-18T17:01:54.000Z", "sheets": ["English", "French", "Germany"], "totalRecords": 30 },
    "images":  { "status": "processing", "at": "2026-03-18T17:01:55.000Z" },
    "audios":  { "status": "pending" },
    "cleanup": { "status": "pending" }
  }
}
```

**Response — complete:**
```json
{
  "jobId": "20260318_170152",
  "status": "complete",
  "startedAt": "2026-03-18T17:01:52.000Z",
  "completedAt": "2026-03-18T17:02:10.000Z",
  "steps": {
    "upload":  { "status": "done", "at": "..." },
    "extract": { "status": "done", "at": "...", "fileCount": 24 },
    "excel":   { "status": "done", "at": "...", "sheets": ["English", "French", "Germany"], "totalRecords": 30 },
    "images":  { "status": "done", "at": "...", "processed": 10, "failed": 0 },
    "audios":  { "status": "done", "at": "...", "processed": 6, "failed": 0 },
    "cleanup": { "status": "done", "at": "..." }
  }
}
```

**Step statuses:** `pending` → `processing` → `done` | `failed`

If a step fails, it includes an `"error"` field with the reason.

---

### `GET /source/zips`

List all uploaded ZIP files.

**Response:**
```json
{
  "files": [
    {
      "name": "20260318_170152.zip",
      "size": 204800,
      "uploadedAt": "2026-03-18T17:01:52.000Z"
    }
  ]
}
```

---

### `GET /source/zips/:name`

Download an uploaded ZIP file by stored name.

**Example:** `GET /source/zips/20260318_170152.zip`

**Response:** Binary ZIP file with `Content-Disposition: attachment`

---

### `GET /source`

Returns the full processed `source.json`. Each record includes `image_ready` and `audio_ready` boolean flags once the pipeline has completed.

**Response:**
```json
{
  "English": [
    {
      "id": 1,
      "name": "Tank 1",
      "description": "Description 1",
      "image_path": "images/001.png",
      "audio_path": "audios/en/001.m4a",
      "image_ready": true,
      "audio_ready": true
    }
  ]
}
```

---

### `GET /processed/files?path=<relative-path>`

Download a processed image or audio file. The `path` param matches the `image_path` or `audio_path` values in `source.json`.

**Examples:**
```
GET /processed/files?path=images/001.png
GET /processed/files?path=audios/en/001.m4a
GET /processed/files?path=audios/fr/002.m4a
```

**Response:** Binary file with appropriate `Content-Type`:
- Images: `image/png`, `image/jpeg`, `image/webp`
- Audio: `audio/mp4` (`.m4a`), `audio/mpeg` (`.mp3`), `audio/aac`, `audio/wav`, `audio/ogg`

---

## ZIP File Format

The uploaded ZIP must follow this structure:

```
my-upload.zip
├── MyData.xlsx          # Excel file (any name, first .xlsx found is used)
├── images/
│   ├── 001.png
│   ├── 002.png
│   └── ...
└── audios/
    ├── en/
    │   ├── 001.mp3
    │   └── ...
    ├── fr/
    │   ├── 001.mp3
    │   └── ...
    └── de/
        ├── 001.mp3
        └── ...
```

**Excel format:** Each sheet represents a language/group. The first row is headers (converted to snake_case). Each record must have `image_path` and `audio_path` columns with relative paths matching the ZIP structure.

---

## Output Structure

After a full pipeline run:

```
data/files/
├── source/
│   └── 20260318_170152.zip       # original uploads kept
├── processed/
│   ├── source.json               # enriched data with ready flags
│   ├── images/
│   │   ├── 001.png               # resized to 300×300px
│   │   └── ...
│   └── audios/
│       ├── en/
│       │   ├── 001.m4a           # converted to AAC 128kbps
│       │   └── ...
│       ├── fr/
│       └── de/
└── tmp/                          # cleared after each pipeline run
```

---

## Image Processing

- Input: any format supported by Pillow (PNG, JPG, WEBP, etc.)
- Output: 300×300px RGB, LANCZOS resampling
- Destination: `data/files/processed/images/<filename>`
- `image_ready: false` if the file is missing or cannot be processed

## Audio Processing

- Input: any format supported by ffmpeg (MP3, WAV, AAC, OGG, FLAC, etc.)
- Output: AAC in `.m4a` container at 128kbps (best native format for iOS & Android)
- Destination: `data/files/processed/audios/<lang>/<filename>.m4a`
- `audio_path` in `source.json` is updated to reflect the `.m4a` extension
- `audio_ready: false` if the file is missing or cannot be processed
- Requires `ffmpeg` installed on the system

---

## Setup

### Prerequisites

- Node.js 18+
- Python 3.12+
- [uv](https://docs.astral.sh/uv/) (Python package manager)
- ffmpeg (`brew install ffmpeg` on macOS)
- [iii CLI](https://motia.dev/docs) (`pip install iii` or via motia)

### Install

```bash
# Install Node dependencies
npm install

# Install Python dependencies
uv sync

# Activate Python virtual environment
source .venv/bin/activate
```

### Run

```bash
iii -c iii-config.yaml
```

This starts the full runtime — HTTP API on port `3111`, TypeScript watcher, and Python step runner.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime / orchestration | [Motia](https://motia.dev) + iii engine |
| HTTP steps | TypeScript (Node.js) |
| Processing steps | Python 3.12 |
| Excel parsing | openpyxl |
| Image processing | Pillow |
| Audio conversion | pydub + ffmpeg |
| Job progress tracking | Motia stateManager (file-based KV) |
| Queue | Motia built-in queue |
