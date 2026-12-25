import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

test('preview stays local and send targets the chosen identity with a repeatable request ID', async t => {
  const calls = []
  const session = 'projects/prj_test/identities/prn_test/sessions/ses_test'
  const turn = session + '/turns/in_test'
  let identity = { managed: true, name: 'projects/prj_test/identities/prn_test' }
  const server = createServer(async (req, res) => {
    let data = ''
    for await (const chunk of req) data += chunk
    calls.push([req.method, req.url, data && JSON.parse(data)])
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/v1/' + turn) {
      return res.end(JSON.stringify({ name: turn, status: 'completed', output: 'Test result', prompt: 'private input' }))
    }
    res.end(JSON.stringify(req.method === 'GET'
      ? identity
      : { session: { name: session }, inputId: 'in_test' }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const env = {
    TELEONOMY_API_URL: 'http://127.0.0.1:' + server.address().port,
    TELEONOMY_PROJECT: 'prj_test', TELEONOMY_IDENTITY: 'prn_test', TELEONOMY_TOKEN: 'fixture',
  }
  const id = '8ecbe37e-81cb-4e7d-b493-609ef079fe62'
  const run = (...args) => promisify(execFile)(process.execPath, ['main.ts', ...args], { env })
  await run('preview', 'minutes', 'reviewer.md')
  await assert.rejects(run('send', 'unknown', 'reviewer.md'))
  assert.equal(calls.length, 0)
  const sent = await run('send', 'reviewer', 'minutes.md', id)
  assert.ok(sent.stdout.includes('npm start -- result ' + turn))
  assert.equal(calls.length, 2)
  assert.equal(calls[1][1], '/v1/projects/prj_test/identities/prn_test/sessions:sendMessage')
  assert.equal(calls[1][2].requestId, id)
  assert.match(calls[1][2].text, /^Review the supplied diff/)
  await run('send', 'minutes', 'reviewer.md')
  assert.match(calls[3][2].text, /^Summarize the supplied transcript/)
  assert.notEqual(calls[3][2].requestId, id)
  await assert.rejects(run('result', turn.replace('prj_test', 'prj_other')), /selected project/)
  assert.equal(calls.length, 4)
  const result = await run('result', turn)
  assert.deepEqual(JSON.parse(result.stdout), { status: 'completed', output: 'Test result' })
  for (const change of [{ managed: false }, { disableTime: '2026-01-01T00:00:00Z' },
    { name: 'projects/prj_other/identities/prn_test' }]) {
    identity = { managed: true, name: 'projects/prj_test/identities/prn_test', ...change }
    await assert.rejects(run('send', 'minutes', 'reviewer.md'), /active managed identity/)
  }
  assert.equal(calls.filter(([method]) => method === 'POST').length, 2)
})
