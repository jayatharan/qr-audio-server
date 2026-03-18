import { type Handlers, logger, stateManager, type StepConfig } from 'motia'

export const config = {
  name: 'GetJobProgress',
  description: 'Returns the processing progress of an uploaded ZIP by jobId',
  flows: ['file-processing-flow'],
  triggers: [
    {
      type: 'http',
      method: 'GET',
      path: '/jobs/:jobId',
    },
  ],
} as const satisfies StepConfig

export const handler: Handlers<typeof config> = async ({ request }) => {
  const jobId = (request.pathParams as Record<string, string>)?.jobId

  if (!jobId) {
    return { status: 400, body: { error: 'Missing jobId' } }
  }

  const job = await stateManager.get<Record<string, unknown>>('jobs', jobId)

  if (!job) {
    return { status: 404, body: { error: `Job not found: ${jobId}` } }
  }

  logger.info('Job progress requested', { jobId })

  return { status: 200, body: job }
}
