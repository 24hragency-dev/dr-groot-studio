import {ENV_FILE as APP_ENV} from './runtime_config.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readJson} from './studio_store.mjs';

export function createTelegramConnection(folder){
  let cached=null,pending=null;
  async function inspect(){
    let heartbeat=null;try{heartbeat=(await fs.stat(path.join(folder,'standalone-heartbeat.txt'))).mtime.toISOString();}catch{}
    const workerOnline=!!heartbeat&&Date.now()-Date.parse(heartbeat)<90000;
    const envFile=APP_ENV;
    let env='';try{env=await fs.readFile(envFile,'utf8');}catch{}
    if(!/^TELEGRAM_BOT_TOKEN=\s*\S+/m.test(env))return {configured:false,connected:false,workerOnline,heartbeat,botName:null,botUsername:null,connectUrl:null,error:'Telegram bot token is not configured. Run Setup Studio.cmd and enter your own bot token and Telegram user ID.'};
    const id=randomUUID(),requestFile=path.join(folder,`.telegram-status-${id}.json`),responseFile=path.join(folder,`.telegram-status-${id}.response.json`);
    try{
      await fs.writeFile(requestFile,JSON.stringify({operation:'getMe',body:{}}));
      await new Promise((resolve,reject)=>{
        const child=spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(folder,'telegram_bridge.ps1'),'-RequestPath',requestFile,'-ResponsePath',responseFile],{windowsHide:true});
        child.stdout.resume();child.stderr.resume();const timer=setTimeout(()=>{child.kill();reject(new Error('Telegram status check timed out'));},15000);
        child.on('error',()=>{clearTimeout(timer);reject(new Error('Cannot run the local Telegram connection check'));});child.on('close',code=>{clearTimeout(timer);code===0?resolve():reject(new Error('Telegram could not be reached'));});
      });
      const result=JSON.parse(await fs.readFile(responseFile,'utf8'));if(!result.ok||!result.result?.is_bot)throw new Error('Telegram rejected the configured bot token');
      const username=result.result.username;
      return {configured:true,connected:workerOnline,botReachable:true,workerOnline,heartbeat,botName:result.result.first_name,botUsername:username,connectUrl:username?`https://t.me/${username}?start=dashboard`:null,error:workerOnline?null:'Bot verified, but the local video worker is offline. Its watchdog will attempt a restart.'};
    }catch(e){return {configured:true,connected:false,botReachable:false,workerOnline,heartbeat,botName:null,botUsername:cached?.value?.botUsername||null,connectUrl:cached?.value?.connectUrl||null,error:e.message};}
    finally{await fs.rm(requestFile,{force:true}).catch(()=>{});await fs.rm(responseFile,{force:true}).catch(()=>{});}
  }
  return {status:async()=>{let base;if(cached&&Date.now()-cached.at<15000)base=cached.value;else{if(!pending)pending=inspect().then(value=>{cached={at:Date.now(),value};return value;}).finally(()=>pending=null);base=await pending;}const transport=await readJson(path.join(folder,'telegram-health.json'),{});return {...base,connected:base.connected&&transport.state!=='offline'&&transport.state!=='reconnecting',connectionState:!base.configured?'not_configured':!base.workerOnline?'offline':transport.state||'checking',transport};}};
}
