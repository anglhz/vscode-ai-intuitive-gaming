(() => {
 const form=document.querySelector('form[data-type]');if(!form)return;
 const isOrder=form.dataset.type==='order_form';
 const games={cod1:'Call of Duty',uo:'Call of Duty: United Offensive',cod2:'Call of Duty 2',cod4:'Call of Duty 4'};
 const game=document.querySelector('#order-game'),slots=document.querySelector('#order-slots');
 const details=document.querySelector('#order-details'),review=document.querySelector('#order-review');
 let submissionId=crypto.randomUUID(),sending=false,billingMode='manual',dueDays=7,ready=!isOrder,countries={};
 const automatic=()=>billingMode==='automatic_monthly';
 const total=()=> '€'+(Number(slots.value)*.3).toFixed(2);
 function configuration(){return {game_id:game.value,slots:Number(slots.value)};}
 function validConfiguration(){if(!Object.hasOwn(games,game.value)||!slots.checkValidity()){slots.reportValidity();return false;}return true;}
 function summary(){document.querySelector('#summary-game').textContent=games[game.value];document.querySelector('#summary-price').innerHTML=total()+'<small> / mo</small>';}
 function edit(){if(sending)return;details.hidden=false;review.hidden=true;game.disabled=false;slots.disabled=false;const consent=form.querySelector('#invoice_acknowledged');consent.required=false;consent.checked=false;document.querySelectorAll('.checkout-steps span').forEach((e,i)=>e.classList.toggle('current',i===1));}
 function setCopy(){
  if(!automatic())return;
  document.querySelector('#order-intro').textContent='Choose your server and receive your first monthly invoice by email. We set up your server after payment.';
  document.querySelector('#billing-note').textContent='Your invoices will be emailed in English. You will receive a new invoice each month until you cancel.';
  document.querySelector('#review-note').textContent='Monthly billing starts when your first invoice is created. Pay within '+dueDays+' days using the link in your email. To cancel future renewals, email contact@intuitive-gaming.com before your next billing date.';
  document.querySelector('#monthly-label').textContent='Monthly price';
  document.querySelector('#next-steps').replaceChildren(...['We email your first monthly invoice.','Pay securely using the invoice link.','We set up your server after payment.'].map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));
  form.querySelector('.submit-button').textContent='Order with monthly invoices';
  document.querySelector('.form-success h2').textContent='Order received.';
  document.querySelector('.form-success .success-description').textContent='Your first invoice is being prepared and will be emailed to you shortly. Check your spam folder too. Your server will be set up after payment. You will receive a new invoice each month until you cancel. If it has not arrived within 15 minutes, contact contact@intuitive-gaming.com with your order reference.';
 }
 if(isOrder){
  const params=new URLSearchParams(location.search);game.value=Object.hasOwn(games,params.get('game'))?params.get('game'):'cod1';const count=Number(params.get('slots'));slots.value=Number.isInteger(count)&&count>=10&&count<=64?count:16;summary();edit();
  const reviewButton=document.querySelector('#review-order'),loading=document.querySelector('#order-loading');reviewButton.disabled=true;
  Promise.all([
   fetch('/api/forms?configuration=1',{cache:'no-store',signal:AbortSignal.timeout(10000)}).then(async r=>{if(!r.ok)throw Error();return r.json();}),
   fetch('/countries.json',{signal:AbortSignal.timeout(10000)}).then(async r=>{if(!r.ok)throw Error();return r.json();})
  ]).then(([config,list])=>{
   if(!['manual','automatic_monthly'].includes(config.billing_mode)||!Number.isInteger(config.due_days)||config.due_days<1||config.due_days>30||!list.SE)throw Error();
   billingMode=config.billing_mode;dueDays=config.due_days;countries=list;
   const select=form.querySelector('#country');
   for(const [code,name] of Object.entries(countries).sort((a,b)=>a[1].localeCompare(b[1],'en'))){const option=document.createElement('option');option.value=code;option.textContent=name;select.append(option);}
   setCopy();ready=true;loading.textContent=config.environment==='test'?'Test mode: this order creates a sandbox invoice. No real payment is collected.':'';reviewButton.disabled=false;
  }).catch(()=>{loading.textContent='Ordering is temporarily unavailable. Please reload this page or email contact@intuitive-gaming.com.';loading.classList.add('error');});
  game.addEventListener('change',summary);slots.addEventListener('input',summary);
  reviewButton.addEventListener('click',()=>{
   if(!ready||!validConfiguration()||!form.reportValidity())return;
   const data=Object.fromEntries(new FormData(form)),items=[['Game',games[game.value]],['Player slots',slots.value],[automatic()?'Monthly price':'Monthly estimate',total()],['Name',data.name],['Email',data.email],['Billing address',[data.address,data.postal_code,data.city,countries[data.country_code]].join(', ')]];
   if(automatic())items.push(['Billing','Monthly invoices by email; payment due within '+dueDays+' days.']);
   for(const [key,label] of [['phone','Phone'],['company','Company'],['discord','Discord'],['server_name','Server name'],['message','Setup notes']])if(data[key])items.push([label,data[key]]);
   const dl=document.querySelector('#review-values');dl.replaceChildren();for(const [label,value] of items){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value;dl.append(dt,dd);}
   if(automatic())document.querySelector('#invoice-consent').textContent='I agree to monthly invoices of '+total()+' until I cancel by emailing contact@intuitive-gaming.com. I understand that my server will be set up after the first invoice is paid.';
   details.hidden=true;review.hidden=false;game.disabled=true;slots.disabled=true;form.querySelector('#invoice_acknowledged').required=true;document.querySelectorAll('.checkout-steps span').forEach((e,i)=>e.classList.toggle('current',i===2));review.focus();
  });
  document.querySelector('#edit-order').addEventListener('click',edit);
 }
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(sending||!ready)return;
  if(isOrder&&review.hidden){document.querySelector('#review-order').click();return;}
  if(!form.reportValidity()||(isOrder&&!validConfiguration()))return;
  const status=form.querySelector('.form-status'),button=form.querySelector('.submit-button');
  const payload={...Object.fromEntries(new FormData(form)),type:form.dataset.type,website:'Intuitive-Gaming.com',submission_id:submissionId};
  sending=true;button.disabled=true;if(isOrder)document.querySelector('#edit-order').disabled=true;
  if(isOrder){
   Object.assign(payload,configuration(),{country:countries[payload.country_code],billing_mode:billingMode,invoice_acknowledged:form.querySelector('#invoice_acknowledged').checked});
   // Preserve the reference for an identical retry after a reload; never store the billing details.
   try{const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({...payload,submission_id:undefined})));const fingerprint=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');const previous=JSON.parse(sessionStorage.getItem('ig-pending-order')||'null');if(previous?.fingerprint===fingerprint)submissionId=previous.id;payload.submission_id=submissionId;sessionStorage.setItem('ig-pending-order',JSON.stringify({fingerprint,id:submissionId}));}catch{/* The same in-memory reference still protects retries if storage is unavailable. */}
  }
  form.setAttribute('aria-busy','true');const label=button.textContent;button.textContent='Sending…';status.textContent='Sending your '+(isOrder?'order':'message')+'…';status.classList.remove('error');
  try{
   const response=await fetch('/api/forms',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(22000)});
   const data=await response.json();if(!response.ok||data.ok!==true)throw new Error(data.error||'We could not confirm delivery. Please try again shortly.');
   if(isOrder)try{sessionStorage.removeItem('ig-pending-order');}catch{/* Storage may be disabled. */}
   form.hidden=true;const success=form.parentElement.querySelector('.form-success');success.hidden=false;success.querySelector('.receipt-id').textContent='Reference: '+data.submission_id;success.focus();
  }catch(error){status.classList.add('error');status.textContent=error.name==='TimeoutError'?'Delivery could not be confirmed. Your details are still here. Please try again shortly.':error.message;}
  finally{sending=false;button.disabled=false;if(isOrder)document.querySelector('#edit-order').disabled=false;button.textContent=label;form.removeAttribute('aria-busy');}
 });
})();
