import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

test('preview, repeat, collision, interrupted creation and scoped removal', async t => {
  const cwd = await mkdtemp(resolve(tmpdir(), 'machine-example-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  let current
  let fail = false
  const calls = []
  const server = createServer(async (req, res) => {
    calls.push(req.method + ' ' + req.url)
    res.setHeader('Content-Type', 'application/json')
    if (req.method === 'POST') {
      let body = ''
      for await (const chunk of req) body += chunk
      current = { ...JSON.parse(body), name: 'projects/prj_test/machines/mch_new', state: 'STATE_CREATING' }
      if (fail) return res.destroy()
    }
    res.end(JSON.stringify(req.url.endsWith('/machines') && req.method === 'GET'
      ? { machines: current ? [current] : [] } : current))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const env = { TELEONOMY_PROJECT: 'prj_test', TELEONOMY_TOKEN: 'fixture',
    TELEONOMY_API_URL: 'http://127.0.0.1:' + server.address().port }
  const run = (action, user = 'alice') => promisify(execFile)(process.execPath,
    [resolve('main.ts'), action, user], { cwd, env })
  await run('preview')
  await assert.rejects(run('remove'))
  assert.equal(calls.length, 0)
  await run('apply')
  await run('apply')
  assert.match((await run('inspect')).stdout, /Recorded machine/)
  const original = current.displayName
  current.displayName = 'changed'
  await assert.rejects(run('remove'), /recorded machine changed/)
  current.displayName = original
  await run('remove')
  await assert.rejects(run('apply'), /Refusing to adopt/)
  fail = true
  await assert.rejects(run('apply', 'bob'))
  assert.match((await run('inspect', 'bob')).stdout, /Unverified match/)
  await assert.rejects(run('remove', 'bob'), /Unconfirmed machine/)
  await assert.rejects(run('apply', 'bob'), /Unconfirmed machine/)
  assert.deepEqual(calls.filter(c => !c.startsWith('GET')), [
    'POST /v1/projects/prj_test/machines', 'DELETE /v1/projects/prj_test/machines/mch_new',
    'POST /v1/projects/prj_test/machines',
  ])
})
