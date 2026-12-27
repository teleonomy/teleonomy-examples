import test from 'node:test'
import assert from 'node:assert/strict'
import {createTeleonomy} from '@teleonomy/sdk'
import {plan,deploy} from './template.mjs'
import cfg from './teammate.example.json' with {type:'json'}

const spec=plan(cfg)
const {default:fn}=await import('data:text/javascript;base64,'+Buffer.from(spec.source).toString('base64'))
const session=spec.identity+'/sessions/ses_1'
const message=(ts,type='message',thread_ts)=>({type:'event_callback',team_id:'T1',api_app_id:'ADEMO',authorizations:[{is_bot:true,team_id:'T1',user_id:'U1'}],
  event:{ts,type,thread_ts,channel:'G1',user:'U2',text:'private input'}})
function fixture(t,{phase='final_answer',lost=false,status='done',text='answer',history=[]}={}) {
  let state
  const timers=new Map(), sends=[], posts=[]
  const ctx={alarms:{set:(key,at)=>timers.set(key,at)},credential:id=>'https://mock.invalid/'+id}
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const path=new URL(url).pathname
    const body=options.body && JSON.parse(options.body)
    if(path.endsWith('/sessions:sendMessage')) {
      sends.push(body)
      return Response.json({session:{name:session},inputId:'turn_'+sends.length})
    }
    if(path.includes('/turns/')) {
      const output=[{type:'item.completed',item:{type:'agent_message',phase,text}},{type:'turn.completed'}].map(x=>JSON.stringify(x)).join('\n')
      return Response.json({status,output,name:path.split('/v1/')[1]})
    }
    if(path.endsWith('/chat.postMessage')) {
      posts.push(body)
      if(lost) throw Error('lost')
    }
    if(path.endsWith('/conversations.replies')) return Response.json({ok:true,messages:history})
    return Response.json({ok:true})
  })
  async function run(input) {
    const out=await fn.run({...input,state:structuredClone(state)},ctx)
    state=out.state
    return out
  }
  async function drain(){
    for(let i=0;timers.size;i++) {
      assert(i<30)
      const key=timers.keys().next().value
      timers.delete(key)
      await run({cause:'ALARM',attempt:1,key})
    }
  }
  return {run,drain,posts,sends,timers,state:()=>state,
    webhook:body=>run({cause:'WEBHOOK',request:{method:'POST',body:JSON.stringify(body)}})}
}
test('setup uses SDK Functions without Channel CRUD',async()=>{
  const client=createTeleonomy({fetch:async req=>{
    const path=new URL(req.url).pathname
    if(path.endsWith('/identities/prn_agent'))return Response.json({name:spec.identity,managed:true})
    if(path.endsWith('/machines/mch_demo'))return Response.json({name:'projects/prj_demo/machines/mch_demo',state:'STATE_RUNNING',identity:spec.identity})
    assert.equal(path,'/v1/projects/prj_demo/functions')
    if(req.method==='GET')return Response.json({functions:[]})
    assert.deepEqual(await req.json(),{source:spec.source,identity:spec.identity,webhook:spec.webhook})
    return Response.json({name:'projects/prj_demo/functions/fn_demo'})
  }})
  const receipts=[]
  await deploy(client,cfg,x=>receipts.push(x))
  assert.deepEqual(receipts,[{pending:'function'},{pending:null,function:'projects/prj_demo/functions/fn_demo'}])
})
test('cross-identity setup fails before writing',async()=>{
  await assert.rejects(deploy({}, {...cfg,runner:'prn_other'}),/Cross-identity/)
})
test('challenge, irrelevant traffic and direct invocation',async t=>{
  const f=fixture(t)
  assert.equal((await f.webhook({type:'url_verification',challenge:'probe'})).response.body,'probe')
  await f.webhook(message('1.0'))
  await f.webhook(message('2.0','message','1.0'))
  assert(!JSON.stringify(f.state()).includes('private input'))
  assert.equal(f.timers.size,0)
  await assert.rejects(f.run({cause:'INVOKE'}),/Unexpected trigger/)
})
test('duplicate mention and pending follow-up use one session',async t=>{
  const f=fixture(t)
  await f.webhook(message('1.0','app_mention'))
  await f.webhook(message('1.0','app_mention'))
  await f.webhook(message('2.0','message','1.0'))
  await f.drain()
  assert.equal(f.sends.length,2)
  assert.equal(f.sends[1].session,session)
  assert.deepEqual(f.posts.map(p=>[p.channel,p.thread_ts,p.markdown_text]),[['G1','1.0','answer'],['G1','1.0','answer']])
})
for(const phase of ['commentary',''])test('never posts unconfirmed text '+phase,async t=>{
  const f=fixture(t,{phase})
  await f.webhook(message('1.0','app_mention'))
  await f.drain()
  assert.notEqual(f.posts[0].markdown_text,'answer')
})
test('lost post response is not retried',async t=>{
  const f=fixture(t,{lost:true})
  await f.webhook(message('1.0','app_mention'))
  await assert.rejects(f.drain(),/Slack delivery failed/)
  await assert.rejects(f.run({cause:'ALARM',attempt:2,key:f.state().queue[0].requestId}),/Reconcile/)
  assert.equal(f.posts.length,1)
})
test('thread history is read only when addressed and limited to earlier messages',async t=>{
  const f=fixture(t,{history:[{user:'U3',ts:'1.0',text:'root'},{user:'U4',ts:'2.0',thread_ts:'1.0',text:'context'},{user:'U3',ts:'4.0',thread_ts:'1.0',text:'future'}]})
  await f.webhook(message('2.0','message','1.0'))
  await f.drain()
  assert.equal(f.sends.length,0)
  await f.webhook(message('3.0','app_mention','1.0'))
  await f.drain()
  assert.match(f.sends[0].text,/root/)
  assert.match(f.sends[0].text,/context/)
  assert.doesNotMatch(f.sends[0].text,/future/)
})
test('failed Turn cannot post a final-looking output',async t=>{
  const f=fixture(t,{status:'failed'})
  await f.webhook(message('1.0','app_mention'))
  await f.drain()
  assert.notEqual(f.posts[0].markdown_text,'answer')
})
test('long replies retain all characters',async t=>{
  const text='🐈'.repeat(20000)
  const f=fixture(t,{text})
  await f.webhook(message('1.0','app_mention'))
  await f.drain()
  assert.equal(f.posts.map(x=>x.markdown_text).join(''),text)
})
test('rejects a different app, team, missing bot authorization, bot echo and DM',async t=>{
  const f=fixture(t)
  const mention=message('1.0','app_mention')
  for(const delta of [
    {api_app_id:'AOTHER'}, {team_id:'T2'}, {authorizations:[]},
    {event:{...mention.event,user:'U1'}}, {event:{...mention.event,bot_id:'B2'}},
    {event:{...mention.event,channel:'D1'}}
  ]) await f.webhook({...mention,...delta})
  assert.equal(f.timers.size,0)
  assert.deepEqual(f.state(),{sessions:{},queue:[],seen:{}})
})
