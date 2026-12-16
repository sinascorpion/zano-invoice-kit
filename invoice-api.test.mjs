import {test} from 'node:test';
import assert from 'node:assert/strict';
import handler from './api/create-invoice.js';
import zano from '@zano-project/zano-utils-js/dist/address/address-utils.js';

const address='ZxCSpsGGeJsS8fwvQ4HktDU3qBeauoJTR6j73jAWWZxFXdF7XTbGm4YfS2kXJmAP4Rf5BVsSQ9iZ45XANXEYsrLN2L2W77dH7';
function response(){return {setHeader(){},status(code){this.code=code;return this},json(data){this.data=data;return this}}}
test('generates a verified invoice and QR without a local wallet',async()=>{
  const old=globalThis.fetch;
  globalThis.fetch=async (_url,request)=>{const p=JSON.parse(request.body).params;return {ok:true,json:async()=>({result:{status:'OK',payment_id:p.payment_id,integrated_address:zano.createIntegratedAddress(p.regular_address,p.payment_id)}})}};
  try{const res=response();await handler({method:'POST',body:{address,amount:'0.001'}},res);assert.equal(res.code,200);assert.equal(res.data.nodeCheck,'verified');const result=zano.splitIntegratedAddress(res.data.address);assert.equal(result.masterAddress,address);assert.equal(result.paymentId,res.data.paymentId);assert.match(res.data.qr,/^<svg/)}finally{globalThis.fetch=old}
});
test('refuses a mismatched public node result',async()=>{
  const old=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({result:{status:'OK',payment_id:'ffffffffffffffff',integrated_address:'iZwrong'}})});
  try{const res=response();await handler({method:'POST',body:{address,amount:'1'}},res);assert.equal(res.code,502)}finally{globalThis.fetch=old}
});
test('rejects invalid addresses and amounts',async()=>{
  for(const body of [{address:'invalid',amount:'1'},{address,amount:'0'},{address,amount:'1.0000000000001'}]){const res=response();await handler({method:'POST',body},res);assert.equal(res.code,400)}
});
test('falls back to verified address library when public node is unavailable',async()=>{
  const old=globalThis.fetch;globalThis.fetch=async()=>{throw new Error('offline')};
  try{const res=response();await handler({method:'POST',body:{address,amount:'1'}},res);assert.equal(res.code,200);assert.equal(res.data.nodeCheck,'offline');assert.equal(zano.splitIntegratedAddress(res.data.address).masterAddress,address)}finally{globalThis.fetch=old}
});
