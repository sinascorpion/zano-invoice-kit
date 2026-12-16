const params = new URLSearchParams(location.hash.slice(1));
const address = params.get('address') || '', amount = params.get('amount') || '', description = params.get('description') || 'Zano invoice';
const nativeAsset = 'd6329b5b1f7c0805b5c345f4957554002a2f557845f64d7645dae0e051a6498a';
const status = document.querySelector('#wallet-status'), pay = document.querySelector('#pay-companion'), link = document.querySelector('#pay-app'), message = document.querySelector('#payment-message'), copy = document.querySelector('#copy-address');
const valid = /^iZ[1-9A-HJ-NP-Za-km-z]{60,180}$/.test(address) && /^\d{1,15}(?:\.\d{1,12})?$/.test(amount) && /[1-9]/.test(amount);
if (valid) {
  document.querySelector('#description').textContent = description.slice(0,120);
  document.querySelector('#amount').textContent = amount;
  document.querySelector('#address').value = address;
  const uri = new URLSearchParams({address,amount,asset_id:nativeAsset});
  link.href = `zano://transfer/?${uri}`; link.hidden = false; copy.disabled = false;
  copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(address);copy.textContent='Copied';}catch{message.textContent='Could not copy the address.';}});
  function detect() { const installed = typeof window.zano?.request === 'function'; pay.disabled = !installed; status.textContent = installed ? 'Zano Companion detected. Review and approve in your wallet.' : 'Zano Companion was not detected. Open your wallet app or copy the address.'; }
  detect(); window.addEventListener('load',detect); setTimeout(detect,1500);
  pay.addEventListener('click',async()=>{pay.disabled=true; message.textContent=''; try { const result=await window.zano.request('TRANSFER',{assetId:nativeAsset,amount,destination:address},60000); if(result?.error || !result?.data?.result?.tx_hash) throw new Error('No transaction hash returned.'); status.textContent='Wallet request completed. Ask the merchant to verify the payment.'; } catch { message.textContent='Payment was cancelled or the wallet could not complete the request. Check your wallet before trying again.'; } finally { pay.disabled=typeof window.zano?.request !== 'function'; }});
} else { status.textContent='This invoice link is invalid or incomplete.'; document.querySelector('#description').textContent='Invoice unavailable'; }
