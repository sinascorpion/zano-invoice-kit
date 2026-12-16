import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atomic, evaluateInvoice, ZANO_ASSET_ID } from './lib.mjs';
const invoice = {paymentId:'0123456789abcdef',atomicAmount:'2000000000000'};
const tx = (amount,height,pid=invoice.paymentId) => ({height,unlock_time:0,tx_hash:`tx${height}`,subtransfers_by_pid:[{payment_id:pid,subtransfers:[{amount,asset_id:ZANO_ASSET_ID,is_income:true}]}]});
test('decimal amounts are converted without floating point rounding',()=>{assert.equal(atomic('1.000000000001'),1000000000001n);assert.throws(()=>atomic('0'));assert.throws(()=>atomic('1.0000000000001'));});
test('only matching incoming payments with sufficient confirmations settle',()=>{const h={pi:{curent_height:100},transfers:[tx(1000000000000,80),tx(1000000000000,99),tx(1000000000000,80,'wrong')]};assert.equal(evaluateInvoice(invoice,h).status,'confirming');h.transfers[1].height=80;assert.equal(evaluateInvoice(invoice,h).status,'confirmed');});
test('unsafe JSON numeric amounts are refused',()=>{const h={pi:{curent_height:100},transfers:[tx(Number.MAX_SAFE_INTEGER+1,80)]};assert.throws(()=>evaluateInvoice(invoice,h),/precision/);});
