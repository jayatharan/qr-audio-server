// index-dev.js
import { Motia, initIII } from "motia";

// src/api/upload-source.step.ts
import { enqueue, logger, stateManager } from "motia";
import fs from "fs/promises";
import path from "path";
var uploadDir = path.join(process.cwd(), "data", "files", "source");
var config = {
  name: "UploadZipFile",
  description: "Accepts a ZIP file upload and stores it with timestamp",
  flows: ["file-processing-flow"],
  triggers: [
    {
      type: "http",
      method: "POST",
      path: "/upload/source-zip"
    }
  ],
  enqueues: ["source::zip-uploaded"]
};
var handler = async ({ request }) => {
  const contentType = String(request.headers["content-type"] ?? "");
  const originalName = String(
    request.headers["x-filename"] ?? String(request.headers["content-disposition"] ?? "").match(/filename="?([^"]+)"?/)?.[1] ?? "upload.zip"
  );
  if (!contentType.includes("zip") && !contentType.includes("octet-stream") && !originalName.toLowerCase().endsWith(".zip")) {
    return {
      status: 400,
      body: { error: "Only ZIP files are allowed" }
    };
  }
  try {
    const chunks = [];
    for await (const chunk of request.requestBody.stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const fileBuffer = Buffer.concat(chunks);
    if (fileBuffer.length === 0) {
      return { status: 400, body: { error: "No file uploaded" } };
    }
    await fs.mkdir(uploadDir, { recursive: true });
    const now = /* @__PURE__ */ new Date();
    const timestamp = now.toISOString().replace(/[-:]/g, "").replace("T", "_").split(".")[0];
    const storedName = `${timestamp}.zip`;
    const jobId = timestamp;
    const filePath = path.join(uploadDir, storedName);
    await fs.writeFile(filePath, fileBuffer);
    await stateManager.set("jobs", jobId, {
      jobId,
      originalName,
      storedName,
      status: "processing",
      startedAt: now.toISOString(),
      completedAt: null,
      steps: {
        upload: { status: "done", at: now.toISOString() },
        extract: { status: "pending" },
        excel: { status: "pending" },
        images: { status: "pending" },
        audios: { status: "pending" },
        cleanup: { status: "pending" }
      }
    });
    logger.info("ZIP file uploaded", { jobId, originalName, storedName, size: fileBuffer.length });
    await enqueue({
      topic: "source::zip-uploaded",
      data: { jobId, originalName, storedName, path: filePath, size: fileBuffer.length, uploadedAt: now.toISOString() }
    });
    return {
      status: 200,
      body: {
        success: true,
        jobId,
        originalName,
        storedName,
        size: fileBuffer.length,
        message: `File uploaded. Track progress at GET /jobs/${jobId}`
      }
    };
  } catch (error) {
    logger.error("Failed to upload ZIP file", { error: error.message });
    return {
      status: 500,
      body: { error: "Failed to process file upload", details: error.message }
    };
  }
};

// src/api/list-source-zips.step.ts
import { logger as logger2 } from "motia";
import fs2 from "fs/promises";
import path2 from "path";
var sourceDir = path2.join(process.cwd(), "data", "files", "source");
var config2 = {
  name: "ListSourceZips",
  description: "Lists all ZIP files in the source folder",
  flows: ["file-processing-flow"],
  triggers: [
    {
      type: "http",
      method: "GET",
      path: "/source/zips"
    }
  ]
};
var handler2 = async () => {
  try {
    await fs2.mkdir(sourceDir, { recursive: true });
    const entries = await fs2.readdir(sourceDir, { withFileTypes: true });
    const files = await Promise.all(
      entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".zip")).map(async (e) => {
        const stat = await fs2.stat(path2.join(sourceDir, e.name));
        return {
          name: e.name,
          size: stat.size,
          uploadedAt: stat.birthtime.toISOString()
        };
      })
    );
    files.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
    logger2.info("Listed source zips", { count: files.length });
    return {
      status: 200,
      body: { files }
    };
  } catch (error) {
    logger2.error("Failed to list source zips", { error: error.message });
    return {
      status: 500,
      body: { error: "Failed to list files" }
    };
  }
};

// src/api/get-source.step.ts
import { logger as logger3 } from "motia";
import fs3 from "fs/promises";
import path3 from "path";
var sourcePath = path3.join(process.cwd(), "data", "files", "processed", "source.json");
var config3 = {
  name: "GetSource",
  description: "Returns the processed source.json",
  flows: ["file-processing-flow"],
  triggers: [
    {
      type: "http",
      method: "GET",
      path: "/source"
    }
  ]
};
var handler3 = async () => {
  try {
    const raw = await fs3.readFile(sourcePath, "utf-8");
    const data = JSON.parse(raw);
    logger3.info("Serving source.json");
    return {
      status: 200,
      body: data
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return {
        status: 404,
        body: { error: "source.json not found \u2014 upload and process a ZIP first" }
      };
    }
    logger3.error("Failed to read source.json", { error: error.message });
    return {
      status: 500,
      body: { error: "Failed to read source" }
    };
  }
};

