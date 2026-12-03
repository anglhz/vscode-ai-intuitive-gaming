import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile('dist/server/index.js','utf8');
const worker=(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).default;
for(const url of ['/','/order','/contact','/assets/favicon.ico','/forms.js'])assert.equal((await worker.fetch(new Request('https://example.com'+url))).status,200,url);
for(const url of ['/api/forms.php','/api/billing.php','/api/stripe-webhook.php'])assert.equal((await worker.fetch(new Request('https://example.com'+url))).status,404,'Worker must never publish raw PHP source');
assert.deepEqual(await (await worker.fetch(new Request('https://example.com/api/forms?configuration=1'))).json(),{billing_mode:'manual',due_days:7});
const base={name:'Test Customer',email:'customer@example.com',submission_id:'00000000-0000-4000-8000-000000000001',website:'fake',phone:''};
const originalFetch=globalThis.fetch;let received=[];
globalThis.fetch=async (url,opts)=>{assert.equal(url,'https://n8n.fertekz.com/webhook/contact-forms');received.push(JSON.parse(opts.body));return new Response('',{status:200});};
const submit=(body,origin='https://example.com')=>worker.fetch(new Request('https://example.com/api/forms',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)}));
try{
 const contact={...base,type:'contact_form',subject:'Hosting question',message:'Can you help configure a server?'};
 assert.equal((await submit(contact)).status,200);
 assert.equal(received[0].type,'contact_form');assert.equal(received[0].website,'Intuitive-Gaming.com');
 const order={...base,type:'order_form',game_id:'uo',slots:32,monthly_total:1,address:'Test Street 1',city:'Test City',postal_code:'12345',country:'Sweden',invoice_acknowledged:true};
 assert.equal((await submit(order)).status,200);assert.equal(received[1].monthly_total,9.6);assert.equal(received[1].game,'Call of Duty: United Offensive');assert.equal(received[1].type,'order_form');assert.equal(received[1].website,'Intuitive-Gaming.com');
 for(const invalid of [{...order,slots:65},{...order,slots:12.5},{...order,invoice_acknowledged:false},{...order,address:''},{...contact,email:'invalid'},{...contact,message:'short'}])assert.equal((await submit(invalid)).status,400);
 assert.equal(received.length,2,'Invalid forms must not reach n8n');
 assert.equal((await submit({...order,billing_mode:'automatic_monthly'})).status,409,'Preview must not claim to create automatic invoices');
 assert.equal((await submit({...order,game_id:'constructor'})).status,400);
 assert.equal((await submit(contact,'https://other.example')).status,403);
 globalThis.fetch=async()=>new Response('',{status:500});assert.equal((await submit(contact)).status,502);
 globalThis.fetch=async()=>{throw Error('offline')};assert.equal((await submit(contact)).status,502);
 console.log('Passed: page and asset routes; exact webhook metadata; invoice fields; server pricing; invalid input and cross-origin rejection; upstream failure handling. No live messages sent.');
}finally{globalThis.fetch=originalFetch;}
