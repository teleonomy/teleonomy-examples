import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createTeleonomy } from '@teleonomy/sdk'
import { checkIdentity, teammate } from './teammate.ts'

const cfg = {
  project: 'prj_demo', identity: 'prn_demo', team: 'T1', bot: 'U1', harness: 'codex',
  channels: new Set(['C1', 'C2']), users: new Set(['U2', 'U3']), origin: 'https://example.test',
}
const parent = 'projects/prj_demo/identities/prn_demo'
const event = (fields = {}) => ({ team_id: 'T1', event: {
  type: 'app_mention', channel: 'C1', user: 'U2', ts: '1.1', text: '<@U1> minutes please', ...fields,
} })

function fixture(t, status = 'done') {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const requests = [], replies = []
  const tel = createTeleonomy({ baseUrl: cfg.origin, fetch: async req => {
    const path = new URL(req.url).pathname
    if (req.method === 'POST') {
      assert.equal(path, '/v1/' + parent + '/sessions:sendMessage')
      const body = await req.json()
      requests.push(body)
      const name = body.session ?? parent + '/sessions/ses_' + requests.length
      return Response.json({ session: { name }, inputId: 'turn_' + requests.length })
    }
    if (path === '/v1/' + parent) return Response.json({ name: parent, managed: true })
    return Response.json({ name: path.slice(4), status, output: status === 'done' ? 'Answer' : 'private diagnostic' })
  } })
  const build = (options = cfg) => teammate(tel, db, options, async (...args) => replies.push(args), 0)
  return { tel, build, handle: build(), requests, replies }
}

test('coalesces overlapping deliveries, serializes follow-ups and persists the thread', async t => {
  const { handle, requests, replies, build, tel } = fixture(t)
  await checkIdentity(tel, cfg.project, cfg.identity)
  await Promise.all([handle(event()), handle(event({ type: 'message' })),
    handle(event({ type: 'message', ts: '1.2', thread_ts: '1.1', user: 'U3', text: 'What next?' }))])
  await build()(event())
  await build()(event({ type: 'message', ts: '1.3', thread_ts: '1.1', text: 'Standup' }))
  assert.equal(requests.length, 3)
  assert.equal(requests[0].session, undefined)
  assert.match(requests[0].text, /Slack user U2: minutes please$/)
  assert.match(requests[1].text, /Slack user U3: What next\?$/)
  assert.equal(requests[1].session, parent + '/sessions/ses_1')
  assert.equal(requests[2].session, requests[1].session)
  assert.equal(new Set(requests.map(r => r.requestId)).size, 3)
  assert.deepEqual(replies, Array(3).fill(['C1', '1.1', 'Answer']))
})

test('direct messages, different channels and new roots start independent conversations', async t => {
  const { handle, requests, replies } = fixture(t)
  await handle(event())
  await handle(event({ channel: 'C2' }))
  await handle(event({ ts: '1.2' }))
  await handle(event({ type: 'message', channel_type: 'im', channel: 'D1', text: 'hello' }))
  assert.equal(requests.length, 4)
  assert.ok(requests.every(r => !r.session))
  assert.deepEqual(replies.at(-1), ['D1', '1.1', 'Answer'])
})

test('ignores unauthorized workspaces, users, channels, bot loops, edits and unrelated messages', async t => {
  const { handle, requests, replies } = fixture(t)
  for (const fields of [{ user: 'U4' }, { user: 'U1' }, { channel: 'C4' }, { bot_id: 'B1' },
    { subtype: 'message_changed' }, { type: 'message', text: 'hello' },
    { type: 'message', text: 'hello', thread_ts: 'other' }, { type: 'reaction_added' }]) {
    await handle(event(fields))
  }
  await handle({ ...event(), team_id: 'T2' })
  await handle({ ...event(), is_ext_shared_channel: true })
  assert.deepEqual([requests, replies], [[], []])
})

test('reports cancelled, failed and pending turns without exposing diagnostics', async t => {
  for (const status of ['cancelled', 'failed', 'pending']) {
    const { handle, replies } = fixture(t, status)
    await handle(event())
    assert.match(replies[0][2], status === 'pending' ? /Still waiting/ : /could not finish/)
    assert.doesNotMatch(replies[0][2], /private diagnostic/)
  }
})

test('Socket Mode acknowledges before work and the Slack client replies in the original thread', async t => {
  const { listener, threadedReply } = await import('./slack.ts')
  const { WebClient } = await import('@slack/web-api')
  const { createServer } = await import('node:http')
  const order = []
  let payload
  const server = createServer(async (req, res) => {
    let data = ''
    for await (const chunk of req) data += chunk
    payload = { path: req.url, body: new URLSearchParams(data) }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end('{"ok":true}')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const web = new WebClient('fixture', {
    slackApiUrl: 'http://127.0.0.1:' + server.address().port + '/', retryConfig: { retries: 0 },
  })
  await listener(async body => {
    order.push('work')
    await threadedReply(web)(body.event.channel, body.event.ts, 'Hello <!channel>')
  })({ ack: async () => order.push('ack'), type: 'events_api', body: event() })
  assert.deepEqual(order, ['ack', 'work'])
  assert.equal(payload.path, '/chat.postMessage')
  assert.equal(payload.body.get('channel'), 'C1')
  assert.equal(payload.body.get('thread_ts'), '1.1')
  assert.equal(payload.body.get('text'), 'Hello &lt;!channel&gt;')
  assert.equal(JSON.parse(payload.body.get('blocks'))[0].text.type, 'plain_text')
})
