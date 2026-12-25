import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createTeleonomy } from '@teleonomy/sdk'

const [mode, user] = process.argv.slice(2)
const { TELEONOMY_PROJECT: project, TELEONOMY_TOKEN: token,
  TELEONOMY_API_URL: baseUrl = 'https://api.teleonomy.com' } = process.env
if (!['preview', 'inspect', 'apply', 'remove'].includes(mode) || !user || process.argv.length !== 4 ||
    !project?.match(/^prj_[a-z0-9]+$/)) {
  throw new Error('Set TELEONOMY_PROJECT and run npm start -- preview|inspect|apply|remove USER_ID')
}

const scope = JSON.stringify([new URL(baseUrl).origin, project, user])
const displayName = 'user-' + createHash('sha256').update(scope).digest('hex').slice(0, 24)
const state = '.teleonomy/' + displayName + '.json'
const spec = { displayName, image: 'ubuntu-24.04', cpus: 2, memoryLimitBytes: '8589934592' }
const prefix = 'projects/' + project + '/machines/'
const raw = await readFile(state, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error
  return undefined
})
function ownedId(name?: string) {
  if (!name?.startsWith(prefix) || !/^mch_[a-z0-9]+$/.test(name.slice(prefix.length))) {
    throw new Error('Unconfirmed machine. Inspect the project before modifying ' + state)
  }
  return name.slice(prefix.length)
}
const entry = raw === undefined ? undefined : JSON.parse(raw)
const pending = entry?.pending === true && entry.displayName === displayName
const recorded = raw === undefined || pending ? undefined : ownedId(entry?.name)
if (pending && mode !== 'inspect') {
  throw new Error('Unconfirmed machine. Run npm start -- inspect USER_ID before modifying ' + state)
}
console.log({ project, baseUrl: new URL(baseUrl).origin, ...spec, recorded })
if (mode === 'preview') {
  console.log(recorded ? 'Apply will check the recorded machine.' : 'Apply will create one billable machine and boot volume.')
} else {
  if (!token) throw new Error('Set TELEONOMY_TOKEN')
  if (mode === 'remove' && !recorded) throw new Error('No owned machine recorded')
  const tel = createTeleonomy({ token, baseUrl })
  if (mode === 'inspect') {
    console.log({ state, pending })
    let matches = 0
    for await (const machine of tel.machines.listItems(project)) {
      if (machine.displayName !== displayName && machine.name !== prefix + recorded) continue
      matches++
      console.log(machine.name, machine.state, recorded && machine.name === prefix + recorded &&
        machine.displayName === displayName ? 'Recorded machine' : 'Unverified match')
    }
    if (!matches) console.log('No active matches. A pending request may still complete.')
    if (pending) console.log('Verify creation and billing in the dashboard before clearing the pending file.')
  } else {
    let id = recorded
    if (!id) {
      for await (const machine of tel.machines.listItems(project)) {
        if (machine.displayName === displayName) throw new Error('Name already in use. Refusing to adopt an existing machine.')
      }
      await mkdir('.teleonomy', { recursive: true, mode: 0o700 })
      // An exclusive pending file also blocks a replay after a lost response.
      await writeFile(state, JSON.stringify({ pending: true, displayName }), { flag: 'wx', mode: 0o600 })
      const machine = await tel.machines.create(project, spec)
      id = ownedId(machine.name)
      console.log('Created', machine.name)
      await writeFile(state + '.new', JSON.stringify({ name: machine.name }), { flag: 'wx', mode: 0o600 })
      await rename(state + '.new', state)
    }
    const current = await tel.machines.get(project, id)
    if (current.name !== prefix + id || current.displayName !== displayName) {
      throw new Error('The recorded machine changed. Inspect it before proceeding.')
    }
    if (mode === 'remove') {
      await tel.machines.delete(project, id)
      await rm(state)
      console.log('Requested deletion of', current.name)
    } else {
      console.log(current.name, current.state)
    }
  }
}
