import {readFile,writeFile,mkdir,rm,readdir} from 'node:fs/promises';
import path from 'node:path';
const root=process.cwd(),assets={};
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.xml':'application/xml; charset=utf-8','.txt':'text/plain; charset=utf-8'};
async function scan(dir){for(const entry of await readdir(path.join(root,'public',dir),{withFileTypes:true})){const rel=path.posix.join(dir,entry.name);if(entry.isDirectory())await scan(rel);else if(path.extname(rel).toLowerCase()!=='.php')assets['/'+rel]={type:types[path.extname(rel)]||'application/octet-stream',data:(await readFile(path.join(root,'public',rel))).toString('base64')};}}
await scan('');
const manifest=JSON.parse(await readFile('.openai/hosting.json','utf8'));delete manifest.static;await writeFile('.openai/hosting.json',JSON.stringify(manifest,null,2)+'\n');
await rm('dist',{recursive:true,force:true});await mkdir('dist/server',{recursive:true});await mkdir('dist/.openai',{recursive:true});
const pages={'/':'/index.html','/contact':'/contact.html','/order':'/order.html'};
for(const slug of ['cod1-server-hosting','coduo-server-hosting','cod2-server-hosting','cod4-server-hosting'])pages['/'+slug]='/'+slug+'.html';
const serve=`const ASSETS=${JSON.stringify(assets)};\nconst PAGE_ROUTES=${JSON.stringify(pages)};\nfunction serveAsset(pathname,request){
 if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405});
 const url=new URL(request.url),preview=url.hostname!=='intuitive-gaming.com';
 const alias=Object.entries(PAGE_ROUTES).find(([route,file])=>pathname===file||(route!=='/'&&pathname===route+'/'));
 if(alias){url.pathname=alias[0];return Response.redirect(url.href,301);}
 const headers={'Cache-Control':'public, max-age=0, must-revalidate','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'};
 if(preview||pathname==='/order')headers['X-Robots-Tag']='noindex, follow';
 if(pathname==='/robots.txt'&&preview)return new Response(request.method==='HEAD'?null:'User-agent: *\\nDisallow: /\\n',{headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
 const asset=ASSETS[PAGE_ROUTES[pathname]||pathname];
 if(!asset)return new Response(request.method==='HEAD'?null:'Page not found. Visit / to return to game server hosting.',{status:404,headers:{...headers,'Content-Type':'text/plain; charset=utf-8','X-Robots-Tag':'noindex'}});
 const bytes=Uint8Array.from(atob(asset.data),c=>c.charCodeAt(0));
 return new Response(request.method==='HEAD'?null:bytes,{headers:{...headers,'Content-Type':asset.type}});
}\n`;
await writeFile('dist/server/index.js',serve+await readFile('worker/index.js','utf8'));await writeFile('dist/.openai/hosting.json',JSON.stringify(manifest,null,2));console.log('Built website, SEO routes, crawler files, and form delivery endpoint.');
