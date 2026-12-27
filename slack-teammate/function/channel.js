async function accept(request, state, ctx) {
  const {response, inputs} = adapter.receive(request)
  const item = inputs?.[0]
  if (!item) return {response, state}
  const known = state.sessions[item.conversation] || state.queue.some(q => q.conversation === item.conversation)
  if ((item.ifKnown && !known) || state.seen[item.key]) return {response, state}
  const now = Date.now()
  for (const [k, expiry] of Object.entries(state.seen)) {
    if (expiry < now && !state.queue.some(q => q.key === k)) delete state.seen[k]
  }
  state.seen[item.key] = now + 86400000
  const job = {...item, requestId:crypto.randomUUID(), first:!known, step:'send'}
  state.queue.push(job)
  if (new TextEncoder().encode(JSON.stringify(state)).length > 56000 || state.queue.length > 48)
    throw Error('Function state capacity reached')
  await ctx.alarms.set(job.requestId, now)
  return {response, state}
}

async function resume(event, state, ctx) {
  const i = state.queue.findIndex(q => q.requestId === event.key)
  if (i < 0) return {state}
  const job = state.queue[i]
  const rearm = async (delay = 1000) => {
    await ctx.alarms.set(job.requestId, Date.now() + delay)
    return {state}
  }
  if (state.queue.slice(0,i).some(q=>q.conversation === job.conversation)) return {state}
  if (job.step === 'send') {
    const session = state.sessions[job.conversation]
    if (job.first) {
      await adapter.prepare(job,ctx)
      job.first = false
      // Commit the exact prompt before the first network attempt.
      return rearm()
    }
    const sent = await control(ctx, root+'/sessions:sendMessage', {
      text:job.text, requestId:job.requestId, ...(session ? {session} : {harness:cfg.harness})
    })
    const name = sent.session?.name
    if (!name?.startsWith(root+'/sessions/') || !/^ses_[a-z0-9]+$/.test(name.split('/').at(-1)) ||
        name.split('/').length !== 6 || (session && session !== name) || !/^turn_[a-z0-9]+$/.test(sent.inputId))
      throw Error('Unexpected Session receipt')
    state.sessions[job.conversation] = name
    job.turn = name+'/turns/'+sent.inputId
    delete job.text
    job.step = 'wait'
    await adapter.accepted(job,ctx)
    return rearm()
  }
  if (job.step === 'wait') {
    const turn = await control(ctx, job.turn)
    if (turn.name !== job.turn) throw Error('Unexpected Turn')
    if (!['done','cancelled','failed'].includes(turn.status)) return rearm(3000)
    job.step = 'post'
    job.status = turn.status
    return rearm()
  }
  // An earlier attempt may already have posted. Never replay an uncertain send.
  if (event.attempt !== 1) throw Error('Reconcile reply before retrying')
  const turn = await control(ctx, job.turn)
  if (turn.name !== job.turn || turn.status !== job.status) throw Error('Turn changed')
  await adapter.answer({...job,finalAnswer:confirmed(turn)},ctx)
  state.queue.splice(i,1)
  const next = state.queue.find(q=>q.conversation===job.conversation)
  if (next) await ctx.alarms.set(next.requestId,Date.now())
  return {state}
}

export default {
  async run(event,ctx) {
    const state = event.state ?? {sessions:{},queue:[],seen:{}}
    if (event.cause === 'WEBHOOK') return accept(event.request,state,ctx)
    if (event.cause === 'ALARM') return resume(event,state,ctx)
    throw Error('Unexpected trigger')
  }
}
