import {readFileSync} from 'node:fs'
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')

export function plan(config) {
  const {project, agent, slack, verification, control, team, bot, appId} = config
  for (const [value,pattern] of [[project,/^prj_[a-z0-9]+$/],[agent,/^prn_[a-z0-9]+$/],
    [team,/^T[A-Z0-9]+$/],[appId,/^A[A-Z0-9]+$/],
    ...[slack,control,verification].map(id=>[id,/^con_[a-z0-9]+$/])]) {
    if (typeof value !== 'string' || !pattern.test(value)) throw Error('Invalid resource identifier')
  }
  if (config.runner !== agent) throw Error('Cross-identity Session access is unavailable')
  if (new Set([slack,control,verification]).size !== 3 || config.harness !== 'codex')
    throw Error('Expected separate credentials and Codex')
  const parent = 'projects/'+project
  const cfg = {project,agent,slack,control,team,appId,harness:config.harness,
    activity:config.activity===true,markdown:config.markdown===true}
  const source = ['const cfg = '+JSON.stringify(cfg), ...['slack.js','sessions.js','channel.js'].map(read)].join('\n')
  if (Buffer.byteLength(source) > 256*1024) throw Error('Function too large')
  return {
    project, identity:parent+'/identities/'+agent, source,
    webhook: {verification:{provider:'slack',credential:parent+'/credentials/'+verification}},
    events:['app_mention','message.channels','message.groups']
  }
}

export async function deploy(sdk, config, record) {
  const {project,identity,source,webhook} = plan(config)
  const target = await sdk.identities.get(project,config.agent)
  const machine = await sdk.machines.get(project,config.machine)
  if (!target.managed || target.disableTime || target.name !== identity ||
      machine.name !== 'projects/'+project+'/machines/'+config.machine ||
      machine.identity !== identity || machine.state !== 'STATE_RUNNING' || machine.deleteTime)
    throw Error('Check the managed Identity and Machine')
  if ((await sdk.functions.listAll(project)).some(f=>f.identity === identity))
    throw Error('Review existing Function before creation')
  await record({pending:'function'})
  const fn = await sdk.functions.create(project,{identity,source,webhook})
  const id = fn.name?.split('/').pop()
  if (!/^fn_[a-z0-9]+$/.test(id) || fn.name !== 'projects/'+project+'/functions/'+id)
    throw Error('Check creation outcome')
  await record({pending:null,function:fn.name})
  return fn.name
}
