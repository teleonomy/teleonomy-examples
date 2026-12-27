import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const read = file => readFileSync(new URL(file,import.meta.url))
const requireMatch = ok => { if(!ok) throw Error('Unexpected Agent configuration or skill revision') }
export function agentPlan({project,agent}) {
  requireMatch(/^prj_[a-z0-9]+$/.test(project) && /^prn_[a-z0-9]+$/.test(agent))
  const manifest=read('template.yaml').toString()
  requireMatch(manifest.includes('instructions: ./instructions.md'))
  const ids=manifest.match(/^  skills: \[(.+)\]$/m)[1].split(', ').map(s=>s.replace(/^\.\/skills\//,''))
  requireMatch(ids.join(',')==='minutes,standup')
  return {name:'projects/'+project+'/identities/'+agent+'/agentConfig',
    instructions:read('instructions.md').toString(),
    skills:ids.map(id=>({id,skill:'projects/'+project+'/skills/'+id,
      sha256:createHash('sha256').update(read('skills/'+id+'.zip')).digest('hex')}))}
}
export async function installAgent(sdk,c,{verifyOnly=false,preflightOnly=false,record=async()=>{}}={}) {
  const plan=agentPlan(c)
  const get=()=>sdk.agentConfig.get(c.project,c.agent)
  const empty=x=>!x.updateTime && !x.instructions && !x.skills?.length
  const basic=x=>!x.mcpServers?.length && !x.claudeSettings && !x.codexConfig
  const initial=await get()
  requireMatch(basic(initial) && (empty(initial) || initial.instructions===plan.instructions))
  const refs=[]
  async function pin(item,x){
    requireMatch(x.name===item.skill && x.revision?.startsWith(item.skill+'/revisions/') && /^[a-zA-Z0-9_-]+$/.test(x.revision.slice(item.skill.length+11)))
    const rev=await sdk.skills.getSkillRevision(c.project,item.id,x.revision.split('/').at(-1))
    requireMatch(rev.name===x.revision && rev.sha256===item.sha256)
    return {skill:item.skill,revision:x.revision}
  }
  for(const item of plan.skills){
    const existing=await sdk.skills.get(c.project,item.id).catch(e=>{if(e.status===404)return null;throw e})
    refs.push(existing ? await pin(item,existing) : null)
  }
  const matches=x=>basic(x) && x.instructions===plan.instructions && x.skills?.length===refs.length &&
    refs.every((r,i)=>r && x.skills[i].skill===r.skill && x.skills[i].revision===r.revision)
  if(matches(initial))return refs
  requireMatch(!verifyOnly && empty(initial))
  if(preflightOnly)return refs
  for(const [i,item] of plan.skills.entries()){
    if(refs[i])continue
    await record({pending:'skill-'+item.id})
    const x=await sdk.skills.create(c.project,
      {archive:read('skills/'+item.id+'.zip').toString('base64')},{skillId:item.id})
    refs[i]=await pin(item,x)
    await record({pending:null})
  }
  const before=await get()
  requireMatch(empty(before) && basic(before))
  await record({pending:'agentConfig'})
  await sdk.agentConfig.update(c.project,c.agent,{instructions:plan.instructions,skills:refs,mcpServers:[],claudeSettings:'',codexConfig:''})
  requireMatch(matches(await get()))
  await record({pending:null})
  return refs
}
