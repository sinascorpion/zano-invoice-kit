const key='zano-invoice-browser-v1';
const $=s=>document.querySelector(s);
const el=(tag,text,className)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(className)e.className=className;return e};
let started=false, invoices=[];
function readInvoices(){try{const x=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(x)?x.slice(0,100):[]}catch{return []}}
function saveInvoices(){try{localStorage.setItem(key,JSON.stringify(invoices));return true}catch{return false}}
function render(){
  const list=$('#invoices');list.replaceChildren();list.className=invoices.length?'':'empty';
  if(!invoices.length){list.append(el('div','▤','empty-icon'),el('b','Nothing here just yet.'),el('p','Your invoices will appear here once created.'));return}
  for(const i of invoices){
    const card=el('article','','invoice-item');card.append(el('strong',i.description+' · '+i.amount+' ZANO'),el('p','Payment not verified — check your receiving wallet.'),el('p','Address: '+i.address));
    const hash=new URLSearchParams({address:i.address,amount:i.amount,description:i.description});
    const checkout=el('a','Open payment page','refresh');checkout.href='/pay.html#'+hash;checkout.target='_blank';checkout.rel='noopener noreferrer';
    const share=el('button','Copy payment link','refresh');share.type='button';share.onclick=async()=>{try{await navigator.clipboard.writeText(location.origin+'/pay.html#'+hash);share.textContent='Link copied'}catch{$('#error').textContent='Copy failed; open the payment page and copy its address bar.'}};
    const copy=el('button','Copy address','refresh');copy.type='button';copy.onclick=async()=>{try{await navigator.clipboard.writeText(i.address);copy.textContent='Copied'}catch{$('#error').textContent='Copy failed.'}};
    const showQr=el('button','Show payment QR','refresh');showQr.type='button';const image=el('img');image.alt='Zano payment QR code';image.width=220;image.height=220;image.hidden=true;
    if(typeof i.qr==='string' && i.qr.startsWith('<svg')) image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(i.qr);
    showQr.onclick=()=>{image.hidden=!image.hidden;showQr.textContent=image.hidden?'Show payment QR':'Hide payment QR'};
    card.append(copy,checkout,share,showQr,image);list.append(card);
  }
}
async function connectWallet(){
  const status=$('#connect-status'),btn=$('#connect-wallet');
  if(typeof window.zano?.request!=='function'){status.textContent='No compatible wallet found. Open this site inside your Zano wallet browser, install a compatible extension, or enter your address manually.';return}
  btn.disabled=true;status.textContent='Approve the address permission in your wallet.';
  try {
    const permission=await window.zano.request('REQUEST_ACCESS',{permissions:[{type:'general'}]},60000);
    if(permission?.success!==true && permission?.data?.success!==true)throw new Error('Permission not granted');
    const result=await window.zano.request('GET_WALLET_DATA',{},60000);
    if(result?.error)throw new Error('Wallet did not provide an address');
    const address=result?.data?.address||result?.data?.result?.address||result?.address;
    if(typeof address!=='string'||!/^Zx[1-9A-HJ-NP-Za-km-z]{60,120}$/.test(address))throw new Error('Wallet did not provide a supported standard Zano address');
    $('#recipient-address').value=address;status.textContent='Wallet connected. Review the receiving address before creating an invoice.';
  }catch(error){status.textContent=error?.message||'Connection was not completed.'}finally{btn.disabled=false}
}
export function startBrowserWorkspace(){
  if(started)return;started=true;$('#offline').hidden=false;$('#web-wallet').hidden=false;$('#submit').disabled=false;
  const listText=document.querySelector('.list-panel .panel-title p');if(listText)listText.textContent='Saved only in this browser on this device.';
  invoices=readInvoices();render();
  $('#connect-wallet').addEventListener('click',connectWallet);
  $('#refresh').addEventListener('click',()=>{invoices=readInvoices();render()});
  $('#form').addEventListener('submit',async event=>{
    event.preventDefault();const button=$('#submit');if(button.disabled)return;$('#error').textContent='';
    const address=$('#recipient-address').value.trim(),amount=$('#amount').value.trim(),description=$('#description').value.trim();
    if(!/^Zx[1-9A-HJ-NP-Za-km-z]{60,120}$/.test(address)||!/^\d{1,15}(?:\.\d{1,12})?$/.test(amount)||!/[1-9]/.test(amount)||!description){$('#error').textContent='Enter a valid Zano address, description and amount.';return}
    button.disabled=true;button.textContent='Creating…';
    try{
      const response=await fetch('/api/create-invoice',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({address,amount})});
      let result;try{result=await response.json()}catch{throw new Error('The invoice service is unavailable.')}
      if(!response.ok)throw new Error(result.error||'Could not create the invoice.');
      if(typeof result.address!=='string'||!/^iZ[1-9A-HJ-NP-Za-km-z]{60,180}$/.test(result.address)||!/^[a-f0-9]{16}$/i.test(result.paymentId)||typeof result.qr!=='string'||!result.qr.startsWith('<svg'))throw new Error('The invoice response could not be verified.');
      const i={id:result.paymentId,address:result.address,amount,description,qr:result.qr};
      invoices.unshift(i);invoices=invoices.slice(0,100);
      if(!saveInvoices()){invoices.shift();throw new Error('Cannot save invoice in this browser. Check storage settings.')}
      render();$('#description').value='';$('#amount').value='';
    }catch(error){$('#error').textContent=error?.message||'Could not create the invoice.'}finally{button.disabled=false;button.innerHTML='Create invoice <span>↗</span>'}
  });
}