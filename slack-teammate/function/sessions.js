// One Function per installation. Only a verified webhook can enqueue work.
const root = 'projects/' + cfg.project + '/identities/' + cfg.agent
async function control(ctx, path, payload) {
  const response = await fetch(ctx.credential(cfg.control) + '/v1/' + path, {
    method: payload ? 'POST' : 'GET', redirect: 'manual',
    headers: {'content-type':'application/json'}, signal: AbortSignal.timeout(4000),
    body: payload ? JSON.stringify(payload) : undefined
  })
  if (!response.ok) throw Error('Session operation failed: HTTP ' + response.status)
  return response.json()
}

function confirmed(turn) {
  if (turn.status !== 'done' || turn.truncated || typeof turn.output !== 'string') return ''
  let answer = '', candidate = ''
  try {
    for (const line of turn.output.split('\n')) {
      if (!line.trim()) continue
      const e = JSON.parse(line)
      answer = ''
      if (e.type === 'turn.completed') {
        answer = candidate
        candidate = ''
      } else if (e.type === 'item.completed' && e.item?.type === 'agent_message' && e.item.phase === 'final_answer') {
        candidate = e.item.text
      } else if (!(e.type === 'item.completed' && e.item?.type === 'todo_list')) candidate = ''
    }
  } catch { return '' }
  return typeof answer === 'string' && answer.trim() ? answer : ''
}
