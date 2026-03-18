import { type Handlers, logger, type StepConfig } from 'motia'
import fs from 'fs/promises'
import path from 'path'

const processedDir = path.join(process.cwd(), 'data', 'files', 'processed')

const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
}

export const config = {
  name: 'DownloadProcessedFile',
  description: 'Downloads a processed image or audio file by its relative path',
  flows: ['file-processing-flow'],
  triggers: [
    {
      type: 'http',
      method: 'GET',
      path: '/processed/files',
    },
  ],
} as const satisfies StepConfig

export const handler: Handlers<typeof config> = async ({ request }) => {
  const filePath = (request.queryParams as Record<string, string>)?.path

  if (!filePath) {
    return {
      status: 400,
      body: { error: 'Missing required query param: path (e.g. ?path=images/001.png)' },
    }
  }

  // Prevent path traversal
  const resolved = path.resolve(processedDir, filePath)
  if (!resolved.startsWith(processedDir)) {
    return {
      status: 400,
      body: { error: 'Invalid file path' },
    }
  }

  const ext = path.extname(resolved).toLowerCase()
  const contentType = MIME_TYPES[ext]
  if (!contentType) {
    return {
      status: 400,
      body: { error: `Unsupported file type: ${ext}` },
    }
  }

  try {
    const buffer = await fs.readFile(resolved)

    logger.info('Serving processed file', { path: filePath, size: buffer.length })

    return {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${path.basename(resolved)}"`,
        'Content-Length': String(buffer.length),
      },
      body: buffer,
    }
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        status: 404,
        body: { error: `File not found: ${filePath}` },
      }
    }
    logger.error('Failed to serve processed file', { path: filePath, error: (error as Error).message })
    return {
      status: 500,
      body: { error: 'Failed to download file' },
    }
  }
}
