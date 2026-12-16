import { randomBytes } from 'node:crypto';
import zano from '@zano-project/zano-utils-js/dist/address/address-utils.js';
const { createIntegratedAddress, getKeysFromAddress, splitIntegratedAddress } = zano;
import QRCode from 'qrcode';

const asset = 'd6329b5b1f7c0805b5c345f4957554002a2f557845f64d7645dae0e051a6498a';
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({error:'Method not allowed'});
  const data = typeof req.body === 'string' ? (()=>{try{return JSON.parse(req.body)}catch{return null}})() : req.body;
  const address = data?.address, amount = data?.amount;
  if (typeof address !== 'string' || !/^Zx[1-9A-HJ-NP-Za-km-z]{60,120}$/.test(address) ||
      typeof amount !== 'string' || !/^\d{1,15}(?:\.\d{1,12})?$/.test(amount) || !/[1-9]/.test(amount)) {
    return res.status(400).json({error:'Enter a valid standard Zano address and amount.'});
  }
  try {
    getKeysFromAddress(address);
    const paymentId = randomBytes(8).toString('hex');
    const integrated = createIntegratedAddress(address, paymentId);
    const roundtrip = splitIntegratedAddress(integrated);
    if (roundtrip.masterAddress !== address || roundtrip.paymentId !== paymentId) throw new Error('address verification failed');
    let nodeCheck = 'offline';
    try {
      const rpcResponse = await fetch('http://37.27.100.59:10500/json_rpc', {
        method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'get_integrated_address',params:{regular_address:address,payment_id:paymentId}}),
        signal:AbortSignal.timeout(2000)
      });
      if(rpcResponse.ok) {
        const node = await rpcResponse.json();
        if(node?.result?.status==='OK' && node.result.integrated_address) {
          if(node.result.integrated_address!==integrated || node.result.payment_id!==paymentId) return res.status(502).json({error:'Address validation failed. Try another node.'});
          nodeCheck = 'verified';
        }
      }
    } catch {}
    const uri = 'zano://transfer/?' + new URLSearchParams({address:integrated,amount,asset_id:asset});
    const qr = await QRCode.toString(uri,{type:'svg',margin:3});
    return res.status(200).json({address:integrated,paymentId,qr,nodeCheck});
  } catch {
    return res.status(400).json({error:'Invalid Zano address or address verification failed.'});
  }
}