const WEBHOOK_URL = 'https://n8n.fertekz.com/webhook/contact-forms';
const GAMES = {cod1:'Call of Duty',uo:'Call of Duty: United Offensive',cod2:'Call of Duty 2',cod4:'Call of Duty 4'};
const json = (data,status=200) => new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}});
const text = (value,max=2000) => typeof value === 'string' ? value.trim().slice(0,max) : '';
export default {
 async fetch(request) {
  const url=new URL(request.url);
  if(['GET','HEAD'].includes(request.method) && (url.hostname==='www.intuitive-gaming.com' || (url.hostname==='intuitive-gaming.com' && url.protocol==='http:'))){url.hostname='intuitive-gaming.com';url.protocol='https:';return Response.redirect(url.href,301);} 
  if(url.pathname !== '/api/forms') return serveAsset(url.pathname,request);
  // Automatic invoicing runs on the production PHP host with a private durable queue.
  if(request.method === 'GET' && url.searchParams.get('configuration') === '1') return json({billing_mode:'manual',due_days:7});
  if(request.method !== 'POST') return json({error:'Method not allowed.'},405);
  const origin=request.headers.get('Origin');
  if(origin && origin!==url.origin) return json({error:'Please submit from this website.'},403);
  if(!request.headers.get('Content-Type')?.includes('application/json')) return json({error:'Invalid submission format.'},415);
  let raw;
  try { const body=await request.text(); if(body.length>20000)return json({error:'Submission is too large.'},413);raw=JSON.parse(body); }catch{return json({error:'Invalid submission.'},400);}
  if(!raw || typeof raw !== 'object') return json({error:'Invalid submission.'},400);
  if(text(raw.company_website)) return json({error:'Unable to accept this submission.'},400);
  if(!['contact_form','order_form'].includes(raw.type))return json({error:'Invalid form type.'},400);
  const name=text(raw.name,120), email=text(raw.email,254);
  if(name.length<2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json({error:'Please enter your name and a valid email address.'},400);
  const id=text(raw.submission_id,80);
  if(!/^[a-zA-Z0-9-]{16,80}$/.test(id))return json({error:'Please reload the page and try again.'},400);
  const payload={type:raw.type,website:'Intuitive-Gaming.com',submission_id:id,submitted_at:new Date().toISOString(),name,email,phone:text(raw.phone,60)};
  if(raw.type==='contact_form'){
   payload.subject=text(raw.subject,160);payload.message=text(raw.message,5000);
   if(!payload.subject || payload.message.length<10)return json({error:'Please add a subject and a message of at least 10 characters.'},400);
  }else{
   if((raw.billing_mode||'manual')!=='manual')return json({error:'The billing process has changed. Please reload this page and review your order again.'},409);
   const slots=Number(raw.slots),game=Object.hasOwn(GAMES,raw.game_id)?GAMES[raw.game_id]:null;
   if(!game || !Number.isInteger(slots) || slots<10 || slots>64)return json({error:'Please choose a valid game and slot count.'},400);
   for(const key of ['address','city','postal_code','country']){payload[key]=text(raw[key],160);if(!payload[key])return json({error:'Please complete your billing address.'},400);}
   if(raw.invoice_acknowledged!==true)return json({error:'Please confirm the invoice and setup process.'},400);
   Object.assign(payload,{game_id:raw.game_id,game,slots,currency:'EUR',price_per_slot:0.30,monthly_total:Number((slots*.30).toFixed(2)),billing_period:'monthly',company:text(raw.company,160),server_name:text(raw.server_name,160),discord:text(raw.discord,120),message:text(raw.message,5000),payment_method:'invoice',payment_status:'awaiting_invoice',invoice_acknowledged:true});
  }
  try{
   const response=await fetch(WEBHOOK_URL,{method:'POST',headers:{'Content-Type':'application/json','X-Submission-Id':id},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
   if(!response.ok)return json({error:'We could not confirm delivery. Your details are still here. Please try again shortly.'},502);
   return json({ok:true,submission_id:id});
  }catch{return json({error:'We could not confirm delivery. Your details are still here. Please try again shortly.'},502);}
 }
};
