// Operator-side code. No Slack setup material is given to a Function or saved to disk.
import { recovery, CheckpointError, CreationRefused } from './checkpoint.mjs'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import { deploy, plan as build } from './template.mjs'
import { installAgent } from './agent.mjs'
import { brokerSealer } from './seal.mjs'

function check(ok) { if (!ok) throw Error('Unexpected installation response') }
function short(name, prefix, pattern) {
  check(typeof name === 'string' && name.startsWith(prefix) && pattern.test(name.slice(prefix.length)))
  return name.slice(prefix.length)
}
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms))

export function planApp({project,agent,team,name='Teammate',harness='codex',origin}) {
  check(new URL(origin).origin === origin && origin.startsWith('https://'))
  check(typeof name==='string' && name.trim()===name && [...name].length>=1 && [...name].length<=35 &&
    !/[\x00-\x1f\x7f]/.test(name))
  check(/^prj_[a-z0-9]+$/.test(project) && /^prn_[a-z0-9]+$/.test(agent) &&
    /^T[A-Z0-9]+$/.test(team) && harness==='codex')
  return {origin,project,agent,team,name,harness,
    botScopes:['chat:write','reactions:write','app_mentions:read','channels:history','groups:history'],
    botEvents:['app_mention','message.channels','message.groups'],
    paths:['/chat.postMessage','/agents.sessions.setStatus','/reactions.add','/reactions.remove'],
    history:'/conversations.replies',
    creates:['Slack app','Bot OAuth credential','Signing credential','webhook Function'],
    updates:['dedicated Machine identity access and instructions','minutes and standup skills']}
}

function manifest(plan,requestUrl) {
  return {
    display_information:{name:plan.name},
    features:{bot_user:{display_name:plan.name,always_online:true}},
    oauth_config:{scopes:{bot:plan.botScopes},redirect_urls:[plan.origin+'/oauth/callback']},
    settings:{socket_mode_enabled:false,org_deploy_enabled:false,token_rotation_enabled:false,
      ...(requestUrl?{event_subscriptions:{request_url:requestUrl,bot_events:plan.botEvents}}:{})}
  }
}

async function slack(fetchSlack,token,doc,appId) {
  const method=appId?'update':'create'
  const body=new URLSearchParams({manifest:JSON.stringify(doc)})
  if (appId) body.set('app_id',appId)
  const res=await fetchSlack('https://slack.com/api/apps.manifest.'+method,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{Authorization:'Bearer '+token},body
  })
  const result=await res.json()
  if (!appId && result?.ok===false && !result.app_id && !result.credentials &&
      ['token_expired','invalid_auth','not_authed','token_revoked','not_allowed_token_type',
       'missing_scope','managed_app_limit_reached','ratelimited','invalid_manifest'].includes(result.error))
    throw new CreationRefused('Slack refused creation ('+result.error+'). Retry after resolving the refusal.')
  check(res.status===200 && result.ok===true)
  return result
}

