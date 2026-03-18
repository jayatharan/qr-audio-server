import { type Handlers, logger, type StepConfig } from 'motia'
import fs from 'fs/promises'
import path from 'path'

const sourceDir = path.join(process.cwd(), 'data', 'files', 'source')

export const config = {
  name: 'ListSourceZips',
  description: 'Lists all ZIP files in the source folder',
  flows: ['file-processing-flow'],
  triggers: [
    {
      type: 'http',
      method: 'GET',
      path: '/source/zips',
    },
  ],
} as const satisfies StepConfig

export const handler: Handlers<typeof config> = async () => {
  try {
    await fs.mkdir(sourceDir, { recursive: true })
    const entries = await fs.readdir(sourceDir, { withFileTypes: true })

    const files = await Promise.all(
      entries
        .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.zip'))
        .map(async (e) => {
          const stat = await fs.stat(path.join(sourceDir, e.name))
          return {
            name: e.name,
            size: stat.size,
            uploadedAt: stat.birthtime.toISOString(),
          }
        })
    )

    files.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))

    logger.info('Listed source zips', { count: files.length })

    return {
      status: 200,
      body: { files },
    }
  } catch (error) {
    logger.error('Failed to list source zips', { error: (error as Error).message })
    return {
      status: 500,
      body: { error: 'Failed to list files' },
    }
  }
}
