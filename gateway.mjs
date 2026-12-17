import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { randomBytes, randomUUID, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import QRCode from 'qrcode';
import { atomic, evaluateInvoice } from './lib.mjs';

// Single-merchant, single-process experimental gateway. Bind only to loopback;
// use an independently configured TLS reverse proxy to expose checkout routes.
const port = Number(process.env.GATEWAY_PORT || 3100);
const publicUrl = new URL(process.env.GATEWAY_PUBLIC_URL || `http://127.0.0.1:${port}`);
const rpcUrl = new URL(process.env.ZANO_WALLET_RPC || 'http://127.0.0.1:11212/json_rpc');
const loopback = u => u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
if (rpcUrl.protocol !== 'http:' || !loopback(rpcUrl)) throw Error('Wallet RPC must be HTTP on loopback.');
// An independently operated reference daemon provides a second height and
// block-time observation. Never send wallet credentials to this endpoint.
const referenceUrl = process.env.GATEWAY_REFERENCE_RPC ? new URL(process.env.GATEWAY_REFERENCE_RPC) : null;
if (referenceUrl && ((referenceUrl.protocol !== 'https:' && !(referenceUrl.protocol === 'http:' && loopback(referenceUrl))) || referenceUrl.username || referenceUrl.password || referenceUrl.hash)) throw Error('Reference RPC must be HTTPS or HTTP on loopback, without URL credentials or a fragment.');
if (publicUrl.protocol !== 'https:' && !(publicUrl.protocol === 'http:' && loopback(publicUrl))) throw Error('Public URL must use HTTPS.');
if (publicUrl.username || publicUrl.password || publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash) throw Error('Public URL must be an origin.');
const required = name => { const v=process.env[name]; if (!v || v.length < 32) throw Error(`${name} must be at least 32 characters.`); return v; };
const apiKey=required('GATEWAY_API_KEY'), webhookSecret=required('GATEWAY_WEBHOOK_SECRET');
const webhookUrl=new URL(process.env.GATEWAY_WEBHOOK_URL || '');
const returnUrl=new URL(process.env.GATEWAY_RETURN_URL || '');
for (const u of [webhookUrl,returnUrl]) if ((u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback(u))) || u.username || u.password || u.hash) throw Error('Webhook and return URLs must use HTTPS (or local HTTP for testing).');
const jwtSecret=process.env.ZANO_JWT_SECRET_FILE ? (await readFile(process.env.ZANO_JWT_SECRET_FILE,'utf8')).trim() : null;
if (process.env.ZANO_JWT_SECRET_FILE && !jwtSecret) throw Error('Wallet authentication file is empty.');
const dbPath=process.env.GATEWAY_DB || './data/gateway.sqlite';
if (dbPath === ':memory:') throw Error('A durable database is required.');
// With an explicit database path, its parent must already exist and be writable.
// This also permits a read-only application directory under a service manager.
if (!process.env.GATEWAY_DB) await mkdir(new URL('./data/',import.meta.url),{recursive:true});
const db=new DatabaseSync(dbPath);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
CREATE TABLE IF NOT EXISTS invoices(id TEXT PRIMARY KEY, idem TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL, order_id TEXT NOT NULL, amount TEXT NOT NULL, atomic_amount TEXT NOT NULL, payment_id TEXT NOT NULL UNIQUE, address TEXT NOT NULL, status TEXT NOT NULL, observed TEXT NOT NULL DEFAULT '0', confirmed TEXT NOT NULL DEFAULT '0', payments TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, checked_at INTEGER);
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, body TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0);`);
const q={ byId:db.prepare('SELECT * FROM invoices WHERE id=?'), byIdem:db.prepare('SELECT * FROM invoices WHERE idem=?'), all:db.prepare('SELECT * FROM invoices'), insert:db.prepare('INSERT INTO invoices(id,idem,request_hash,order_id,amount,atomic_amount,payment_id,address,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)'), update:db.prepare('UPDATE invoices SET status=?,observed=?,confirmed=?,payments=?,checked_at=? WHERE id=?'), insertEvent:db.prepare('INSERT INTO events(id,invoice_id,body) VALUES(?,?,?)'), pending:db.prepare('SELECT * FROM events WHERE delivered=0 AND next_attempt<=? ORDER BY rowid LIMIT 20'), success:db.prepare('UPDATE events SET delivered=1 WHERE id=?'), retry:db.prepare('UPDATE events SET attempts=attempts+1,next_attempt=? WHERE id=?') };
const safeEqual=(a,b)=>{ const x=Buffer.from(a),y=Buffer.from(b); return x.length===y.length && timingSafeEqual(x,y); };
const hash=s=>createHash('sha256').update(s).digest('hex');
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64').replace(/=/g,'');
async function rpc(method,params){
 const body=JSON.stringify({jsonrpc:'2.0',id:'gateway',method,params}), headers={'content-type':'application/json'};
 if (jwtSecret) {const h=b64({alg:'HS256',typ:'JWT'}),p=b64({body_hash:hash(body),user:'zano_extension',salt:randomBytes(32).toString('hex'),exp:Math.floor(Date.now()/1000)+60}); headers['Zano-Access-Token']=`${h}.${p}.${createHmac('sha256',jwtSecret).update(`${h}.${p}`).digest('base64').replace(/=/g,'')}`;}
 const r=await fetch(rpcUrl,{method:'POST',headers,body,signal:AbortSignal.timeout(10000),redirect:'error'}); if(!r.ok) throw Error('Wallet RPC unavailable'); const data=await r.json(); if(data.error || !data.result) throw Error('Wallet RPC error'); return data.result;
}
let referenceHealthy = false;
const present = row => ({id:row.id, orderId:row.order_id, amount:row.amount, currency:'ZANO', address:row.address, status:row.status==='confirmed' && (!referenceHealthy || !row.checked_at || Date.now()-row.checked_at>90000) ? 'verification_unavailable' : row.status, observedAtomic:row.observed, confirmedAtomic:row.confirmed, payments:JSON.parse(row.payments), createdAt:row.created_at, checkedAt:row.checked_at ? new Date(row.checked_at).toISOString() : null, checkoutUrl:`${publicUrl.origin}/checkout/${row.id}`});
function send(res,code,value,type='application/json; charset=utf-8') {res.writeHead(code,{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"});res.end(type.startsWith('application/json') ? JSON.stringify(value) : value);}
async function body(req){let s='';for await(const c of req){s+=c;if(s.length>4096)throw Error('Request too large');}return JSON.parse(s);}
const validId=s=>/^[a-f0-9]{64}$/.test(s);
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function enqueue(row){ const id=randomUUID(), payload=JSON.stringify({id,type:'payment.status_changed',occurredAt:new Date().toISOString(),invoice:present(row)}); q.insertEvent.run(id,row.id,payload); }
let checking=false,delivering=false,creating=Promise.resolve();
const pollMs=Number(process.env.GATEWAY_POLL_MS || 20000);
// Keep at least two opportunities to check before confirmed status becomes stale.
if (!Number.isInteger(pollMs) || pollMs<1000 || pollMs>30000) throw Error('GATEWAY_POLL_MS must be between 1000 and 30000.');
async function checkReference(walletHeight) {
 if (!referenceUrl) throw Error('GATEWAY_REFERENCE_RPC is required for payment verification');
 const response=await fetch(referenceUrl,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:'reference-check',method:'getinfo',params:{flags:1048575}}),redirect:'error',signal:AbortSignal.timeout(10000)});
 if (!response.ok) throw Error('Reference daemon is unavailable');
 const payload=await response.json(), info=payload.result;
 if (payload.error || !info || info.status!=='OK' || !Number.isSafeInteger(info.height) || !Number.isSafeInteger(info.last_block_timestamp) || !Number.isSafeInteger(walletHeight)) throw Error('Invalid reference daemon response');
 const now=Math.floor(Date.now()/1000), age=now-info.last_block_timestamp;
 if (age < -120 || age > 900) throw Error('Reference daemon block time is stale or in the future');
 if (Math.abs(info.height-walletHeight)>3) throw Error('Wallet height differs from reference daemon');
 if (Number.isSafeInteger(info.max_net_seen_height) && info.max_net_seen_height-info.height>3) throw Error('Reference daemon is not synchronized');
}
// Fetch confirmed wallet history in pages. Unconfirmed transfers are omitted:
// the wallet RPC excludes them at nonzero offsets and mixing them into the
// first page could otherwise shift offsets and skip confirmed transactions.
async function readConfirmedHistory() {
 const count=1000, maxPages=100, transfers=[], seen=new Set();
 let initialHeight, initialTotal, firstFingerprint;
 const request=offset=>rpc('get_recent_txs_and_info3',{count,exclude_mining_txs:false,exclude_unconfirmed:true,offset,order:'FROM_END_TO_BEGIN',update_provision_info:true});
 const fingerprint=page=>JSON.stringify(page.transfers);
 for(let pageNumber=0;pageNumber<maxPages;pageNumber++) {
  const page=await request(transfers.length);
  if(!Array.isArray(page.transfers) || page.transfers.length>count || !Number.isSafeInteger(page.pi?.curent_height) || !Number.isSafeInteger(page.total_transfers) || page.total_transfers<0) throw Error('Invalid wallet history page');
  if(pageNumber===0) {initialHeight=page.pi.curent_height;initialTotal=page.total_transfers;firstFingerprint=fingerprint(page);}
  else if(page.pi.curent_height!==initialHeight || page.total_transfers!==initialTotal) throw Error('Wallet history changed during pagination; retrying');
  for(const tx of page.transfers) {
   if(!tx || typeof tx.tx_hash!=='string' || !/^[a-fA-F0-9]{64}$/.test(tx.tx_hash) || !Number.isSafeInteger(tx.height) || tx.height<=0 || !Array.isArray(tx.subtransfers_by_pid) || seen.has(tx.tx_hash.toLowerCase())) throw Error('Incomplete or duplicate wallet history page');
   seen.add(tx.tx_hash.toLowerCase());transfers.push(tx);
  }
  if(page.transfers.length<count) {
   if(pageNumber>0) {
    const first=await request(0);
    if(!Array.isArray(first.transfers) || first.pi?.curent_height!==initialHeight || first.total_transfers!==initialTotal || fingerprint(first)!==firstFingerprint) throw Error('Wallet history changed during pagination; retrying');
   }
   return {pi:{curent_height:initialHeight},transfers};
  }
 }
 throw Error('Wallet history exceeds the 100-page scan limit');
}
async function check(){ if(checking)return; checking=true; try {
 const rows=q.all.all(); if(!rows.length)return;
 const history=await readConfirmedHistory();
 await checkReference(history.pi?.curent_height);
 referenceHealthy=true;
 // Build a per-payment-ID index once rather than scan the entire history for
 // every checkout. Validate all groups so malformed data fails closed.
 const byPaymentId=new Map();
 for(const tx of history.transfers) {const ids=new Set();for(const group of tx.subtransfers_by_pid){if(!group || typeof group.payment_id!=='string' || !Array.isArray(group.subtransfers)) throw Error('Invalid wallet payment group');if(group.payment_id)ids.add(group.payment_id);}for(const id of ids){if(!byPaymentId.has(id))byPaymentId.set(id,[]);byPaymentId.get(id).push(tx);}}
 for(const row of rows){ const result=evaluateInvoice({paymentId:row.payment_id,atomicAmount:row.atomic_amount},{pi:history.pi,transfers:byPaymentId.get(row.payment_id)||[]}); const payments=JSON.stringify(result.payments);
  db.exec('BEGIN IMMEDIATE'); try { q.update.run(result.status,result.observed,result.confirmed,payments,Date.now(),row.id); if(result.status!==row.status) enqueue(q.byId.get(row.id)); db.exec('COMMIT'); } catch(e){ db.exec('ROLLBACK');throw e; }
 }
 } catch(e) {referenceHealthy=false;throw e;} finally {checking=false;} }
async function deliver(){if(delivering)return;delivering=true;try{for(const e of q.pending.all(Date.now())){try{const ts=String(Math.floor(Date.now()/1000)),signature=createHmac('sha256',webhookSecret).update(`${ts}.${e.body}`).digest('hex');const r=await fetch(webhookUrl,{method:'POST',headers:{'content-type':'application/json','x-zano-timestamp':ts,'x-zano-signature':signature,'x-zano-event-id':e.id},body:e.body,redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('Webhook rejected');q.success.run(e.id);}catch{q.retry.run(Date.now()+Math.min(3600000,5000*2**Math.min(e.attempts,10)),e.id);}}}finally{delivering=false;}}
const css='body{font:16px system-ui;max-width:640px;margin:6vh auto;padding:24px;color:#14224c}code{overflow-wrap:anywhere;display:block;padding:12px;background:#eef2ff}img{width:240px}a{color:#2549d8}';
const js=`const id=location.pathname.split('/').pop();async function refresh(){try{const r=await fetch('/checkout/'+id+'/status',{cache:'no-store'});if(!r.ok)throw Error();const v=await r.json();document.getElementById('status').textContent=v.status;document.getElementById('return').hidden=v.status!=='confirmed';}catch{document.getElementById('status').textContent='Status unavailable';document.getElementById('return').hidden=true;}}refresh();setInterval(refresh,10000);`;
const server=http.createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://127.0.0.1'); const path=u.pathname;
 if(req.method==='GET' && path==='/checkout.css')return send(res,200,css,'text/css; charset=utf-8');
 if(req.method==='GET' && path==='/checkout.js')return send(res,200,js,'text/javascript; charset=utf-8');
 const m=path.match(/^\/checkout\/([a-f0-9]{64})(?:\/(status|qr|return))?$/);
 if(req.method==='GET' && m && validId(m[1])){const row=q.byId.get(m[1]);if(!row)return send(res,404,{error:'Not found'});
  if(m[2]==='status')return send(res,200,{status:present(row).status});
  if(m[2]==='qr'){const p=new URLSearchParams({address:row.address,amount:row.amount,asset_id:'d6329b5b1f7c0805b5c345f4957554002a2f557845f64d7645dae0e051a6498a'});return send(res,200,await QRCode.toString(`zano://transfer/?${p}`,{type:'svg',margin:2}),'image/svg+xml');}
  if(m[2]==='return'){if(present(row).status!=='confirmed')return send(res,409,{error:'Payment not confirmed'});const dest=new URL(returnUrl);dest.searchParams.set('checkout_id',row.id);res.writeHead(303,{'location':dest.href,'cache-control':'no-store','referrer-policy':'no-referrer'});return res.end();}
  const uri='zano://transfer/?'+new URLSearchParams({address:row.address,amount:row.amount,asset_id:'d6329b5b1f7c0805b5c345f4957554002a2f557845f64d7645dae0e051a6498a'});
  const status=present(row).status; return send(res,200,`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Zano checkout</title><link rel="stylesheet" href="/checkout.css"></head><body><h1>Zano checkout</h1><p>Order: ${escape(row.order_id)}</p><p>Amount: ${escape(row.amount)} ZANO</p><img src="/checkout/${row.id}/qr" alt="Payment QR"><code>${escape(row.address)}</code><p><a href="${escape(uri)}">Open wallet</a></p><p>Status: <strong id="status">${escape(status)}</strong></p><p><a id="return" href="/checkout/${row.id}/return" ${status==='confirmed'?'':'hidden'}>Return to store</a></p><script src="/checkout.js" defer></script></body></html>`,'text/html; charset=utf-8');
 }
 if(path.startsWith('/v1/')){const authorization=req.headers.authorization || '';if(!authorization.startsWith('Bearer ') || !safeEqual(authorization.slice(7),apiKey))return send(res,401,{error:'Unauthorized'});
  if(req.method==='POST' && path==='/v1/checkouts'){
   const key=req.headers['idempotency-key'];if(typeof key!=='string'||!/^[A-Za-z0-9_-]{16,128}$/.test(key))return send(res,400,{error:'Valid Idempotency-Key required'});
   const input=await body(req);if(typeof input.orderId!=='string'||!input.orderId.trim()||input.orderId.length>120||typeof input.amount!=='string')return send(res,400,{error:'Invalid order'});
   const amountValue=atomic(input.amount);if(amountValue>BigInt(Number.MAX_SAFE_INTEGER))return send(res,400,{error:'Amount exceeds supported precision'});const amount=amountValue.toString(),requestHash=hash(JSON.stringify({orderId:input.orderId,atomicAmount:amount}));const old=q.byIdem.get(key);if(old)return old.request_hash===requestHash?send(res,200,present(old)):send(res,409,{error:'Idempotency key already used'});
   let release; const before=creating; creating=new Promise(resolve=>{release=resolve;}); await before;
   try { const existing=q.byIdem.get(key); if(existing)return existing.request_hash===requestHash?send(res,200,present(existing)):send(res,409,{error:'Idempotency key already used'});
   const pid=randomBytes(8).toString('hex'),result=await rpc('make_integrated_address',{payment_id:pid});
   if(typeof result.integrated_address!=='string'||result.payment_id!==pid)throw Error('Wallet returned invalid integrated address');
   const decoded=await rpc('split_integrated_address',{integrated_address:result.integrated_address});
   const wallet=await rpc('getaddress',{});
   if(decoded.payment_id!==pid || typeof wallet.address!=='string' || !wallet.address || decoded.standard_address!==wallet.address)throw Error('Integrated address does not match the receiving wallet');
   const id=randomBytes(32).toString('hex');q.insert.run(id,key,requestHash,input.orderId,input.amount,amount,pid,result.integrated_address,'awaiting',new Date().toISOString());return send(res,201,present(q.byId.get(id))); } finally {release();}
  }
  const api=path.match(/^\/v1\/checkouts\/([a-f0-9]{64})$/);if(req.method==='GET'&&api){const row=q.byId.get(api[1]);return row?send(res,200,present(row)):send(res,404,{error:'Not found'});}
 }
 return send(res,404,{error:'Not found'});
 }catch(e){console.error('Request failed:',e.message);return send(res,400,{error:'Request could not be completed'});}});
server.listen(port,'127.0.0.1',()=>console.log(`Experimental gateway listening on loopback:${port}`));
// Continue delivering already queued notifications when the wallet is offline.
// Consumers must re-check current status: a queued event may be stale or reordered.
const tick=()=>{check().catch(e=>console.error('Payment check failed:',e.message)).finally(()=>deliver().catch(e=>console.error('Webhook delivery failed:',e.message)));};
tick();const timer=setInterval(tick,pollMs);
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{clearInterval(timer);server.close(()=>{db.close();process.exit(0);});});
