import { randomBytes } from 'node:crypto';

export const ZANO_ASSET_ID = 'd6329b5b1f7c0805b5c345f4957554002a2f557845f64d7645dae0e051a6498a';
export function atomic(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,12})?$/.test(value) || value.length > 30) throw new Error('Enter a valid ZANO amount with up to 12 decimal places.');
  const [whole, fraction = ''] = value.split('.');
  const result = BigInt(whole) * 1000000000000n + BigInt(fraction.padEnd(12, '0'));
  if (result <= 0n) throw new Error('Amount must be greater than zero.');
  return result;
}
export function newPaymentId(existing) {
  let id;
  do { id = randomBytes(8).toString('hex'); } while (existing.has(id));
  return id;
}
export function evaluateInvoice(invoice, history, minConfirmations = 10) {
  if (!history || !Array.isArray(history.transfers) || !Number.isSafeInteger(history.pi?.curent_height)) throw new Error('Unexpected wallet history response.');
  let observed = 0n, confirmed = 0n;
  const payments = [];
  for (const tx of history.transfers) {
    if (!Array.isArray(tx.subtransfers_by_pid) || !Number.isSafeInteger(tx.height) || !tx.tx_hash) throw new Error('Incomplete wallet transfer response.');
    for (const group of tx.subtransfers_by_pid) {
      if (group.payment_id !== invoice.paymentId) continue;
      if (!Array.isArray(group.subtransfers)) throw new Error('Incomplete wallet payment response.');
      for (const part of group.subtransfers) {
        if (!part.is_income || part.asset_id !== ZANO_ASSET_ID) continue;
        if (!Number.isSafeInteger(part.amount) || part.amount < 0) throw new Error('Wallet returned an amount outside safe integer precision; payment cannot be verified.');
        const amount = BigInt(part.amount); const confirmations = tx.height > 0 ? Math.max(0, history.pi.curent_height - tx.height) : 0;
        observed += amount;
        if (confirmations >= minConfirmations && tx.unlock_time === 0) confirmed += amount;
        payments.push({txHash: tx.tx_hash, amount: amount.toString(), confirmations});
      }
    }
  }
  const due = BigInt(invoice.atomicAmount);
  return { status: confirmed >= due ? 'confirmed' : observed >= due ? 'confirming' : observed > 0n ? 'partial' : 'awaiting', observed: observed.toString(), confirmed: confirmed.toString(), payments };
}
