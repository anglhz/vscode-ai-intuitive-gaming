import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const worker=(await import('data:text/javascript;base64,'+Buffer.from(await readFile('dist/server/index.js')).toString('base64'))).default;
const base='https://intuitive-gaming.com';
const routes=['/','/contact','/cod1-server-hosting','/coduo-server-hosting','/cod2-server-hosting','/cod4-server-hosting'];
const titles=new Set(),descriptions=new Set();
for(const route of routes){
 const response=await worker.fetch(new Request(base+route));assert.equal(response.status,200);assert.equal(response.headers.get('X-Robots-Tag'),null);
 const html=await response.text();assert.equal((html.match(/<h1[ >]/g)||[]).length,1);
 assert.equal((html.match(/rel="canonical"/g)||[]).length,1);assert.ok(html.includes(`rel="canonical" href="${base+route}"`));
 const title=html.match(/<title>(.*?)<\/title>/s)[1],description=html.match(/name="description" content="([^"]+)"/)[1];assert.ok(!titles.has(title));titles.add(title);assert.ok(!descriptions.has(description));descriptions.add(description);
 const graph=JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);assert.equal(graph['@context'],'https://schema.org');assert.ok(graph['@graph'].some(x=>x['@type']==='Organization'));
 if(route.includes('server-hosting'))assert.equal(graph['@graph'].find(x=>x['@type']==='Service').offers.price,'3.00');
 for(const match of html.matchAll(/(?:src|href)="(\/[^"#?]*)"/g)){const r=await worker.fetch(new Request(base+match[1]));assert.ok([200,301].includes(r.status),match[1]);}
}
const robots=await worker.fetch(new Request(base+'/robots.txt'));assert.match(robots.headers.get('Content-Type'),/text\/plain/);const rules=await robots.text();assert.ok(rules.includes('Allow: /'));assert.ok(!rules.includes('Disallow: /\n'));assert.ok(rules.includes('Sitemap: '+base+'/sitemap.xml'));
const sitemap=await worker.fetch(new Request(base+'/sitemap.xml'));assert.match(sitemap.headers.get('Content-Type'),/application\/xml/);const xml=await sitemap.text();for(const route of routes)assert.ok(xml.includes('<loc>'+base+route+'</loc>'));assert.ok(!xml.includes('<loc>'+base+'/order'));
const order=await worker.fetch(new Request(base+'/order?game=uo&slots=32'));assert.match(order.headers.get('X-Robots-Tag'),/noindex/);assert.ok((await order.text()).includes('name="robots" content="noindex, follow"'));
const preview=await worker.fetch(new Request('https://preview.example/contact'));assert.match(preview.headers.get('X-Robots-Tag'),/noindex/);assert.equal(await (await worker.fetch(new Request('https://preview.example/robots.txt'))).text(),'User-agent: *\nDisallow: /\n');
for(const route of ['/contact.html','/contact/','/cod4-server-hosting.html','/cod4-server-hosting/']){const response=await worker.fetch(new Request(base+route+'?test=1'));assert.equal(response.status,301);assert.ok(response.headers.get('Location').endsWith('?test=1'));}
const www=await worker.fetch(new Request('https://www.intuitive-gaming.com/contact'));assert.equal(www.status,301);assert.equal(www.headers.get('Location'),base+'/contact');
const http=await worker.fetch(new Request('http://intuitive-gaming.com/'));assert.equal(http.status,301);assert.equal(http.headers.get('Location'),base+'/');
assert.equal((await worker.fetch(new Request(base+'/does-not-exist'))).status,404);
assert.equal((await worker.fetch(new Request(base+'/contact',{method:'HEAD'}))).body,null);
console.log('Passed: six crawlable pages, unique metadata, canonical URLs, JSON-LD, sitemap and robot MIME types, internal links, alias/HTTPS redirects, checkout and preview exclusions, real 404s.');