// record writes only non-secret identifiers and operation checkpoints.
// The caller must hold an exclusive installation lock for this target.
export async function onboard(sdk, options, {
  configurationToken, consent, record, fetchSlack=fetch, wait=pause, previous
}) {
  let stage='preflight', token
  const saved={...previous}
  const mark=async patch=>{ Object.assign(saved,patch); await record({...saved}) }
  const start=async step=>{stage=step;await mark({pending:step})}
  try {
    const plan=planApp(options)
    const mode=previous===undefined?'fresh':recovery(saved,plan)
    const {project,agent,origin,harness,name,team}=plan
    const parent='projects/'+project
    const owner=parent+'/identities/'+agent
    const credentials=parent+'/credentials/'
    const c=sdk.credentials
    async function verifyClient(id) {
      const client=await c.getOauthClient(project,id)
      check(client.name===credentials+id+'/oauthClient' && client.hasClientSecret &&
        client.redirectUri===origin+'/oauth/callback')
      // The OAuth request is built from the persisted provider, independently
      // of Slack's manifest. An active credential version alone is insufficient.
      const scopes=client.provider?.scopes
      if (!Array.isArray(scopes) || scopes.length!==plan.botScopes.length ||
          !plan.botScopes.every(scope=>scopes.includes(scope)))
        throw new CheckpointError('Registered OAuth scopes differ from the Slack template. Inspect the existing installation before continuing.')
    }
    for(const [resource,methods] of [[c,['create','get','getEncryptionKey','addVersion','useVersion','updateOauthClient']],
      [sdk.identities,['get','getAccess','updateAccess']],[sdk.machines,['get','listAll']],
      [sdk.functions,['create','get','listAll']]])
      check(methods.every(method=>typeof resource?.[method]==='function'))
    const target=await sdk.identities.get(project,agent)
    check(target.name===owner && target.managed && !target.disableTime)
    const machines=(await sdk.machines.listAll(project)).filter(m=>m.identity===owner && m.state==='STATE_RUNNING' && !m.deleteTime)
    check(machines.length===1)
    const machine=short(machines[0].name,parent+'/machines/',/^mch_[a-z0-9]+$/)
    const access=await sdk.identities.getAccess(project,agent)
    const reconcile=mode==='verify-access'
    const rule=reconcile ? access.statements?.find(x=>x.credential===credentials+saved.control) : access.statements?.[0]
    check(access.name===owner+'/access' && access.etag && access.statements?.length===(reconcile?3:1) && rule &&
      rule.action==='ACTION_USE' && rule.effect==='EFFECT_ALLOW' &&
      !rule.paths?.length && !rule.methods?.length && !rule.tools?.length)
    const control=short(rule.credential,credentials,/^con_[a-z0-9]+$/)
    const api=await c.get(project,control)
    check(api.name===rule.credential && api.provider==='teleonomy' && !api.disconnectTime)
    const owned=async()=> (await sdk.functions.listAll(project)).filter(f=>f.identity===owner)
    const before=await owned()
    check(mode==='fresh'?before.length===0:saved.control===control && before.length===1 && before[0].name===saved.function)
    let reopenConsent=false
    if (mode!=='fresh') {
      stage='resume'
      check(saved.machine===machine)
      await verifyClient(saved.slack)
      for (const [role,auth] of [['slack','oauth'],['verification','signing_secret']]) {
        const meta=await c.get(project,saved[role])
        if(role==='slack' && mode==='verify-consent' && String(meta.version??0)==='0')reopenConsent=true
        check(!meta.disconnectTime && meta.provider===(role==='slack'?'slack':'webhook') &&
          (role==='slack'||/^[1-9][0-9]*$/.test(meta.version)) &&
          meta.name===credentials+saved[role] && meta.auth===auth && !meta.disconnectTime &&
          meta.displayName==='Teammate '+saved.appId+' '+role)
      }
    }
    await installAgent(sdk,{project,agent},{preflightOnly:true,verifyOnly:reconcile})
    const seal=mode==='fresh'?await brokerSealer(await c.getEncryptionKey()):null

    if(mode==='fresh'){
      stage='token'
      token=await configurationToken()
      check(typeof token==='string' && /^[!-~]{1,2048}$/.test(token))
      Object.assign(saved,{schema:1,name,project,agent,machine,origin,harness,team,control})
      // A new app has no verification key yet. Subscribe only after the Function is active.
      await start('manifest-create')
      const made=await slack(fetchSlack,token,manifest(plan))
      const appId=made.app_id
      check(typeof appId==='string' && /^A[A-Z0-9]+$/.test(appId))
      await mark({appId,pending:null})
      stage='app-credentials'
      const details=made.credentials
      check([details.client_id,details.client_secret,details.signing_secret].every(v=>typeof v==='string' && v.length>0))
      async function create(provider,role) {
        await start('create-'+role)
        const auth=provider==='slack'?'oauth':'signing_secret'
        const item=await c.create(project,{provider,auth,displayName:'Teammate '+appId+' '+role})
        const id=short(item.name,credentials,/^con_[a-z0-9]+$/)
        check(item.provider===provider && item.auth===auth && !item.disconnectTime && String(item.version??0)==='0')
        await mark({[role]:id,pending:null})
        return id
      }
      const bot=await create('slack','slack')
      const signing=await create('webhook','verification')
      check(bot!==signing)
      await start('signing-version')
      const signingName=credentials+signing
      const version=await c.addVersion(project,signing,{encryptedSecret:await seal(signingName,details.signing_secret)})
      delete details.signing_secret
      const number=short(version.name,signingName+'/versions/',/^[1-9][0-9]*$/)
      check(version.state==='STATE_ENABLED'||version.state==='STATE_CURRENT')
      if (version.state!=='STATE_CURRENT') await c.useVersion(project,signing,{version:number})
      const current=await c.get(project,signing)
      check(current.name===signingName && String(current.version)===number && !current.disconnectTime)
      await start('oauth-client')
      const clientName=credentials+bot+'/oauthClient'
      const client=await c.updateOauthClient(project,bot,{clientId:details.client_id,
        encryptedClientSecret:await seal(clientName,details.client_secret),provider:{scopes:plan.botScopes}},
        {updateMask:'clientId,encryptedClientSecret,provider'})
      delete details.client_secret
      check(client.name===clientName && client.hasClientSecret && client.clientId===details.client_id &&
        client.redirectUri===origin+'/oauth/callback')
      await verifyClient(bot)
    }
    const {appId,slack:bot,verification}=saved
    const cfg={project,agent,runner:agent,machine,team,appId,slack:bot,verification,control,harness,activity:true,markdown:true}
    const expected=build(cfg)
    if(mode==='fresh') await deploy(sdk,cfg,mark)
    stage='function-verification'
    const id=short(saved.function,parent+'/functions/',/^fn_[a-z0-9]+$/)
    async function verify(){
      const f=await sdk.functions.get(project,id)
      check(f.name===saved.function && f.identity===owner && f.source===expected.source &&
        f.webhook?.verification?.credential===credentials+verification &&
        f.webhook.verification.provider==='slack' && f.webhook.uri===origin+'/hooks/'+id)
      return f
    }
    let fn=await verify()
    for(let i=0;i<60 && fn.state!=='STATE_ACTIVE';i++){await wait(1000);fn=await verify()}
    check(fn.state==='STATE_ACTIVE')
    if(mode==='fresh'){
      await start('manifest-update')
      const updated=await slack(fetchSlack,token,manifest(plan,fn.webhook.uri),appId)
      token=undefined
      check(!updated.app_id||updated.app_id===appId)
      await start('oauth-consent')
    }
    stage='oauth-consent'
    if(mode==='fresh'||reopenConsent)await consent(origin+'/connect/'+project+'/'+bot)
    for(let i=0;i<120;i++){
      const item=await c.get(project,bot)
      check(item.name===credentials+bot && item.provider==='slack' && !item.disconnectTime)
      if(/^[1-9][0-9]*$/.test(item.version))break
      check(!reconcile && i<119)
      await wait(5000)
    }
    await verifyClient(bot)
    check((await verify()).state==='STATE_ACTIVE' && (await owned()).length===1 &&
      (await sdk.identities.getAccess(project,agent)).etag===access.etag)
    stage='agent-config'
    await installAgent(sdk,cfg,{record:mark,verifyOnly:reconcile})
    const latest=await sdk.identities.getAccess(project,agent)
    check(latest.etag===access.etag && (await owned()).length===1 && (await verify()).state==='STATE_ACTIVE')
    if(!reconcile) await start('access')
    const allow=(method,paths)=>({credential:credentials+bot,action:'ACTION_USE',effect:'EFFECT_ALLOW',methods:[method],paths})
    const statements=[rule,allow('POST',plan.paths),allow('GET',[plan.history])]
    const changed=reconcile ? access : await sdk.identities.updateAccess(project,agent,{etag:access.etag,statements},{updateMask:'statements'})
    const after=await sdk.identities.getAccess(project,agent)
    // The service orders these three distinct allow rules by credential.
    // Match each exactly once, retaining every field and rejecting extras.
    const normalize=({methods=[],paths=[],tools=[],...rest})=>({...rest,methods,paths:[...paths].sort(),tools})
    const remaining=after.statements.map(normalize)
    check(after.name===access.name && after.etag && after.etag===changed.etag && remaining.length===statements.length)
    for(const expectedRule of statements){
      const index=remaining.findIndex(actual=>isDeepStrictEqual(actual,normalize(expectedRule)))
      check(index>=0)
      remaining.splice(index,1)
    }
    await mark({complete:true,pending:null,accessEtag:after.etag,version:fn.version,
      sourceSha256:createHash('sha256').update(fn.source).digest('hex')})
    return {...saved}
  } catch (error) {
    if(error instanceof CheckpointError) throw error
    if(stage==='token') throw new CheckpointError('Token input cancelled or invalid. Retry the same install command.')
    throw Error('Installation stopped at '+stage+'. Inspect the checkpoint before retrying.')
  } finally {token=undefined}
}
