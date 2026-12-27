import assert from 'node:assert/strict'
import { createTeleonomy } from '@teleonomy/sdk'
import { Aes256Gcm, CipherSuite, HkdfSha256 } from '@hpke/core'
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519'
import { onboard, planApp } from './onboard.mjs'
import { createHash } from 'node:crypto'
import { writeFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
const options={origin:'https://control.invalid',project:'prj_demo',agent:'prn_agent',team:'T1'}
const plan=planApp(options)
const p='projects/prj_demo', agent=p+'/identities/prn_agent', runner=agent
const bot=p+'/credentials/con_bot', signing=p+'/credentials/con_sign', machine=p+'/machines/mch_one'
const fn=p+'/functions/fn_one'
const suite=new CipherSuite({kem:new DhkemX25519HkdfSha256(),kdf:new HkdfSha256(),aead:new Aes256Gcm()})
const pair=await suite.kem.generateKeyPair()
const raw=await suite.kem.serializePublicKey(pair.publicKey)
const key={publicKeyset:JSON.stringify({primaryKeyId:77,key:[{keyId:77,status:'ENABLED',outputPrefixType:'TINK',
  keyData:{typeUrl:'type.googleapis.com/google.crypto.tink.HpkePublicKey',
    value:Buffer.concat([Buffer.from([26,32]),Buffer.from(raw)]).toString('base64')}}]})}
async function openDummy(data,name){
  const bytes=Buffer.from(data,'base64')
  assert.equal(bytes[0],1)
  assert.equal(bytes.readUInt32BE(1),77)
  const r=await suite.createRecipientContext({recipientKey:pair.privateKey,info:new TextEncoder().encode(name),
    enc:Uint8Array.from(bytes.subarray(5,37)).buffer})
  return new TextDecoder().decode(await r.open(Uint8Array.from(bytes.subarray(37))))
}
function fixture(failure=''){
  const base={action:'ACTION_USE',effect:'EFFECT_ALLOW',credential:p+'/credentials/con_api'}
  const s={events:[],history:[],access:{statements:[base],name:runner+'/access',etag:'none'},api:[],writes:[]}
  const identity={name:agent,managed:true}, vm={name:machine,state:'STATE_RUNNING',identity:agent}
  const skills=new Map()
  let profile=failure==='other-agent-config'?{instructions:'custom'}:{}
  const sdk=createTeleonomy({baseUrl:options.origin,fetch:async req=>{
    const u=new URL(req.url), path=u.pathname.slice(4), method=req.method
    assert.equal(u.origin,options.origin)
    const data=method==='GET'?{}:await req.json()
    const op=method+' '+path
    s.api.push(op)
    if(method!=='GET')s.writes.push(op)
    assert.doesNotMatch(JSON.stringify(data),/dummy-(token|client-secret|signing)/)
    const ok=val=>Response.json(val)
    if(op==='GET '+agent+'/agentConfig')return ok(profile)
    if(op==='PATCH '+agent+'/agentConfig'){
      assert.deepEqual(data.skills.map(x=>x.skill),['minutes','standup'].map(id=>p+'/skills/'+id))
      assert.equal(data.instructions,readFileSync(new URL('instructions.md',import.meta.url),'utf8'))
      return ok(profile=data)
    }
    if(op==='POST '+p+'/skills'){
      const name=path+'/'+u.searchParams.get('skillId'), revision=name+'/revisions/1'
      assert.ok(!skills.has(name))
      skills.set(name,{name,revision})
      skills.set(revision,{name:revision,sha256:createHash('sha256').update(Buffer.from(data.archive,'base64')).digest('hex')})
      return ok(skills.get(name))
    }
    if(method==='GET' && path.startsWith(p+'/skills/'))return skills.has(path)?ok(skills.get(path)):Response.json({},{status:404})
    switch(op){
      case 'GET encryptionKey':return ok(failure==='key'?{}:key)
      case 'GET '+agent:return ok(identity)
      case 'GET '+p+'/machines':return ok({machines:[vm]})
      case 'GET '+machine:return ok(vm)
      case 'POST '+p+'/credentials':{
        const id=data.provider==='slack'?'bot':'signing'
        assert.equal(data.auth,id==='bot'?'oauth':'signing_secret')
        s[id]={...data,name:id==='bot'?bot:signing}
        return ok(s[id])
      }
      case 'GET '+bot:return ok(s.bot)
      case 'GET '+signing:return ok(s.signing)
      case 'POST '+signing+':addVersion':
        assert.equal(await openDummy(data.encryptedSecret,signing),'dummy-signing')
        await assert.rejects(openDummy(data.encryptedSecret,bot))
        if(failure==='seal')throw Error('dummy-signing')
        if(failure==='current')s.signing.version='1'
        return ok({name:signing+'/versions/1',state:failure==='current'?'STATE_CURRENT':'STATE_ENABLED'})
      case 'POST '+signing+':useVersion':
        assert.equal(data.version,'1')
        s.signing.version='1'
        return ok(s.signing)
      case 'GET '+bot+'/oauthClient':
        return ok({name:bot+'/oauthClient',provider:{scopes:s.oauthScopes},hasClientSecret:true,redirectUri:options.origin+'/oauth/callback'})
      case 'PATCH '+bot+'/oauthClient':
        assert.equal(u.searchParams.get('updateMask'),'clientId,encryptedClientSecret,provider')
        assert.equal(await openDummy(data.encryptedClientSecret,bot+'/oauthClient'),'dummy-client-secret')
        assert.deepEqual(data.provider.scopes,plan.botScopes)
        s.oauthScopes=data.provider.scopes.filter(x=>x!==failure).reverse()
        return ok({name:bot+'/oauthClient',clientId:data.clientId,hasClientSecret:true,
          redirectUri:(failure==='redirect'?'https://wrong.invalid':options.origin)+'/oauth/callback'})
      case 'GET '+base.credential:return ok({name:base.credential,provider:'teleonomy'})
      case 'GET '+runner+'/access':return ok(s.access)
      case 'PATCH '+runner+'/access':
        assert.equal(s.consent,true)
        assert.equal(data.etag,'none')
        assert.equal(u.searchParams.get('updateMask'),'statements')
        assert.deepEqual(data.statements,[base,{action:'ACTION_USE',effect:'EFFECT_ALLOW',credential:bot,
          methods:['POST'],paths:['/chat.postMessage','/agents.sessions.setStatus','/reactions.add','/reactions.remove']},
          {action:'ACTION_USE',effect:'EFFECT_ALLOW',credential:bot,methods:['GET'],paths:['/conversations.replies']}])
        s.access={...s.access,...data,etag:'next'}
        if(failure==='sorted-access')s.access.statements.reverse().forEach(rule=>rule.paths?.sort())
        if(failure==='lost-access')throw Error('ambiguous')
        return ok(s.access)
      case 'GET '+p+'/functions':return ok({functions:s.fn?[s.fn]:[]})
      case 'POST '+p+'/functions':
        assert.equal(data.identity,agent)
        assert.equal(data.webhook.verification.credential,signing)
        s.fn={...data,name:fn,state:'STATE_ACTIVE',webhook:{...data.webhook,uri:options.origin+'/hooks/fn_one'}}
        return ok(s.fn)
      case 'GET '+fn:return ok(s.fn)
      default:throw Error('Unexpected '+op)
    }
  }})
  s.sdk=sdk
  const run=(overrides={})=>onboard(sdk,options,{
    configurationToken:async()=>'dummy-token',record:async x=>s.history.push(x),
    consent:async url=>{
      assert.equal(url,options.origin+'/connect/prj_demo/con_bot')
      assert.equal(s.events.length,2)
      s.consent=true
      if(failure==='deny')throw Error('OAuth denied')
      if(failure==='race')s.access.etag='other'
      if(failure==='drift')s.fn.source='changed'
      if(failure!=='timeout')s.bot.version='1'
    },
    wait:async()=>{},
    fetchSlack:async(url,init)=>{
      assert.equal(init.redirect,'error')
      assert.equal(init.headers.Authorization,'Bearer dummy-token')
      const doc=JSON.parse(init.body.get('manifest'))
      s.events.push(doc)
      assert.deepEqual(doc.oauth_config.redirect_urls,[options.origin+'/oauth/callback'])
      if(url==='https://slack.com/api/apps.manifest.create'){
        assert.equal(doc.settings.event_subscriptions,undefined)
        if(failure==='lost-app') throw Error('dummy-token')
        return Response.json({ok:true,app_id:'A123',credentials:{client_id:'dummy-id',
          client_secret:'dummy-client-secret',signing_secret:'dummy-signing'}})
      }
      assert.equal(url,'https://slack.com/api/apps.manifest.update')
      assert.equal(init.body.get('app_id'),'A123')
      assert.equal(doc.settings.event_subscriptions.request_url,s.fn.webhook.uri)
      assert.equal(s.signing.version,'1')
      assert.deepEqual(doc.settings.event_subscriptions.bot_events,['app_mention','message.channels','message.groups'])
      return Response.json({ok:failure!=='update'})
    },...overrides
  })
  return {s,run}
}

import test from 'node:test'
import {withCheckpoint} from './checkpoint.mjs'
import {tmpdir} from 'node:os'
test('fresh setup uses only SDK operations and keeps the API rule',async()=>{
  const {run,s}=fixture()
  assert.equal((await run()).complete,true)
  assert.equal(s.access.statements.length,3)
  assert.doesNotMatch(JSON.stringify(s.history),/dummy-|encryptedSecret/)
})
for(const flag of ['key','seal','redirect','update','groups:history','race','drift','lost-app','other-agent-config','deny','timeout']){
  test('refuse unsafe setup '+flag,async()=>{
    const {run,s}=fixture(flag)
    await assert.rejects(run())
    assert.equal(s.access.statements.length,1)
  })
}
test('cancel, retry, resume OAuth and reject replay',async t=>{
  const dir=mkdtempSync(tmpdir()+'/setup-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=dir+'/state.json'
  const {run,s}=fixture()
  const stop=async()=>{throw Error('cancel')}
  const start=extra=>withCheckpoint(file,plan,ctx=>run({...ctx,...extra}))
  await assert.rejects(start({configurationToken:stop}))
  assert(!existsSync(file))
  await assert.rejects(start({consent:stop}))
  assert.equal((await start({configurationToken:stop})).complete,true)
  await assert.rejects(start({}))
  assert.equal(s.events.length,2)
  assert.equal(s.writes.filter(x=>x.endsWith('/functions')).length,1)
  for(const value of ['{}','{"unknown":true}','{']){
    writeFileSync(file,value)
    await assert.rejects(start({}))
    assert.equal(readFileSync(file,'utf8'),value)
  }
})

test('server order of rules and paths does not affect verification',async()=>{
  const {run}=fixture('sorted-access')
  assert.equal((await run()).complete,true)
})
test('reconcile committed access after response loss using reads only',async()=>{
  const {run,s}=fixture('lost-access')
  await assert.rejects(run())
  const previous=s.history.at(-1)
  assert.equal(previous.pending,'access')
  const writes=s.writes.length
  s.access.statements.reverse()
  const retry=()=>run({previous,configurationToken:assert.fail,consent:assert.fail,fetchSlack:assert.fail})
  const intact=structuredClone(s.access)
  s.access.statements[0].paths.push('/extra')
  await assert.rejects(retry())
  s.access=structuredClone(intact)
  s.access.statements[0]=s.access.statements[1]
  await assert.rejects(retry())
  s.access=structuredClone(intact)
  s.access.statements.pop()
  await assert.rejects(retry())
  s.access=intact
  assert.equal((await retry()).complete,true)
  assert.equal(s.writes.length,writes)
})
