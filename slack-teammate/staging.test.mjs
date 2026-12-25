import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createTeleonomy } from '@teleonomy/sdk'
import { checkIdentity, teammate } from './teammate.ts'

test('two Slack messages share one real session and a duplicate is ignored', async t => {
  const { TELEONOMY_API_URL: origin, TELEONOMY_PROJECT: project, TELEONOMY_TOKEN: token } = process.env
  assert.ok(origin && origin === process.env.TRUSTED_TEST_ORIGIN && new URL(origin).origin === origin &&
    origin.startsWith('https://') && new URL(origin).hostname.replace(/\.$/, '') !== 'api.teleonomy.com')
  assert.ok(project?.match(/^prj_[a-z0-9]+$/) && token)
  const tel = createTeleonomy({ baseUrl: origin, token })
  const target = await tel.identities.createManaged(project)
  const identity = target.name.split('/').at(-1)
  assert.match(identity, /^prn_[a-z0-9]+$/)
  assert.equal(target.name, 'projects/' + project + '/identities/' + identity)
  t.after(async () => {
    await tel.identities.deleteManaged(project, identity)
    const active = await tel.identities.listAll(project)
    assert.ok(!active.some(i => i.name === target.name && i.managed && !i.disableTime))
  })
  await checkIdentity(tel, project, identity)
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const replies = []
  const handle = teammate(tel, db, {
    origin, project, identity, harness: 'codex', team: 'T1', bot: 'U1',
    channels: new Set(['C1']), users: new Set(['U2']),
  }, async (...args) => replies.push(args), 0)
  const event = { type: 'app_mention', text: '<@U1> Standup. Yesterday I reviewed the sample.', channel: 'C1', user: 'U2', ts: '1.0' }
  await handle({ team_id: 'T1', event })
  await handle({ team_id: 'T1', event })
  await handle({ team_id: 'T1', event: { ...event, type: 'message', ts: '2.0', thread_ts: '1.0', text: 'Today I will run the tests.' } })
  assert.equal(replies.length, 2)
  for (const [channel, thread, text] of replies) {
    assert.equal(channel, 'C1')
    assert.equal(thread, '1.0')
    assert.match(text, /Still waiting/)
  }
  const sessions = await tel.sessions.listAll(project, identity)
  assert.equal(sessions.length, 1)
  const turns = await tel.sessions.listTurnsAll(project, identity, sessions[0].name.split('/').at(-1))
  assert.equal(turns.length, 2)
  assert.ok(turns.every(turn => turn.status === 'pending'))
})
