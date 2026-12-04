import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomBytes,createHash} from 'node:crypto';
import {mutateJson,readJson} from './studio_store.mjs';

export const PROVIDERS={
  youtube:{name:'YouTube / Shorts',portal:'https://console.cloud.google.com/apis/credentials',docs:'https://developers.google.com/youtube/v3/guides/auth/installed-apps',scope:'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',note:'Create a Desktop OAuth client, enable YouTube Data API v3, and add your Google account as a test user if the app is in testing.'},
  tiktok:{name:'TikTok',portal:'https://developers.tiktok.com/',docs:'https://developers.tiktok.com/docs/en/login-kit-desktop',scope:'user.info.basic,video.upload,video.publish',note:'Create a Desktop app with Login Kit and Content Posting API. Register the callback below. TikTok approval/audit controls public posting access.'},
  facebook:{name:'Facebook Page',portal:'https://developers.facebook.com/apps/',docs:'https://developers.facebook.com/documentation/video-api/guides/reels-publishing',scope:'pages_show_list,pages_read_engagement,pages_manage_posts',note:'Create a Meta app with Facebook Login and Page publishing permissions. Register the callback below. Select a Facebook Page after signing in; personal profiles are not supported.'}
};

export function createVault(folder,helper=path.join(folder,'social_vault.ps1')){
  const file=path.join(folder,'social-accounts.enc');
  const crypt=(mode,input)=>new Promise((resolve,reject)=>{
    const child=spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',helper,'-Mode',mode],{windowsHide:true});
    let out='';child.stdout.setEncoding('utf8');child.stdout.on('data',d=>out+=d);child.stderr.resume();child.on('error',()=>reject(new Error('Windows account encryption is unavailable')));child.on('close',code=>code===0?resolve(out):reject(new Error('Cannot open the encrypted account vault with this Windows user')));child.stdin.end(input);
  });
  let serial=Promise.resolve();
  const read=async()=>{let encrypted;try{encrypted=await fs.readFile(file,'utf8');}catch(e){if(e.code==='ENOENT')return {apps:{},accounts:{}};throw e;}return JSON.parse(await crypt('unprotect',encrypted));};
  const update=fn=>{const action=serial.then(()=>mutateJson(file+'.guard',{},async()=>{const data=await read();const result=await fn(data);const temp=file+'.'+randomBytes(8).toString('hex')+'.tmp';await fs.writeFile(temp,await crypt('protect',JSON.stringify(data)),{mode:0o600});await fs.rename(temp,file);return result;}));serial=action.catch(()=>{});return action;};
  return {read,update};
}

