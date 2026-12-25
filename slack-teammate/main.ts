import { DatabaseSync } from 'node:sqlite'
import { SocketModeClient } from '@slack/socket-mode'
import { WebClient } from '@slack/web-api'
import { createTeleonomy } from '@teleonomy/sdk'
import { listener, threadedReply } from './slack.ts'
import { checkIdentity, teammate } from './teammate.ts'

function required(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error('Set ' + name)
  return value
}

async function start() {
  process.umask(0o077)
  const origin = required('TELEONOMY_API_URL')
  const project = required('TELEONOMY_PROJECT')
  const identity = required('TELEONOMY_IDENTITY')
  const harness = process.env.TELEONOMY_HARNESS ?? 'codex'
  if (new URL(origin).origin !== origin || !origin.startsWith('https://') ||
      !/^prj_[a-z0-9]+$/.test(project) || !/^prn_[a-z0-9]+$/.test(identity) ||
      (harness !== 'codex' && harness !== 'claude')) throw new Error('Invalid Teleonomy settings')
  const tel = createTeleonomy({ token: required('TELEONOMY_TOKEN'), baseUrl: origin })
  const team = required('SLACK_TEAM_ID')
  const users = new Set(required('SLACK_USER_IDS').split(',').map(id => id.trim()))
  const channels = new Set(required('SLACK_CHANNEL_IDS').split(',').map(id => id.trim()))
  const web = new WebClient(required('SLACK_BOT_TOKEN'), { retryConfig: { retries: 0 }, timeout: 15000 })
  const socket = new SocketModeClient({ appToken: required('SLACK_APP_TOKEN') })
  const auth = await web.auth.test()
  if (!auth.user_id || !auth.bot_id || auth.team_id !== team) throw new Error('Unexpected bot workspace')
  await checkIdentity(tel, project, identity)
  const handle = teammate(tel, new DatabaseSync('teammate.sqlite'), {
    origin, team, bot: auth.user_id, users, channels, project, identity, harness,
  }, threadedReply(web))
  socket.on('slack_event', listener(handle))
  await socket.start()
  console.log('Teammate connected to', team, 'using', origin, project, identity)
}
start().catch(error => {
  console.error('Startup failed.', error instanceof Error && error.message.startsWith('Set ') ? error.message :
    'Check Slack workspace, tokens, API origin and managed identity.')
  process.exitCode = 1
})
