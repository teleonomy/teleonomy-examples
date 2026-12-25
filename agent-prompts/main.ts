import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createTeleonomy } from '@teleonomy/sdk'

const [mode, task, input, retryId] = process.argv.slice(2)
const { TELEONOMY_PROJECT: project, TELEONOMY_IDENTITY: identity, TELEONOMY_TOKEN: token,
  TELEONOMY_API_URL: baseUrl, TELEONOMY_HARNESS: harness = 'codex' } = process.env

if (!project?.match(/^prj_[a-z0-9]+$/) || !identity?.match(/^prn_[a-z0-9]+$/)) {
  throw new Error('Set TELEONOMY_PROJECT and TELEONOMY_IDENTITY')
}
const prefix = 'projects/' + project + '/identities/' + identity + '/sessions/'
if (mode === 'result') {
  if (!token) throw new Error('Set TELEONOMY_TOKEN')
  const match = task?.startsWith(prefix) && /^([A-Za-z0-9_-]+)\/turns\/([A-Za-z0-9_-]+)$/.exec(task.slice(prefix.length))
  if (!match || process.argv.length !== 4) throw new Error('Use the printed turn name for the selected project and identity')
  const tel = createTeleonomy({ token, baseUrl })
  const turn = await tel.sessions.getTurn(project, identity, match[1], match[2])
  if (turn.name !== task) throw new Error('Unexpected turn in response')
  console.log(JSON.stringify({ status: turn.status, truncated: turn.truncated, output: turn.output }))
} else {
  if (!['preview', 'send'].includes(mode) || !['reviewer', 'minutes'].includes(task) || !input ||
      !['codex', 'claude'].includes(harness) || process.argv.length > 6) {
    throw new Error('Run npm start -- preview|send reviewer|minutes FILE [requestId] or result TURN_NAME')
  }
  if (retryId && !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(retryId)) {
    throw new Error('Expected the original request UUID')
  }
  const instructions = await readFile(new URL('./' + task + '.md', import.meta.url), 'utf8')
  const content = await readFile(input, 'utf8')
  if (!content.trim()) throw new Error('The input file is empty')
  const text = instructions.trim() + '\n\n' + content
  const requestId = retryId ?? randomUUID()
  console.log({ project, identity, harness, task, bytes: Buffer.byteLength(text), requestId })
  if (mode === 'preview') {
    console.log(instructions)
  } else {
    if (!token) throw new Error('Set TELEONOMY_TOKEN')
    const tel = createTeleonomy({ token, baseUrl })
    const target = await tel.identities.get(project, identity)
    if (!target.managed || target.disableTime || target.name !== 'projects/' + project + '/identities/' + identity) {
      throw new Error('Choose an active managed identity in the target project')
    }
    const result = await tel.sessions.sendMessage(project, identity, { text, harness, requestId })
    if (!result.session?.name?.startsWith(prefix) || !result.inputId) throw new Error('Check the session before retrying with the same requestId')
    console.log('Queued. Read with npm start -- result', result.session.name + '/turns/' + result.inputId)
  }
}
