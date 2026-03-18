import { type Handlers, logger, type StepConfig } from 'motia'
import fs from 'fs/promises'
import path from 'path'

const sourceDir = path.join(process.cwd(), 'data', 'files', 'source')

export const config = {
  name: 'DownloadSourceZip',
  description: 'Downloads a ZIP file from the source folder by name',
  flows: ['file-processing-flow'],
  triggers: [
    {
      type: 'http',
      method: 'GET',
      path: '/source/zips/:name',
    },
  ],
} as const satisfies StepConfig

export const handler: Handlers<typeof config> = async ({ request }) => {
  const name = (request.pathParams as Record<string, string>)?.name

  if (!name || !name.toLowerCase().endsWith('.zip')) {
    return {
      status: 400,
      body: { error: 'Invalid file name' },
    }
  }

  // Prevent path traversal
  const filePath = path.join(sourceDir, path.basename(name))

  try {
    const buffer = await fs.readFile(filePath)

    logger.info('Serving zip download', { name, size: buffer.length })

    return {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${path.basename(name)}"`,
        'Content-Length': String(buffer.length),
      },
      body: buffer,
    }
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        status: 404,
        body: { error: 'File not found' },
      }
    }
    logger.error('Failed to serve zip', { name, error: (error as Error).message })
    return {
      status: 500,
      body: { error: 'Failed to download file' },
    }
  }
}
