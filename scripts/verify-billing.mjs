import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp,readFile,readdir,rm,writeFile,chmod} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {createHmac} from 'node:crypto';

const localPhp=path.resolve('.tools/php/php.exe');
const php=process.env.PHP_BIN||(existsSync(localPhp)?localPhp:'php');
for(const file of ['public/api/billing.php','public/api/forms.php','public/api/stripe-webhook.php','services/billing/run.php','scripts/billing-test-router.php','scripts/verify-billing.php']){
 const lint=spawnSync(php,['-n','-l',file],{encoding:'utf8'});
 if(lint.error)throw Error('PHP CLI is needed for billing tests. Install PHP 8.0+ or set PHP_BIN to its executable.');
 assert.equal(lint.status,0,lint.stdout+lint.stderr);
}
const unit=spawnSync(php,['-n','scripts/verify-billing.php'],{encoding:'utf8'});assert.equal(unit.status,0,unit.stdout+unit.stderr);console.log(unit.stdout.trim());

const storage=await mkdtemp(path.join(tmpdir(),'ig-billing-http-'));
const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));
const url='http://127.0.0.1:'+port;
const config={IG_BILLING_CONFIG_FILE:'',IG_BILLING_ENABLED:'1',IG_STRIPE_MODE:'test',IG_STRIPE_SECRET_KEY:'rk_test_fictional',IG_STRIPE_PRICE_ID:'price_fictional',IG_STRIPE_WEBHOOK_SECRET:'whsec_fictional',IG_BILLING_STORAGE_DIR:storage,IG_INVOICE_DUE_DAYS:'7'};
let server,output='';
async function start(env){
 output='';server=spawn(php,['-n','-S','127.0.0.1:'+port,'-t','public','scripts/billing-test-router.php'],{env:{...process.env,...env},stdio:['ignore','ignore','pipe']});server.stderr.on('data',data=>{output+=data;});
 let failure;server.on('error',error=>{failure=error;});
 for(let i=0;i<60;i++){if(failure)throw failure;if(server.exitCode!==null)throw Error(output);try{const r=await fetch(url+'/countries.json');if(r.ok)return;}catch{}await new Promise(r=>setTimeout(r,50));}
 throw Error('PHP HTTP test server failed to start. '+output);
}
async function stop(){if(server&&server.exitCode===null){const closed=once(server,'exit');server.kill();await closed;}}
const order={type:'order_form',submission_id:'00000000-0000-4000-8000-000000000001',name:'Fictional Customer',email:'fictional@example.com',phone:'',game_id:'uo',slots:32,address:'Test Street 1',city:'Test City',postal_code:'12345',country:'Forged country label',country_code:'SE',billing_mode:'automatic_monthly',invoice_acknowledged:true,monthly_total:0.01};
const post=(body,origin=url)=>fetch(url+'/api/forms',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)});
try{
 await start(config);
 const settings=await fetch(url+'/api/forms?configuration=1');assert.equal(settings.headers.get('Cache-Control'),'no-store');assert.deepEqual(await settings.json(),{billing_mode:'automatic_monthly',due_days:7,environment:'test'});
 let response=await post(order);assert.equal(response.status,202);assert.deepEqual(await response.json(),{ok:true,submission_id:order.submission_id,billing_mode:'automatic_monthly'});
 assert.equal((await post(order)).status,202,'Network retries should return the same accepted reference');
 const orders=await readdir(path.join(storage,'test/orders'));assert.equal(orders.length,1);
 const saved=JSON.parse(await readFile(path.join(storage,'test/orders',orders[0]),'utf8'));assert.equal(saved.payload.monthly_total,9.6);assert.equal(saved.payload.country,'Sweden');assert.equal(saved.payload.country_code,'SE');assert.equal(saved.payload.consent_version,'monthly-invoice-2026-12-03');assert.equal(saved.billing_state,'queued');
 assert.equal((await post({...order,slots:64})).status,409);
 for(const change of [{slots:65},{slots:12.5},{game_id:'constructor'},{invoice_acknowledged:false},{country_code:'ZZ'},{phone:'1'.repeat(21)},{address:''},{company_website:'spam'}])assert.equal((await post({...order,...change})).status,400,JSON.stringify(change));
 assert.equal((await post({...order,billing_mode:'manual'})).status,409,'Stale manual consent must not create a recurring subscription');
 assert.equal((await post(order,'https://different.example')).status,403);
 assert.equal((await fetch(url+'/api/stripe-webhook',{method:'POST',body:'{}'})).status,400,'Unsigned events must be rejected');
 const body=JSON.stringify({id:'evt_ignored',livemode:false,type:'customer.created',data:{object:{}}});const t=Math.floor(Date.now()/1000);const signature='t='+t+',v1='+createHmac('sha256',config.IG_STRIPE_WEBHOOK_SECRET).update(t+'.'+body).digest('hex');
 assert.equal((await fetch(url+'/api/stripe-webhook',{method:'POST',headers:{'Stripe-Signature':signature},body})).status,200,'Unrelated signed events should be acknowledged');
 assert.equal((await fetch(url+'/api/billing.php')).status,404,'Shared PHP module must not execute directly');
 await stop();await start({...config,IG_STRIPE_SECRET_KEY:''});
 response=await fetch(url+'/api/forms?configuration=1');assert.equal(response.status,503);assert.ok(!(await response.text()).includes('whsec_'),'Configuration errors must not expose secrets');
 await stop();await start({...config,IG_BILLING_ENABLED:'0'});
 assert.equal((await (await fetch(url+'/api/forms?configuration=1')).json()).billing_mode,'manual');assert.equal((await post(order)).status,409,'Automatic consent must not silently fall back to manual');
 await stop();
 const privateFile=path.join(storage,'billing.env');
 const fileSettings={...config,IG_STRIPE_PRICE_ID:'price_file',IG_STRIPE_SECRET_KEY:'rk_test_fromfile',IG_STRIPE_WEBHOOK_SECRET:'whsec_fromfile',IG_INVOICE_DUE_DAYS:'9'};delete fileSettings.IG_BILLING_CONFIG_FILE;
 const privateContents=Object.entries(fileSettings).map(([name,value],i)=>name+'='+(i%2===0?'"'+value+'"':"'"+value+"'")).join('\n')+'\n';
 await writeFile(privateFile,privateContents,{mode:0o600});await chmod(privateFile,0o600);
 await start({...config,IG_BILLING_CONFIG_FILE:privateFile,IG_BILLING_ENABLED:'0'});
 assert.deepEqual(await (await fetch(url+'/api/forms?configuration=1')).json(),{billing_mode:'automatic_monthly',due_days:9,environment:'test'},'The website must read the private file without exported shell variables');
 const fileOrder={...order,submission_id:'00000000-0000-4000-8000-000000000009'};assert.equal((await post(fileOrder)).status,202);
 const records=await Promise.all((await readdir(path.join(storage,'test/orders'))).map(async file=>JSON.parse(await readFile(path.join(storage,'test/orders',file),'utf8'))));
 const fileRecord=records.find(record=>record.id===fileOrder.submission_id);assert.equal(fileRecord.price,'price_file');assert.equal(fileRecord.due_days,9);
 const fileSignature='t='+t+',v1='+createHmac('sha256',fileSettings.IG_STRIPE_WEBHOOK_SECRET).update(t+'.'+body).digest('hex');
 assert.equal((await fetch(url+'/api/stripe-webhook',{method:'POST',headers:{'Stripe-Signature':fileSignature},body})).status,200,'Webhook verification must also use the private file');
 await writeFile(privateFile,privateContents.replace('IG_BILLING_ENABLED="1"','IG_BILLING_ENABLED="0"'));
 assert.equal((await (await fetch(url+'/api/forms?configuration=1')).json()).billing_mode,'manual','Changes should apply on the next request without a PHP restart');
 await writeFile(privateFile,'invalid private configuration');
 response=await fetch(url+'/api/forms?configuration=1');assert.equal(response.status,503);assert.ok(!(await response.text()).includes('rk_test_'),'Broken private files must fail safely instead of falling back to other credentials');
 await writeFile(privateFile,privateContents);
 if(process.platform!=='win32'){await chmod(privateFile,0o644);assert.equal((await fetch(url+'/api/forms?configuration=1')).status,503,'Private configuration needs owner-only permissions');await chmod(privateFile,0o600);}
 console.log('Passed: production PHP HTTP queue, server amount/country, duplicate and changed-order handling, consent modes, validation, origin checks, webhook signatures, private errors and disabled billing. No external requests or emails.');
 console.log('Passed: shared private file loading in HTTP and CLI, literal quoted values, owner-only permissions, invalid-file rejection, file precedence and updates without a PHP restart.');
}finally{await stop();assert.equal(path.dirname(storage),tmpdir());assert.ok(path.basename(storage).startsWith('ig-billing-http-'));await rm(storage,{recursive:true,force:true});}
