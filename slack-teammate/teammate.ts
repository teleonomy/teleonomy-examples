import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import type { Teleonomy } from '@teleonomy/sdk'

const instructions = readFileSync(new URL('instructions.md', import.meta.url), 'utf8')
type Message = {
  type: string, user?: string, channel?: string, ts?: string, thread_ts?: string,
  text?: string, bot_id?: string, subtype?: string, channel_type?: string
}
export type EventBody = {
  team_id?: string, event?: Message, is_ext_shared_channel?: boolean
}
export type Config = {
  team: string, bot: string, channels: Set<string>, users: Set<string>,
  project: string, identity: string, harness: 'codex' | 'claude', origin: string
}
type Reply = (channel: string, thread: string, text: string) => Promise<void>

export async function checkIdentity(tel: Teleonomy, project: string, identity: string) {
  const target = await tel.identities.get(project, identity, { signal: AbortSignal.timeout(15000) })
  if (!target.managed || target.disableTime || target.name !== `projects/${project}/identities/${identity}`) {
    throw new Error('Select an active managed identity in this project')
  }
}

export function teammate(tel: Teleonomy, db: DatabaseSync, cfg: Config, reply: Reply, waitMs = 120000) {
  db.exec('CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, thread TEXT NOT NULL, session TEXT NOT NULL)')
  db.exec('CREATE INDEX IF NOT EXISTS conversation ON deliveries(thread)')
  const seen = db.prepare('SELECT 1 FROM deliveries WHERE id = ?')
  const find = db.prepare('SELECT session FROM deliveries WHERE thread = ? LIMIT 1')
  const save = db.prepare('INSERT INTO deliveries VALUES (?, ?, ?)')
  const queue = new Map<string, Promise<void>>()
  const { project, identity, harness } = cfg
  const prefix = `projects/${project}/identities/${identity}/sessions/`

  async function answer(thread: string, channel: string, root: string, ts: string,
                        user: string, text: string, start: boolean) {
    const id = createHash('sha256').update(JSON.stringify([thread, ts])).digest('hex')
    if (seen.get(id)) return
    const session = find.get(thread)?.session as string | undefined
    if (!session && !start) return
    let message = 'I could not confirm the result. Check the agent before retrying.'
    try {
      const sent = await tel.sessions.sendMessage(project, identity, {
        session, harness, requestId: id,
        text: instructions + '\nSlack user ' + user + ': ' + (text || 'What can you tell me about this thread?'),
      }, { signal: AbortSignal.timeout(15000) })
      const name = sent.session?.name
      if (!name?.startsWith(prefix) || !/^ses_[a-z0-9]+$/.test(name.slice(prefix.length)) ||
          (session && name !== session) || !sent.inputId || !/^turn_[a-z0-9]+$/.test(sent.inputId)) {
        throw new Error('Unexpected session or turn')
      }
      save.run(id, thread, name)
      const deadline = Date.now() + waitMs
      while (true) {
        const turn = await tel.sessions.getTurn(project, identity, name.slice(prefix.length),
          sent.inputId, { signal: AbortSignal.timeout(15000) })
        if (turn.name !== name + '/turns/' + sent.inputId) throw new Error('Unexpected turn')
        if (turn.status === 'done') {
          const output = turn.output?.trim() || 'The agent finished without a text response.'
          message = output.length > 2800 || turn.truncated
            ? Array.from(output).slice(0, 1400).join('') + '\n[Response truncated]' : output
          break
        }
        if (turn.status === 'failed' || turn.status === 'cancelled') {
          message = 'The agent could not finish this request.'
          break
        }
        if (Date.now() >= deadline) {
          message = 'Still waiting for the agent. Check the session in Teleonomy for the result.'
          break
        }
        await new Promise(resolve => setTimeout(resolve, 2000))
      }
    } catch {
      console.error('Teleonomy request failed. Check identity, machine and token configuration.')
    }
    await reply(channel, root, message)
  }

  return async (body: EventBody) => {
    const e = body.event
    if (body.team_id !== cfg.team || body.is_ext_shared_channel || !e ||
        !['app_mention', 'message'].includes(e.type) || e.subtype || e.bot_id ||
        !e.user || e.user === cfg.bot || !cfg.users.has(e.user) || !e.channel || !e.ts ||
        typeof e.text !== 'string' || !e.text.trim()) return
    const { channel, user, ts } = e
    const dm = e.type === 'message' && e.channel_type === 'im' && channel.startsWith('D')
    if (!dm && !cfg.channels.has(channel)) return
    const mention = '<@' + cfg.bot + '>'
    const start = dm || e.text.includes(mention)
    if (!start && !e.thread_ts) return
    const root = e.thread_ts ?? ts
    const thread = JSON.stringify([cfg.origin, project, identity, harness, cfg.team, cfg.bot, channel, root])
    // Slack can deliver the same message both as an app mention and a channel event.
    const text = e.text.replaceAll(mention, '').trim()
    const work = (queue.get(thread) ?? Promise.resolve()).catch(() => {})
      .then(() => answer(thread, channel, root, ts, user, text, start))
    queue.set(thread, work)
    try { await work } finally { if (queue.get(thread) === work) queue.delete(thread) }
  }
}
