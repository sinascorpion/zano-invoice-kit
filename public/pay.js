const params = new URLSearchParams(location.hash.slice(1));
const address = params.get('address') || '', amount = params.get('amount') || '', description = params.get('description') || 'Zano invoice';
const nativeAsset = 'd6329b5b1f7c0805b5c345f4957554002a2f557845f64d7645dae0e051a6498a';
const status = document.querySelector('#wallet-status'), pay = document.querySelector('#pay-companion'), link = document.querySelector('#pay-app'), message = document.querySelector('#payment-message'), copy = document.querySelector('#copy-address');
const tracking = document.querySelector('#tracking'), trackingStatus = document.querySelector('#tracking-status'), transactionLink = document.querySelector('#transaction-link');
let trackingTimer, trackingHash;
async function checkTransaction(hash) {
  try {
    const response = await fetch(`https://explorer.zano.org/api/get_tx_details/${hash}`,{cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(!response.ok) throw new Error('Explorer unavailable');
    const data=await response.json();
    if(data.tx_id?.toLowerCase()!==hash.toLowerCase() || !Number.isSafeInteger(data.keeper_block) || !Number.isSafeInteger(data.last_block)) throw new Error('Transaction is not available');
    const confirmations=data.in_pool || data.keeper_block<=0 ? 0 : Math.max(0,data.last_block-data.keeper_block);
    trackingStatus.textContent=confirmations>=10 ? `Confirmed on chain · ${confirmations} confirmations` : `Waiting for network confirmation · ${confirmations} / 10 confirmations`;
  } catch { trackingStatus.textContent='Confirmation status unavailable. Check the explorer or try again later.'; }
  if(trackingHash===hash) trackingTimer=setTimeout(()=>checkTransaction(hash),15000);
}
function track(hash) {
  if(!/^[a-f0-9]{64}$/i.test(hash)) return;
  clearTimeout(trackingTimer); trackingHash=hash; tracking.hidden=false;
  transactionLink.href=`https://explorer.zano.org/transaction/${hash}`;
  trackingStatus.textContent='Checking transaction confirmations…';
  checkTransaction(hash);
}
const valid = /^(?:iZ|Zx)[1-9A-HJ-NP-Za-km-z]{60,180}$/.test(address) && /^\d{1,15}(?:\.\d{1,12})?$/.test(amount) && /[1-9]/.test(amount);
if (valid) {
  document.querySelector('#description').textContent = description.slice(0,120);
  document.querySelector('#amount').textContent = amount;
  document.querySelector('#address').value = address;
  const uri = new URLSearchParams({address,amount,asset_id:nativeAsset});
  link.href = `zano://transfer/?${uri}`; link.hidden = false; copy.disabled = false;
  copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(address);copy.textContent='Copied';}catch{message.textContent='Could not copy the address.';}});
  function detect() { if(trackingHash) return; const installed = typeof window.zano?.request === 'function'; pay.disabled = !installed; status.textContent = installed ? 'Compatible Zano wallet detected. Review and approve in your wallet.' : 'No compatible wallet detected. Open this page in a supported wallet browser, use the app link, or copy the address.'; }
  detect(); window.addEventListener('load',detect); setTimeout(detect,1500);
  pay.addEventListener('click',async()=>{
    pay.disabled=true; message.textContent='';
    try {
      const access=await window.zano.request('REQUEST_ACCESS',{permissions:[{type:'general'}]},60000);
      if(access?.success!==true && access?.data?.success!==true) throw new Error('Wallet connection was not approved');
      const result=await window.zano.request('TRANSFER',{assetId:nativeAsset,amount,destination:address},60000);
      const problem=result?.error || result?.data?.error;
      if(problem) throw problem;
      const hash=result?.data?.result?.tx_hash || result?.data?.tx_hash || result?.result?.tx_hash || result?.tx_hash;
      if(typeof hash!=='string' || !/^[0-9a-f]{64}$/i.test(hash)) {
        status.textContent='Payment status is unknown. Check your wallet history before trying again.';
        return;
      }
      status.textContent='Wallet reports the transaction was sent. The merchant should check confirmations.';
      try { sessionStorage.setItem(`zano-invoice:${address}:${amount}`,hash); } catch {}
      track(hash);
    } catch (error) {
      const detail=typeof error==='string'?error:typeof error?.message==='string'?error.message:typeof error?.data?.message==='string'?error.data.message:'';
      const code=typeof error?.code==='string'||typeof error?.code==='number'?String(error.code):'';
      message.textContent=detail ? `Wallet: ${detail.slice(0,200)}. Check your wallet history before trying again.` : `The wallet could not complete the request${code?` (code ${code.slice(0,40)})`:''}. Check your wallet history before trying again.`;
      status.textContent='Payment status is unknown until checked in your wallet.';
    }
    // Keep the action disabled after any attempt to prevent accidental double payment.
  });
  try { const previous=sessionStorage.getItem(`zano-invoice:${address}:${amount}`); if(previous){pay.disabled=true; status.textContent='A transaction was already submitted for this invoice in this tab.'; track(previous);} } catch {}
} else { status.textContent='This invoice link is invalid or incomplete.'; document.querySelector('#description').textContent='Invoice unavailable'; }
