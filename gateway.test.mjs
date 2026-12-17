import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',()=>r(s.address().port)));
const close=s=>new Promise(r=>s.close(r));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
test('merchant API, checkout, confirmations, signed webhook and return',async()=>{
 let pid,amount=0,height=0,events=[], failWebhook=true, walletDown=false;
 const wallet=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;const x=JSON.parse(b);let result;
  if(walletDown){res.writeHead(503);return res.end();}
  if(x.method==='make_integrated_address'){pid=x.params.payment_id;result={payment_id:pid,integrated_address:'iZ-mock-address'};}
  else result={pi:{curent_height:120},transfers:amount?[{height,unlock_time:0,tx_hash:'a'.repeat(64),subtransfers_by_pid:[{payment_id:pid,subtransfers:[{is_income:true,asset_id:'d6329b5b1f7c0805b5c345f4957554002a2f557845f64d7645dae0e051a6498a',amount}]}]}]:[]};
  res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({result}));
 });
 const hook=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;events.push({body:b,headers:req.headers});res.writeHead(failWebhook?503:200);res.end();});
 const wp=await listen(wallet),hp=await listen(hook);const portServer=http.createServer();const gp=await listen(portServer);await close(portServer);
 const temp=await mkdtemp(join(tmpdir(),'zano-gateway-'));const key='k'.repeat(40),secret='s'.repeat(40),base=`http://127.0.0.1:${gp}`;
 const child=spawn(process.execPath,['gateway.mjs'],{cwd:process.cwd(),env:{...process.env,GATEWAY_PORT:String(gp),GATEWAY_PUBLIC_URL:base,GATEWAY_API_KEY:key,GATEWAY_WEBHOOK_SECRET:secret,GATEWAY_WEBHOOK_URL:`http://127.0.0.1:${hp}/hook`,GATEWAY_RETURN_URL:`http://127.0.0.1:${hp}/return`,ZANO_WALLET_RPC:`http://127.0.0.1:${wp}/json_rpc`,GATEWAY_DB:join(temp,'test.sqlite'),GATEWAY_POLL_MS:'1000'},stdio:['ignore','pipe','pipe']});
 let logs='';child.stderr.on('data',x=>logs+=x);const auth={'authorization':`Bearer ${key}`,'content-type':'application/json','idempotency-key':'test-order-123456789'};
 const api=(method,path,opts={})=>fetch(base+path,{method,headers:opts.headers,body:opts.body,redirect:'manual'});
 try{
  for(let i=0;i<80;i++){try{await fetch(base+'/checkout.css');break;}catch{if(i===79)throw Error('Gateway did not start: '+logs);await delay(100);}}
  assert.equal((await api('POST','/v1/checkouts',{headers:{...auth,authorization:'Bearer wrong'},body:'{}'})).status,401);
  const payload=JSON.stringify({orderId:'ORDER-1',amount:'0.001'});
  const created=await Promise.all([api('POST','/v1/checkouts',{headers:auth,body:payload}),api('POST','/v1/checkouts',{headers:auth,body:payload})]);assert.deepEqual(created.map(r=>r.status).sort(),[200,201]);
  const a=await created[0].json(),b=await created[1].json();assert.equal(a.id,b.id);assert.equal(a.status,'awaiting');
  assert.equal((await api('POST','/v1/checkouts',{headers:auth,body:JSON.stringify({orderId:'OTHER',amount:'0.001'})})).status,409);
  assert.equal((await api('GET',`/checkout/${a.id}`)).status,200);assert.equal((await api('GET',`/checkout/${a.id}/qr`)).status,200);assert.equal((await api('GET',`/checkout/${a.id}/return`)).status,409);
  amount=500000000;height=105;
  const get=async()=>await (await api('GET',`/v1/checkouts/${a.id}`,{headers:auth})).json();
  async function waitFor(fn){for(let i=0;i<100;i++){if(await fn())return;await delay(100);}throw Error('Timed out: '+logs);}
  await waitFor(async()=>(await get()).status==='partial');
  amount=1000000000;height=118;await waitFor(async()=>(await get()).status==='confirming');
  height=100;await waitFor(async()=>(await get()).status==='confirmed');
  const ret=await api('GET',`/checkout/${a.id}/return`);assert.equal(ret.status,303);assert.equal(new URL(ret.headers.get('location')).searchParams.get('checkout_id'),a.id);
  failWebhook=false;await waitFor(()=>events.some((e,i)=>events.findIndex(x=>x.headers['x-zano-event-id']===e.headers['x-zano-event-id'])<i));
  const e=events[0],expected=createHmac('sha256',secret).update(`${e.headers['x-zano-timestamp']}.${e.body}`).digest('hex');assert.equal(e.headers['x-zano-signature'],expected);assert.equal(JSON.parse(e.body).type,'payment.status_changed');
  walletDown=true; await delay(1200);const db=new DatabaseSync(join(temp,'test.sqlite'));db.prepare('UPDATE invoices SET checked_at=0 WHERE id=?').run(a.id);db.close();assert.equal((await get()).status,'verification_unavailable');assert.equal((await api('GET',`/checkout/${a.id}/return`)).status,409);walletDown=false;await waitFor(async()=>(await get()).status==='confirmed');
  height=118;await waitFor(async()=>(await get()).status==='confirming');
 } finally {child.kill();await new Promise(r=>child.once('exit',r));await close(wallet);await close(hook);await rm(temp,{recursive:true,force:true});}
});
