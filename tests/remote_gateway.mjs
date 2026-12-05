import assert from 'node:assert/strict';import http from 'node:http';import path from 'node:path';import fs from 'node:fs/promises';import {createRemoteGateway} from '../local_video_pipeline/remote_gateway.mjs';
const folder=path.join(process.cwd(),'work','gateway-test-'+Date.now()),upstream=http.createServer((req,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify({path:req.url,host:req.headers.host,origin:req.headers.origin,range:req.headers.range,secret:'fixture-only'}));});await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
const target='http://127.0.0.1:'+upstream.address().port,{server,access}=createRemoteGateway({folder,upstream:target});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port,headers={host:'phone.example',origin:'https://phone.example'};
const request=(url,options={})=>new Promise((resolve,reject)=>{const data=options.body?.toString(),req=http.request(base+url,{method:options.method||'GET',agent:false,headers:{...headers,...(data?{'content-type':'application/x-www-form-urlencoded','content-length':Buffer.byteLength(data)}:{}),...options.headers}},res=>{let text='';res.on('data',d=>text+=d);res.on('end',()=>resolve({status:res.statusCode,headers:new Headers(Object.entries(res.headers).map(([k,v])=>[k,String(v)])),text:async()=>text,json:async()=>JSON.parse(text)}));});req.on('error',reject);if(data)req.write(data);req.end();});

try{
 let r=await request('/api/state');assert.equal(r.status,401);r=await request('/media/preview/private.mp4');assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/auth/login');
 const pair=await access.issuePairing();r=await request('/auth/setup?code=wrong');assert.equal(r.status,403);r=await request('/auth/setup?code='+pair.code);assert.equal(r.status,200);assert((await r.text()).includes('Set your dashboard password'));assert.equal(r.headers.get('referrer-policy'),'same-origin');
 r=await request('/auth/setup',{method:'POST',headers:{origin:'null'},body:new URLSearchParams({code:pair.code,password:'123456',confirm:'123456'})});assert.equal(r.status,403);
 r=await request('/auth/setup',{method:'POST',body:new URLSearchParams({code:pair.code,password:'12345',confirm:'12345'})});assert.equal(r.status,400);
 const password='123456',body=new URLSearchParams({code:pair.code,password,confirm:password});r=await request('/auth/setup',{method:'POST',body});assert.equal(r.status,303);const cookie=r.headers.get('set-cookie').split(';')[0];assert(r.headers.get('set-cookie').includes('HttpOnly'));assert(r.headers.get('set-cookie').includes('Secure'));assert(r.headers.get('set-cookie').includes('SameSite=Strict'));
 const stored=await fs.readFile(access.file,'utf8');assert(!stored.includes(password));assert(!stored.includes(pair.code));assert((await access.status()).passwordConfigured);
 await fs.writeFile(path.join(folder,'remote-access.json'),JSON.stringify({url:'https://phone.example',status:'online'}));
 const state='a'.repeat(43),returnUrl='/oauth/facebook/return?state='+state+'&code=test-code';
 r=await request(returnUrl);assert.equal(r.status,303);assert.equal(r.headers.get('location'),target+'/oauth/facebook/callback?state='+state+'&code=test-code');assert.equal(r.headers.get('referrer-policy'),'no-referrer');assert.equal(r.headers.get('set-cookie'),null);
 r=await request('/api/state');assert.equal(r.status,401);
 r=await request(returnUrl,{headers:{host:'wrong.example'}});assert.equal(r.status,400);
 r=await request(returnUrl+'&redirect_uri=https://evil.example');assert.equal(r.status,400);
 r=await request('/oauth/facebook/return?code=test-code');assert.equal(r.status,400);
 r=await request(returnUrl,{method:'POST'});assert.equal(r.status,400);
 console.log('PASS: HTTPS Meta return only redirects to fixed loopback; rejects wrong host, missing state, extra redirect and POST; dashboard remains protected.');
 r=await request('/auth/setup',{method:'POST',body});assert.equal(r.status,403);
 r=await request('/auth/setup?code='+pair.code);assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/auth/login');
 r=await request('/auth/setup?code='+pair.code,{headers:{cookie}});assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/');
 const restarted=createRemoteGateway({folder,upstream:target});await new Promise(resolve=>restarted.server.listen(0,'127.0.0.1',resolve));try{const page=await fetch('http://127.0.0.1:'+restarted.server.address().port+'/auth/login');assert((await page.text()).includes('autocomplete="current-password"'));assert((await restarted.access.status()).passwordConfigured);}finally{await new Promise(resolve=>restarted.server.close(resolve));}
 r=await request('/\\evil.example/secret',{headers:{cookie}});assert.equal(r.status,400);
 r=await request('/api/state',{headers:{cookie}});assert.equal(r.status,200);assert.equal((await r.json()).host,new URL(target).host);
 r=await request('/job.html?id=fixture',{headers:{cookie}});assert.equal(r.headers.get('x-frame-options'),'SAMEORIGIN');assert.equal(r.headers.get('content-security-policy'),"frame-ancestors 'self'");r=await request('/',{headers:{cookie}});assert.equal(r.headers.get('x-frame-options'),'DENY');
 r=await request('/api/state',{method:'POST',headers:{cookie,origin:'https://evil.example'},body:'{}'});assert.equal(r.status,403);
 r=await request('/api/state',{method:'POST',headers:{cookie},body:'{}'});assert.equal(r.status,200);assert.equal((await r.json()).origin,target);
 r=await request('/api/studio/remote/pair',{method:'POST',headers:{cookie},body:'{}'});assert.equal(r.status,403);
 r=await request('/media/video.mp4',{headers:{cookie,range:'bytes=0-99'}});assert.equal((await r.json()).range,'bytes=0-99');
 r=await request('/auth/logout',{method:'POST',headers:{cookie}});assert.equal(r.status,303);r=await request('/api/state',{headers:{cookie}});assert.equal(r.status,401);
 for(let i=0;i<6;i++)r=await request('/auth/login',{method:'POST',headers:{'cf-connecting-ip':'fixture-ip'},body:new URLSearchParams({password:'incorrect'})});assert.equal(r.status,429);
 console.log('PASS: private login gate, one-time pairing, hashed password, secure cookies, CSRF protection, local-only reconfiguration, media ranges, logout and login throttling. No public tunnel opened.');
}finally{await new Promise(r=>server.close(r));await new Promise(r=>upstream.close(r));}
