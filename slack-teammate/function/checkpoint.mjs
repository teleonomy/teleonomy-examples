import { lstatSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'

export class CheckpointError extends Error {}
export class CreationRefused extends CheckpointError {}
function requireState(ok, message='Checkpoint is inconsistent. No operation was replayed.') {
  if (!ok) throw new CheckpointError(message)
}
function snapshot(path) {
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if (!stat) return undefined
  requireState(stat.isFile() && stat.nlink===1 && stat.size>0 && stat.size<16384)
  return readFileSync(path,'utf8')
}

export function recovery(state,plan) {
  requireState(state?.schema===1 && state.origin===plan.origin && state.name===plan.name &&
    state.project===plan.project && state.agent===plan.agent && state.team===plan.team &&
    state.harness===plan.harness && ['oauth-consent','access'].includes(state.pending) &&
    Object.keys(state).every(k=>['project','agent','team','origin','name','schema','machine','function','appId',
      'slack','verification','control','harness','pending'].includes(k)) &&
    /^A[A-Z0-9]+$/.test(state.appId) && [state.slack,state.verification,state.control].every(id=>/^con_[a-z0-9]+$/.test(id)) &&
    state.function?.startsWith('projects/'+plan.project+'/functions/') && /^fn_[a-z0-9]+$/.test(state.function.split('/')[3]) &&
    state.function.split('/').length===4, 'Inspect existing installation. No operation was replayed.')
  return state.pending==='access'?'verify-access':'verify-consent'
}

// Readers never discard a pending write or reclaim a lock by age.
export async function withCheckpoint(file,plan,run) {
  const lock=file+'.lock', tmp=file+'.next'
  const idle=()=>!lstatSync(tmp,{throwIfNoEntry:false})
  requireState(idle(),'Unfinished checkpoint write. Inspect both files before retrying.')
  let raw=snapshot(file), previous
  if(raw!==undefined){
    try {previous=JSON.parse(raw)} catch {throw new CheckpointError('Unreadable checkpoint. File preserved.')}
    recovery(previous,plan)
  }
  let held=false
  function claim() {
    if(!held) {
      try {writeFileSync(lock,'',{flag:'wx',mode:0o600})}
      catch {throw new CheckpointError('Installer locked. Check for an active process.')}
      held=true
    }
    requireState(idle() && snapshot(file)===raw,'Checkpoint changed. Stopped before the next operation.')
  }
  function record(status) {
    claim()
    const next=JSON.stringify(status,null,2)
    writeFileSync(tmp,next,{flag:'wx',mode:0o600,flush:true})
    renameSync(tmp,file)
    raw=next
  }
  try {
    // No file or lock during a fresh browser login or the hidden token prompt.
    // Competing fresh installs must win the lock and compare the original file
    // again before either can send its first request.
    if(previous) claim()
    else requireState(!lstatSync(lock,{throwIfNoEntry:false}),'Installer locked.')
    return await run({record,previous})
  } catch(error) {
    // Only an explicit provider refusal of this fresh create is safe to reset.
    if(error instanceof CreationRefused && held && !previous && raw) {
      const last=JSON.parse(raw)
      if(last.pending==='manifest-create' && !last.appId) {
        claim()
        unlinkSync(file)
      }
    }
    throw error
  } finally {
    if(held) unlinkSync(lock)
  }
}
