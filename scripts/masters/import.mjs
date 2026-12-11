import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { normalizeCapture, normalizeReviewedSubgroups, validatePacketResult, summarize, batchSql, hash } from './import-core.mjs';
const help = `Masters results CLI (verified VS, WVM and WENM representation)
  parse --input capture.json --output packet.json
  parse-reviewed --input umbrella-capture.json --review matches.json --output packet.json
  summary --input packet.json
  preview --input packet.json --output preview.json [--config private.json]
  apply --input packet.json --output receipt.json [--config private.json]
  sql --input packet.json --output manifest.json --sql-dir DIR --owner-id UUID
Connection: config API_URL, PUBLISHABLE_KEY, OWNER_ACCESS_TOKEN; or
SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, VELOCITY_OWNER_ACCESS_TOKEN.
Capture: node scripts/masters/capture.mjs --output private-capture.json
No USMS credentials or cookies are captured. See docs/masters-data.md.
`;
const { values, positionals }=parseArgs({allowPositionals:true,options:{input:{type:'string'},review:{type:'string'},output:{type:'string'},config:{type:'string'},'sql-dir':{type:'string'},'owner-id':{type:'string'},help:{type:'boolean'}}});
const command=positionals[0];
if (values.help || !command) { console.log(help);process.exit(0); }
if (positionals.length!==1 || !['parse','parse-reviewed','summary','preview','apply','sql'].includes(command) || !values.input) throw new Error(help);
if (command!=='summary' && !values.output) throw new Error('Choose a private output path.');
if ([values.input,values.config,values.review].filter(Boolean).some(p=>resolve(p)===resolve(values.output??''))) throw new Error('Output must not overwrite input or credentials.');
const privateWrite=async(path,value,replace=false)=>{
  await mkdir(dirname(resolve(path)),{recursive:true,mode:0o700});
  const temporary=replace?`${path}.${randomUUID()}.tmp`:path;
  await writeFile(temporary,typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
  if(replace)await rename(temporary,path);
};
const raw=await readFile(values.input,'utf8'),input=JSON.parse(raw);
if(command==='parse' || command==='parse-reviewed') {
  let packet;
  if(command==='parse-reviewed') {
    if(!values.review)throw new Error('Choose --review for exact per-result subgroup evidence.');
    const review=JSON.parse(await readFile(values.review,'utf8')),documents=new Map();
    for(const match of review.matched??[]) {
      const file=match.regionalEvidence?.sourcePdf;
      if(typeof file!=='string' || !file || file.startsWith('/') || file.split(/[\\/]/).includes('..'))throw new Error('Use a relative PDF path within the private review directory.');
      if(!documents.has(file))documents.set(file,await readFile(resolve(dirname(values.review),file)));
    }
    packet=normalizeReviewedSubgroups(input,review,documents);
  } else packet=normalizeCapture(input);
  await privateWrite(values.output,packet);console.log(JSON.stringify({...packet.summary,warnings:packet.warnings,...(packet.coverage?{coverage:packet.coverage}:{})}));
} else {
  if(input.schemaVersion!==1 || !Array.isArray(input.results))throw new Error('Expected a normalized Masters packet.');
  // Packet integrity is rechecked against per-result evidence, even for SQL export.
  for(const row of input.results) validatePacketResult(row);
  if(command==='summary'){console.log(JSON.stringify(summarize(input.results)));process.exit(0);}
  const batches=[];let batch=[];
  for(const row of input.results){
    if(batch.length && (batch.length>=50 || Buffer.byteLength(JSON.stringify({results:[...batch,row]}))>1_300_000)){batches.push(batch);batch=[];}
    batch.push(row);
    if(Buffer.byteLength(JSON.stringify({results:batch}))>1_300_000)throw new Error('One result exceeds the request limit.');
  }
  if(batch.length)batches.push(batch);
  const receipt={schemaVersion:1,inputSha256:hash(raw),command,startedAt:new Date().toISOString(),completed:false,batches:[],summary:summarize(input.results)};
  if(command==='sql') {
    if(!values['sql-dir'])throw new Error('Choose --sql-dir.');
    const sql=batches.map(rows=>batchSql(rows,values['owner-id']));
    await privateWrite(values.output,receipt);
    for(let i=0;i<sql.length;i++) {
      const path=resolve(values['sql-dir'],`${String(i+1).padStart(4,'0')}.sql`);
      await privateWrite(path,sql[i]);receipt.batches.push({path,sha256:hash(sql[i]),rows:batches[i].length});
      await privateWrite(values.output,receipt,true);
    }
  } else {
    const config=values.config?JSON.parse(await readFile(values.config,'utf8')):{};
    const url=config.API_URL||process.env.SUPABASE_URL,key=config.PUBLISHABLE_KEY||process.env.SUPABASE_PUBLISHABLE_KEY,token=config.OWNER_ACCESS_TOKEN||process.env.VELOCITY_OWNER_ACCESS_TOKEN;
    if(!url||!key||!token)throw new Error('Verified owner credentials are required; see --help.');
    const endpoint=new URL(`/rest/v1/rpc/${command==='preview'?'preview':'import'}_masters_results`,url);
    if(endpoint.protocol!=='https:' && !(endpoint.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname)))throw new Error('Use HTTPS or a local database URL.');
    await privateWrite(values.output,receipt);
    for(const rows of batches){
      const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),headers:{'Content-Type':'application/json',apikey:key,Authorization:`Bearer ${token}`},body:JSON.stringify({input:{results:rows}})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(`Masters RPC failed (${response.status}): ${result.message??'No details'}`);
      receipt.batches.push(result);await privateWrite(values.output,receipt,true);
      if(result.errors) {console.log(JSON.stringify({completed:false,batch:receipt.batches.length,errors:result.errors,receipt:values.output}));process.exit(2);}
    }
  }
  receipt.completed=true;receipt.finishedAt=new Date().toISOString();await privateWrite(values.output,receipt,true);
  console.log(JSON.stringify({completed:true,...receipt.summary,batches:receipt.batches.length,receipt:values.output}));
}
