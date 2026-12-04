import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export const ROOT=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let saved={};const configFile=process.env.STUDIO_CONFIG_FILE||path.join(ROOT,'studio.config.json');
if(fs.existsSync(configFile))saved=JSON.parse(fs.readFileSync(configFile,'utf8').replace(/^\uFEFF/,''));
const local=process.env.LOCALAPPDATA||path.join(process.env.USERPROFILE||ROOT,'AppData','Local');
const dub=path.join(local,'Dub Studio');
export const config={dubStudio:path.join(dub,'Dub-Studio.exe'),ffmpeg:path.join(dub,'tools','ffmpeg','ffmpeg.exe'),ffprobe:path.join(dub,'tools','ffmpeg','ffprobe.exe'),ytdlp:path.join(dub,'tools','yt-dlp','yt-dlp.exe'),python:'python',textModel:'qwen3:8b',visionModel:'qwen3-vl:8b-instruct-q4_K_M',...saved};
export const ENV_FILE=path.join(ROOT,'config','telegram.env');
export const PYTHON=config.python;
process.env.STUDIO_PYTHON ||= config.python;

process.env.STUDIO_FFMPEG ||= config.ffmpeg;
