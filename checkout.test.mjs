import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const code = await readFile(new URL('./public/pay.js', import.meta.url), 'utf8');
const address = 'iZ' + 'A'.repeat(100);
async function run(response) {
  const elements = new Map();
  const document = {querySelector(id) { if (!elements.has(id)) elements.set(id,{disabled:false,hidden:false,textContent:'',value:'',addEventListener(type,fn){this[type]=fn;}});return elements.get(id); }};
  const window = {zano:{request:async(method)=>method==='REQUEST_ACCESS'?{success:true}:response},addEventListener(){}};
  vm.runInNewContext(code,{document,window,location:{hash:`#address=${address}&amount=0.001`},URLSearchParams,navigator:{clipboard:{}},sessionStorage:{getItem(){return null},setItem(){}},setTimeout(){},clearTimeout(){},fetch:async()=>({ok:true,json:async()=>({tx_id:'a'.repeat(64),keeper_block:100,last_block:110,in_pool:false})}),AbortSignal});
  const pay=elements.get('#pay-companion'); assert.equal(pay.disabled,false); await pay.click(); await new Promise(resolve=>setImmediate(resolve));
  return {pay,status:elements.get('#wallet-status').textContent,message:elements.get('#payment-message').textContent,tracking:elements.get('#tracking-status').textContent,href:elements.get('#transaction-link').href};
}
test('checkout reports a wallet error and blocks an accidental retry',async()=>{const r=await run({error:{message:'Wallet rejected the payment'}});assert.match(r.message,/Wallet rejected the payment/);assert.equal(r.pay.disabled,true);});
test('checkout does not claim success when a wallet returns no transaction hash',async()=>{const r=await run({data:{result:{}}});assert.match(r.status,/unknown/);assert.equal(r.pay.disabled,true);});
test('checkout recognizes and tracks a wallet transaction hash',async()=>{const r=await run({data:{tx_hash:'a'.repeat(64)}});assert.match(r.status,/reports the transaction was sent/);assert.match(r.tracking,/Confirmed on chain/);assert.equal(r.href,`https://explorer.zano.org/transaction/${'a'.repeat(64)}`);assert.equal(r.pay.disabled,true);});
