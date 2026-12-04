import {fileURLToPath} from 'node:url';import path from 'node:path';import {createReleaseUpdates} from './local_video_pipeline/release_updates.mjs';
const root=path.dirname(fileURLToPath(import.meta.url)),updates=createReleaseUpdates({root});
try{const result=process.argv.includes('--download')?await updates.download():await updates.check();console.log(JSON.stringify(result,null,2));if(result.staged)console.log('Verified update ready. Run Apply Staged Update.cmd and select work\\updates\\'+result.staged.id);}catch(e){console.error(e.message);process.exitCode=1;}