export function createSocialAccounts({folder,port=8788,vault=createVault(folder),fetchImpl=fetch}){
  const base=`http://127.0.0.1:${port}`,pending=new Map();
  const reply=(res,data,status=200)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store','referrer-policy':'no-referrer'});res.end(JSON.stringify(data));};
  const callback=async id=>{
    if(id==='facebook'){
      const remote=await readJson(path.join(folder,'remote-access.json'),{});
      if(remote.status==='online'&&remote.url){const url=new URL(remote.url);if(url.protocol==='https:'&&!url.username&&!url.password)return url.origin+'/oauth/facebook/return';}
    }
    return `${base}/oauth/${id}/callback`;
  };
  const request=async(url,options={})=>{const r=await fetchImpl(url,{signal:AbortSignal.timeout(30000),...options});const data=await r.json();if(!r.ok||data.error&&data.error.code!=='ok')throw new Error(data.error_description||data.error?.message||data.message||'The platform rejected this connection');return data;};
  const form=(url,body)=>request(url,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(body)});
  const safeAccount=a=>a?{connected:true,name:a.name||'Authorized account',connectedAt:a.connectedAt,expiresAt:a.expiresAt,scopes:a.scopes,pageId:a.pageId||null,pages:(a.pages||[]).map(p=>({id:p.id,name:p.name})),needsPage:!!a.pages&&!a.pageId}:null;
  async function summary(){const data=await vault.read();return {accounts:await Promise.all(Object.entries(PROVIDERS).map(async([id,p])=>({id,...p,callback:await callback(id),configured:!!data.apps?.[id]?.clientId,clientId:data.apps?.[id]?.clientId||'',hasSecret:!!data.apps?.[id]?.clientSecret,account:safeAccount(data.accounts?.[id])}))),storage:'Encrypted for your Windows user. Passwords are never requested.',setupOnPc:true};}
  const jsonBody=async req=>{let text='';for await(const chunk of req){text+=chunk;if(text.length>32768)throw new Error('Request is too large');}return JSON.parse(text||'{}');};
  async function identify(id,token){
    if(id==='youtube'){const result=await request('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',{headers:{authorization:'Bearer '+token}});return {name:result.items?.[0]?.snippet?.title||'YouTube account',channelId:result.items?.[0]?.id};}
    if(id==='tiktok'){const result=await request('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name',{headers:{authorization:'Bearer '+token}});return {name:result.data?.user?.display_name||'TikTok account',openId:result.data?.user?.open_id};}
    const result=await request('https://graph.facebook.com/v27.0/me/accounts?fields=id,name,access_token,tasks',{headers:{authorization:'Bearer '+token}});
    return {name:'Facebook — select a Page',pages:(result.data||[]).filter(p=>(p.tasks||[]).some(t=>['CREATE_CONTENT','MANAGE','PROFILE_PLUS_CREATE_CONTENT','PROFILE_PLUS_FULL_CONTROL'].includes(t))).map(p=>({id:p.id,name:p.name,accessToken:p.access_token}))};
  }
  async function handle(req,res,u){
    if(!u.pathname.startsWith('/api/social')&&!u.pathname.startsWith('/oauth/'))return false;
    try{
      if(!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host))throw new Error('Open account settings on the local PC');
      if(req.method==='POST'&&(![base,`http://localhost:${port}`].includes(req.headers.origin)||req.headers['x-editor-request']!=='1')){reply(res,{error:'Account settings require a request from this dashboard'},403);return true;}
      if(u.pathname==='/api/social/status'&&req.method==='GET'){reply(res,await summary());return true;}
      const match=u.pathname.match(/^\/api\/social\/(youtube|tiktok|facebook)\/(config|connect|disconnect|page)$/);
      if(match&&req.method==='POST'){
        const [,id,action]=match;const body=await jsonBody(req);
        if(action==='config'){
          let clientId=String(body.clientId||'').trim(),clientSecret=String(body.clientSecret||'').trim();
          if(body.googleJson&&id==='youtube'){const config=typeof body.googleJson==='string'?JSON.parse(body.googleJson):body.googleJson;const app=config.installed||config.web;if(!app)throw new Error('Choose a Google OAuth client JSON file');clientId=app.client_id;clientSecret=app.client_secret||'';}
          if(!clientId||clientId.length>512||clientSecret.length>2048)throw new Error('Enter a valid app Client ID / Client Key');
          await vault.update(data=>{data.apps??={};data.accounts??={};const prev=data.apps[id];if(prev?.clientId&&prev.clientId!==clientId)delete data.accounts[id];data.apps[id]={clientId,clientSecret:clientSecret||(prev?.clientId===clientId?prev.clientSecret:'')||''};});reply(res,{ok:true});return true;
        }
        if(action==='disconnect'){await vault.update(data=>{delete data.accounts?.[id];});reply(res,{ok:true,note:'Local authorization removed. Revoke the app in platform settings to remove its permission there too.'});return true;}
        if(action==='page'){await vault.update(data=>{const a=data.accounts?.facebook;const page=a?.pages?.find(p=>p.id===String(body.pageId));if(!page)throw new Error('Select a Page returned by Facebook');a.pageId=page.id;a.name=page.name;a.pageAccessToken=page.accessToken;});reply(res,{ok:true});return true;}
        const data=await vault.read(),app=data.apps?.[id];if(!app?.clientId||(id!=='youtube'&&!app.clientSecret))throw new Error('Save this platform’s developer app credentials first');
        for(const [key,value]of pending)if(value.expires<Date.now())pending.delete(key);
        const state=randomBytes(32).toString('base64url'),browser=randomBytes(32).toString('base64url'),verifier=randomBytes(48).toString('base64url');
        const commentScope=id==='youtube'?'https://www.googleapis.com/auth/youtube.force-ssl':id==='facebook'?'pages_manage_engagement,pages_read_user_content,instagram_basic,instagram_manage_comments':'';
        const requestedScope=PROVIDERS[id].scope+(body.purpose==='comments'&&commentScope?(id==='youtube'?' ':',')+commentScope:'');
        const redirectUri=await callback(id);
        pending.set(state,{id,browser,verifier,app:{...app},redirectUri,requestedScope,commentAccess:body.purpose==='comments',expires:Date.now()+600000});
        res.setHeader('set-cookie',`editor_oauth_${id}=${browser}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`);
        const auth=new URL(id==='youtube'?'https://accounts.google.com/o/oauth2/v2/auth':id==='tiktok'?'https://www.tiktok.com/v2/auth/authorize/':'https://www.facebook.com/v27.0/dialog/oauth');
        auth.searchParams.set(id==='tiktok'?'client_key':'client_id',app.clientId);auth.searchParams.set('redirect_uri',redirectUri);auth.searchParams.set('response_type','code');auth.searchParams.set('scope',requestedScope);auth.searchParams.set('state',state);
        if(id!=='facebook'){auth.searchParams.set('code_challenge',createHash('sha256').update(verifier).digest(id==='tiktok'?'hex':'base64url'));auth.searchParams.set('code_challenge_method','S256');}
        if(id==='youtube'){auth.searchParams.set('access_type','offline');auth.searchParams.set('prompt','consent');}
        reply(res,{url:auth.href});return true;
      }
      const returned=u.pathname.match(/^\/oauth\/(youtube|tiktok|facebook)\/callback$/);
      if(returned&&req.method==='GET'){
        const id=returned[1],state=u.searchParams.get('state'),session=pending.get(state);
        const cookie=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(`editor_oauth_${id}=`))?.split('=')[1];
        if(!session||session.id!==id||session.expires<Date.now()||cookie!==session.browser)throw new Error('Sign-in expired or did not start in this browser. Return to account settings and connect again');
        pending.delete(state);if(u.searchParams.get('error'))throw new Error('Sign-in was cancelled or permission was not granted');
        const code=u.searchParams.get('code');if(!code)throw new Error('The platform did not return an authorization code');
        const common={code,redirect_uri:session.redirectUri,client_secret:session.app.clientSecret};let token;
        if(id==='youtube')token=await form('https://oauth2.googleapis.com/token',{...common,client_id:session.app.clientId,grant_type:'authorization_code',code_verifier:session.verifier});
        else if(id==='tiktok')token=await form('https://open.tiktokapis.com/v2/oauth/token/',{...common,client_key:session.app.clientId,grant_type:'authorization_code',code_verifier:session.verifier});
        else token=await form('https://graph.facebook.com/v27.0/oauth/access_token',{...common,client_id:session.app.clientId});
        if(!token.access_token)throw new Error('Authorization did not return an access token');
        const identity=await identify(id,token.access_token);
        let grantedScopes=token.scope||session.requestedScope||PROVIDERS[id].scope;
        if(id==='youtube'&&session.commentAccess)grantedScopes=token.scope||'';
        if(id==='facebook'&&session.commentAccess){const permissions=await request('https://graph.facebook.com/v27.0/me/permissions',{headers:{authorization:'Bearer '+token.access_token}});grantedScopes=(permissions.data||[]).filter(p=>p.status==='granted').map(p=>p.permission).join(',');}
        await vault.update(data=>{data.accounts??={};data.accounts[id]={...identity,accessToken:token.access_token,refreshToken:token.refresh_token||'',expiresAt:token.expires_in?new Date(Date.now()+Number(token.expires_in)*1000).toISOString():null,scopes:grantedScopes,connectedAt:new Date().toISOString()};});
        res.writeHead(303,{location:'/accounts.html?connected='+id,'cache-control':'no-store','referrer-policy':'no-referrer','set-cookie':`editor_oauth_${id}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`});res.end();return true;
      }
      reply(res,{error:'Account route not found'},404);return true;
    }catch(e){reply(res,{error:String(e.message||'Account connection failed').slice(0,350)},400);return true;}
  }
  return {handle,summary};
}
