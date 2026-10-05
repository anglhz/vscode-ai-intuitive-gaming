(() => {
 const form=document.querySelector('form[data-type]');if(!form)return;
 const isOrder=form.dataset.type==='order_form';
 const games={cod1:'Call of Duty',uo:'Call of Duty: United Offensive',cod2:'Call of Duty 2',cod4:'Call of Duty 4'};
 const game=document.querySelector('#order-game'),slots=document.querySelector('#order-slots');
 const details=document.querySelector('#order-details'),review=document.querySelector('#order-review');
 let submissionId=crypto.randomUUID(),sending=false;
 function configuration(){return {game_id:game.value,slots:Number(slots.value)};}
 function validConfiguration(){if(!games[game.value]||!slots.checkValidity()){slots.reportValidity();return false;}return true;}
 function summary(){document.querySelector('#summary-game').textContent=games[game.value];document.querySelector('#summary-price').innerHTML='€'+(Number(slots.value)*.3).toFixed(2)+'<small> / mo</small>';}
 function edit(){details.hidden=false;review.hidden=true;game.disabled=false;slots.disabled=false;form.querySelector('#invoice_acknowledged').required=false;document.querySelectorAll('.checkout-steps span').forEach((e,i)=>e.classList.toggle('current',i===1));}
 if(isOrder){
  const params=new URLSearchParams(location.search);game.value=games[params.get('game')]?params.get('game'):'cod1';const count=Number(params.get('slots'));slots.value=Number.isInteger(count)&&count>=10&&count<=64?count:16;summary();edit();
  game.addEventListener('change',summary);slots.addEventListener('input',summary);
  document.querySelector('#review-order').addEventListener('click',()=>{
   if(!validConfiguration()||!form.reportValidity())return;
   const data=Object.fromEntries(new FormData(form)),items=[['Game',games[game.value]],['Player slots',slots.value],['Monthly estimate','€'+(Number(slots.value)*.3).toFixed(2)],['Name',data.name],['Email',data.email],['Billing address',[data.address,data.postal_code,data.city,data.country].join(', ')]];
   for(const [key,label] of [['phone','Phone'],['company','Company'],['discord','Discord'],['server_name','Server name'],['message','Setup notes']])if(data[key])items.push([label,data[key]]);
   const dl=document.querySelector('#review-values');dl.replaceChildren();for(const [label,value] of items){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value;dl.append(dt,dd);}
   details.hidden=true;review.hidden=false;game.disabled=true;slots.disabled=true;form.querySelector('#invoice_acknowledged').required=true;document.querySelectorAll('.checkout-steps span').forEach((e,i)=>e.classList.toggle('current',i===2));review.focus();
  });
  document.querySelector('#edit-order').addEventListener('click',edit);
 }
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(sending)return;
  if(isOrder&&review.hidden){document.querySelector('#review-order').click();return;}
  if(!form.reportValidity()||(isOrder&&!validConfiguration()))return;
  const status=form.querySelector('.form-status'),button=form.querySelector('.submit-button');
  const payload={...Object.fromEntries(new FormData(form)),type:form.dataset.type,website:'Intuitive-Gaming.com',submission_id:submissionId};
  if(isOrder)Object.assign(payload,configuration(),{invoice_acknowledged:form.querySelector('#invoice_acknowledged').checked});
  sending=true;button.disabled=true;form.setAttribute('aria-busy','true');const label=button.textContent;button.textContent='Sending…';status.textContent='Sending your '+(isOrder?'order request':'message')+'…';status.classList.remove('error');
  try{
   const response=await fetch('/api/forms',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(22000)});
   const data=await response.json();if(!response.ok||data.ok!==true)throw new Error(data.error||'We could not confirm delivery. Please try again shortly.');
   form.hidden=true;const success=form.parentElement.querySelector('.form-success');success.hidden=false;success.querySelector('.receipt-id').textContent='Reference: '+data.submission_id;success.focus();
  }catch(error){status.classList.add('error');status.textContent=error.name==='TimeoutError'?'Delivery could not be confirmed. Your details are still here. Please try again shortly.':error.message;}
  finally{sending=false;button.disabled=false;button.textContent=label;form.removeAttribute('aria-busy');}
 });
})();
