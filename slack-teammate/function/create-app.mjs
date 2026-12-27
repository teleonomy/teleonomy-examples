// Local operator entry point. No credential arguments, files, or shell commands.
import { createTeleonomy } from '@teleonomy/sdk'
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { CheckpointError, withCheckpoint } from './checkpoint.mjs'
import { pathToFileURL } from 'node:url'
import { onboard, planApp } from './onboard.mjs'

const origin=process.env.TELEONOMY_API_ORIGIN || 'https://api.teleonomy.com'
function openPage(url) {
  if(new URL(url).origin!==origin) throw Error('Unexpected origin')
  execFileSync(process.platform==='darwin'?'open':'xdg-open',[url],{stdio:'ignore',timeout:15000})
}

// Same CLI loopback/PKCE flow. Only this temporary login is signed out.
export async function browserLogin({open=openPage,client=createTeleonomy}={}) {
  const nonce=()=>randomBytes(32).toString('base64url')
  const verifier=nonce(), state=nonce()
  let complete, timeout
  const code=new Promise(resolve=>{complete=resolve})
  const server=createServer((req,res)=>{
    const u=new URL(req.url,'http://127.0.0.1')
    if(req.method!=='GET'||u.pathname!=='/callback'||u.searchParams.get('state')!==state||!u.searchParams.get('code'))
      return res.writeHead(400).end()
    res.writeHead(303,{location:origin+'/login/cli/done','cache-control':'no-store','referrer-policy':'no-referrer'}).end()
    complete(u.searchParams.get('code'))
  })
  try {
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const query=new URLSearchParams({host:'Slack Teammate installer',cli_state:state,
      code_challenge:createHash('sha256').update(verifier).digest('base64url'),port:String(server.address().port)})
    open(origin+'/login/cli?'+query)
    const failure=new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Login timeout')),180000)})
    const login=await client({baseUrl:origin}).auth.exchangeLoginCode({code:await Promise.race([code,failure]),codeVerifier:verifier})
    if(!login.secret) throw Error('Login incomplete')
    return client({baseUrl:origin,token:login.secret})
  } finally {
    clearTimeout(timeout)
    server.close()
    server.closeAllConnections()
  }
}

export async function hiddenInput(input=process.stdin,output=process.stderr) {
  output.write('Slack App Configuration access token (hidden, Enter to submit, Ctrl-C to cancel) ')
  input.setRawMode(true)
  try {
    let value=''
    for (;;) {
      const chunkReady=once(input,'data')
      input.resume()
      const [chunk]=await chunkReady
      for(const c of chunk.toString()){
        if(c==='\r'||c==='\n')return value.trim()
        if(c==='\x03'||c==='\x04'||value.length>2048)throw Error('Cancelled')
        if(c==='\x7f')value=value.slice(0,-1)
        else value+=c
      }
    }
  } finally {input.setRawMode(false);input.pause();output.write('\n')}
}

async function main([mode,project,agent,team,name='Teammate',...extra]) {
  if(extra.length || !['plan','install'].includes(mode))throw Error('Usage')
  const options={project,agent,team,name,origin}
  const plan=planApp(options)
  console.log(JSON.stringify(plan,null,2))
  if(mode==='plan')return
  console.error('Use a dedicated identity. All members of joined channels can start work on its Machine. Review the API origin before continuing.')
  if(!process.stdin.isTTY)throw Error('Interactive use only')
  await withCheckpoint('teammate-'+project+'-'+agent+'.json',plan,async ({record,previous})=>{
    const sdk=await browserLogin()
    try {
      const result=await onboard(sdk,options,{configurationToken:hiddenInput,
        consent:openPage,record,previous})
      console.log('Installed',result.appId,result.function)
    } finally {
      await sdk.auth.signOut().catch(()=>console.error('Could not confirm temporary login sign-out.'))
    }
  })
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(e=>{
    console.error(e instanceof CheckpointError || /^Installation stopped at [a-z-]+\. Inspect the checkpoint before retrying\.$/.test(e.message)
      ?e.message:'Stopped. Check target, existing checkpoint and login before retrying.')
    process.exitCode=1
  })
