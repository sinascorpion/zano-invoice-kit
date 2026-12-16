import http from 'node:http';
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { randomUUID, randomBytes, createHash, createHmac } from 'node:crypto';
import QRCode from 'qrcode';
import { atomic, newPaymentId, evaluateInvoice } from './lib.mjs';

const port = Number(process.env.PORT || 3000);
const walletUrl = new URL(process.env.ZANO_WALLET_RPC || 'http://127.0.0.1:11212/json_rpc');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(walletUrl.hostname) || walletUrl.protocol !== 'http:') throw new Error('Wallet RPC must be an HTTP loopback address.');
const jwtSecret = process.env.ZANO_JWT_SECRET_FILE ? (await readFile(process.env.ZANO_JWT_SECRET_FILE, 'utf8')).trim() : null;
if (process.env.ZANO_JWT_SECRET_FILE && !jwtSecret) throw new Error('JWT secret file is empty.');
const file = new URL('./data/invoices.json', import.meta.url);
await mkdir(new URL('./data/', import.meta.url), { recursive: true });
let invoices; try { invoices = JSON.parse(await readFile(file, 'utf8')); if (!Array.isArray(invoices)) throw Error('Invalid invoice data'); } catch (e) { if (e.code !== 'ENOENT') throw e; invoices = []; }
let saveQueue = Promise.resolve();
function save() { const snapshot = JSON.stringify(invoices, null, 2); saveQueue = saveQueue.then(async () => { const temp = new URL('./data/invoices.tmp', import.meta.url); await writeFile(temp, snapshot, { mode: 0o600 }); await rename(temp, file); }); return saveQueue; }
async function rpc(method, params) {
  const body = JSON.stringify({jsonrpc:'2.0', id:'invoice-kit', method, params});
  const headers = {'content-type':'application/json'};
  if (jwtSecret) {
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64').replace(/=/g,'');
    const header = encode({alg:'HS256',typ:'JWT'});
    const payload = encode({body_hash:createHash('sha256').update(body).digest('hex'),user:'zano_extension',salt:randomBytes(32).toString('hex'),exp:Math.floor(Date.now()/1000)+60});
    const signature = createHmac('sha256',jwtSecret).update(`${header}.${payload}`).digest('base64').replace(/=/g,'');
    headers['Zano-Access-Token'] = `${header}.${payload}.${signature}`;
  }
  const response = await fetch(walletUrl, {method:'POST',headers,body,signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error(response.status === 401 ? 'Wallet authentication failed.' : 'Wallet RPC is unavailable.');
  const data = await response.json(); if (data.error || !data.result) throw new Error('Wallet RPC returned an error. Check that the wallet is open and synchronized.'); return data.result;
}
function send(res, status, data, type='application/json') { res.writeHead(status, {'content-type':type, 'cache-control':'no-store', 'x-content-type-options':'nosniff', 'content-security-policy':"default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://explorer.zano.org; base-uri 'none'; frame-ancestors 'none'"}); res.end(type === 'application/json' ? JSON.stringify(data) : data); }
async function body(req) { let text=''; for await (const chunk of req) { text += chunk; if (text.length > 4096) throw Error('Request too large.'); } return JSON.parse(text); }
const types = { '/':'text/html; charset=utf-8', '/index.html':'text/html; charset=utf-8', '/pay.html':'text/html; charset=utf-8', '/pay.js':'text/javascript; charset=utf-8', '/style.css':'text/css; charset=utf-8', '/app.js':'text/javascript; charset=utf-8', '/logo.svg':'image/svg+xml' };
http.createServer(async (req,res) => {
  try {
    const host = req.headers.host; if (!host || !['localhost', '127.0.0.1', '[::1]'].some(h => host === `${h}:${port}` || (port === 80 && host === h))) return send(res,403,{error:'Invalid host.'});
    if (req.method !== 'GET' && req.headers.origin !== `http://${host}`) return send(res,403,{error:'Invalid origin.'});
    const path = new URL(req.url, `http://${host}`).pathname;
    if (req.method === 'GET' && path === '/api/invoices') return send(res,200,{invoices});
    if (req.method === 'POST' && path === '/api/invoices') {
      const input = await body(req); const description = String(input.description || '').trim(); if (!description || description.length > 120) throw Error('Description must be 1–120 characters.');
      const amount = atomic(input.amount); const paymentId = newPaymentId(new Set(invoices.map(i=>i.paymentId)));
      const result = await rpc('make_integrated_address',{payment_id:paymentId}); if (!result.integrated_address || result.payment_id !== paymentId) throw Error('Wallet did not return the expected integrated address.');
      const invoice = {id:randomUUID(), description, amount:input.amount, atomicAmount:amount.toString(), paymentId, address:result.integrated_address, createdAt:new Date().toISOString(), status:'awaiting'};
      invoices.unshift(invoice); await save(); return send(res,201,{invoice});
    }
    const match = path.match(/^\/api\/invoices\/([a-f0-9-]+)\/(check|qr)$/);
    if (match) {
      const invoice = invoices.find(i=>i.id===match[1]); if (!invoice) return send(res,404,{error:'Invoice not found.'});
      if (req.method === 'GET' && match[2] === 'qr') { const params = new URLSearchParams({address:invoice.address,amount:invoice.amount,asset_id:'d6329b5b1f7c0805b5c345f4957554002a2f557845f64d7645dae0e051a6498a'}); return send(res,200,await QRCode.toString(`zano://transfer/?${params}`,{type:'svg',margin:2}),'image/svg+xml'); }
      if (req.method === 'POST' && match[2] === 'check') {
        const history = await rpc('get_recent_txs_and_info3',{count:1000,exclude_mining_txs:false,exclude_unconfirmed:false,offset:0,order:'FROM_END_TO_BEGIN',update_provision_info:true});
        if (history.transfers?.length >= 1000) throw Error('Wallet history exceeds the supported scan window. Manual review required.');
        Object.assign(invoice,evaluateInvoice(invoice,history)); invoice.checkedAt=new Date().toISOString(); await save(); return send(res,200,{invoice});
      }
    }
    if (req.method === 'GET' && types[path]) return send(res,200,await readFile(new URL(`./public/${path==='/'?'index.html':path.slice(1)}`,import.meta.url)),types[path]);
    return send(res,404,{error:'Not found.'});
  } catch(e) { console.error(e.message); return send(res,400,{error:e.message || 'Request failed.'}); }
}).listen(port,'127.0.0.1',()=>console.log(`Zano Invoice Kit running at http://127.0.0.1:${port}`));