// src/api/get-job-progress.step.ts
import { logger as logger4, stateManager as stateManager2 } from "motia";
var config4 = {
  name: "GetJobProgress",
  description: "Returns the processing progress of an uploaded ZIP by jobId",
  flows: ["file-processing-flow"],
  triggers: [
    {
      type: "http",
      method: "GET",
      path: "/jobs/:jobId"
    }
  ]
};
var handler4 = async ({ request }) => {
  const jobId = request.pathParams?.jobId;
  if (!jobId) {
    return { status: 400, body: { error: "Missing jobId" } };
  }
  const job = await stateManager2.get("jobs", jobId);
  if (!job) {
    return { status: 404, body: { error: `Job not found: ${jobId}` } };
  }
  logger4.info("Job progress requested", { jobId });
  return { status: 200, body: job };
};

// src/api/download-source-zip.step.ts
import { logger as logger5 } from "motia";
import fs4 from "fs/promises";
import path4 from "path";
var sourceDir2 = path4.join(process.cwd(), "data", "files", "source");
var config5 = {
  name: "DownloadSourceZip",
  description: "Downloads a ZIP file from the source folder by name",
  flows: ["file-processing-flow"],
  triggers: [
    {
      type: "http",
      method: "GET",
      path: "/source/zips/:name"
    }
  ]
};
var handler5 = async ({ request }) => {
  const name = request.pathParams?.name;
  if (!name || !name.toLowerCase().endsWith(".zip")) {
    return {
      status: 400,
      body: { error: "Invalid file name" }
    };
  }
  const filePath = path4.join(sourceDir2, path4.basename(name));
  try {
    const buffer = await fs4.readFile(filePath);
    logger5.info("Serving zip download", { name, size: buffer.length });
    return {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${path4.basename(name)}"`,
        "Content-Length": String(buffer.length)
      },
      body: buffer
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return {
        status: 404,
        body: { error: "File not found" }
      };
    }
    logger5.error("Failed to serve zip", { name, error: error.message });
    return {
      status: 500,
      body: { error: "Failed to download file" }
    };
  }
};

// src/api/download-processed-file.step.ts
import { logger as logger6 } from "motia";
import fs5 from "fs/promises";
import path5 from "path";
var processedDir = path5.join(process.cwd(), "data", "files", "processed");
var MIME_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg"
};
var config6 = {
  name: "DownloadProcessedFile",
  description: "Downloads a processed image or audio file by its relative path",
  flows: ["file-processing-flow"],
  triggers: [
    {
      type: "http",
      method: "GET",
      path: "/processed/files"
    }
  ]
};
var handler6 = async ({ request }) => {
  const filePath = request.queryParams?.path;
  if (!filePath) {
    return {
      status: 400,
      body: { error: "Missing required query param: path (e.g. ?path=images/001.png)" }
    };
  }
  const resolved = path5.resolve(processedDir, filePath);
  if (!resolved.startsWith(processedDir)) {
    return {
      status: 400,
      body: { error: "Invalid file path" }
    };
  }
  const ext = path5.extname(resolved).toLowerCase();
  const contentType = MIME_TYPES[ext];
  if (!contentType) {
    return {
      status: 400,
      body: { error: `Unsupported file type: ${ext}` }
    };
  }
  try {
    const buffer = await fs5.readFile(resolved);
    logger6.info("Serving processed file", { path: filePath, size: buffer.length });
    return {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${path5.basename(resolved)}"`,
        "Content-Length": String(buffer.length)
      },
      body: buffer
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return {
        status: 404,
        body: { error: `File not found: ${filePath}` }
      };
    }
    logger6.error("Failed to serve processed file", { path: filePath, error: error.message });
    return {
      status: 500,
      body: { error: "Failed to download file" }
    };
  }
};

// index-dev.js
initIII();
var motia = new Motia();
motia.addStep(config, "./src/api/upload-source.step.ts", handler, "./src/api/upload-source.step.ts");
motia.addStep(config2, "./src/api/list-source-zips.step.ts", handler2, "./src/api/list-source-zips.step.ts");
motia.addStep(config3, "./src/api/get-source.step.ts", handler3, "./src/api/get-source.step.ts");
motia.addStep(config4, "./src/api/get-job-progress.step.ts", handler4, "./src/api/get-job-progress.step.ts");
motia.addStep(config5, "./src/api/download-source-zip.step.ts", handler5, "./src/api/download-source-zip.step.ts");
motia.addStep(config6, "./src/api/download-processed-file.step.ts", handler6, "./src/api/download-processed-file.step.ts");
motia.initialize();
//# sourceMappingURL=index-dev.js.map
