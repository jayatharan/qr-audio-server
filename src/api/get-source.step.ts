import { type Handlers, logger, type StepConfig } from 'motia'
import fs from 'fs/promises'
import path from 'path'

const sourcePath = path.join(process.cwd(), 'data', 'files', 'processed', 'source.json')

export const config = {
  name: 'GetSource',
  description: 'Returns the processed source.json',
  flows: ['file-processing-flow'],
  triggers: [
    {
      type: 'http',
      method: 'GET',
      path: '/source',
    },
  ],
} as const satisfies StepConfig

export const handler: Handlers<typeof config> = async () => {
  try {
    const raw = await fs.readFile(sourcePath, 'utf-8')
    const data = JSON.parse(raw)
    logger.info('Serving source.json')
    return {
      status: 200,
      body: data,
    }
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        status: 404,
        body: { error: 'source.json not found — upload and process a ZIP first' },
      }
    }
    logger.error('Failed to read source.json', { error: (error as Error).message })
    return {
      status: 500,
      body: { error: 'Failed to read source' },
    }
  }
}
