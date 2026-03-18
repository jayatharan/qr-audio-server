import { enqueue, type Handlers, logger, stateManager, type StepConfig } from 'motia'
import fs from 'fs/promises'
import path from 'path'

const uploadDir = path.join(process.cwd(), 'data', 'files', 'source')

export const config = {
  name: 'UploadZipFile',
  description: 'Accepts a ZIP file upload and stores it with timestamp',
  flows: ['file-processing-flow'],
  triggers: [
    {
      type: 'http',
      method: 'POST',
      path: '/upload/source-zip',
    },
  ],
  enqueues: ['source::zip-uploaded'],
} as const satisfies StepConfig

export const handler: Handlers<typeof config> = async ({ request }) => {
  const contentType = String(request.headers['content-type'] ?? '')
  const originalName = String(
    request.headers['x-filename'] ??
    String(request.headers['content-disposition'] ?? '').match(/filename="?([^"]+)"?/)?.[1] ??
    'upload.zip'
  )

  if (!contentType.includes('zip') && !contentType.includes('octet-stream') && !originalName.toLowerCase().endsWith('.zip')) {
    return {
      status: 400,
      body: { error: 'Only ZIP files are allowed' },
    }
  }

  try {
    const chunks: Buffer[] = []
    for await (const chunk of request.requestBody.stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    const fileBuffer = Buffer.concat(chunks)

    if (fileBuffer.length === 0) {
      return { status: 400, body: { error: 'No file uploaded' } }
    }

    await fs.mkdir(uploadDir, { recursive: true })

    const now = new Date()
    const timestamp = now.toISOString().replace(/[-:]/g, '').replace('T', '_').split('.')[0]
    const storedName = `${timestamp}.zip`
    const jobId = timestamp
    const filePath = path.join(uploadDir, storedName)

    await fs.writeFile(filePath, fileBuffer)

    await stateManager.set('jobs', jobId, {
      jobId,
      originalName,
      storedName,
      status: 'processing',
      startedAt: now.toISOString(),
      completedAt: null,
      steps: {
        upload:  { status: 'done', at: now.toISOString() },
        extract: { status: 'pending' },
        excel:   { status: 'pending' },
        images:  { status: 'pending' },
        audios:  { status: 'pending' },
        cleanup: { status: 'pending' },
      },
    })

    logger.info('ZIP file uploaded', { jobId, originalName, storedName, size: fileBuffer.length })

    await enqueue({
      topic: 'source::zip-uploaded',
      data: { jobId, originalName, storedName, path: filePath, size: fileBuffer.length, uploadedAt: now.toISOString() },
    })

    return {
      status: 200,
      body: {
        success: true,
        jobId,
        originalName,
        storedName,
        size: fileBuffer.length,
        message: `File uploaded. Track progress at GET /jobs/${jobId}`,
      },
    }
  } catch (error) {
    logger.error('Failed to upload ZIP file', { error: (error as Error).message })
    return {
      status: 500,
      body: { error: 'Failed to process file upload', details: (error as Error).message },
    }
  }
}
