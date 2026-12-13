/** Local-only fixture viewer. Never imported by production routes. No real voices or API keys. */
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { personas } from './personalized-fixtures.js';
process.env.SESSION_SECRET = randomBytes(32).toString('hex');
process.env.SPEECH_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(),'speech-preview-'));
for (const key of ['OPENAI_API_KEY','ELEVENLABS_API_KEY','ETRI_ACCESS_KEY']) delete process.env[key];
const { app } = await import('../server.js');
const { upsertUser, appendTake } = await import('../lib/store.js');
const { createSession, SESSION_COOKIE } = await import('../lib/session.js');
for (const [id,rows] of Object.entries({0:[],...personas})) {
  await upsertUser(`preview_${id}`,{age:'25',job:'서비스직',jobTitle:'서비스직',situation:'면접',practiceMode:id==='F'?'free':'read'});
  for(const take of rows) await appendTake(`preview_${id}`,take);
}
http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  const fixture=url.pathname.match(/^\/preview\/([A-G0])$/)?.[1];
  if(fixture){res.writeHead(302,{'Set-Cookie':`${SESSION_COOKIE}=${createSession(`preview_${fixture}`)}; HttpOnly; SameSite=Lax; Path=/`,Location:`/?fixture=${fixture}`});res.end();return;}
  if(url.pathname==='/app.js'){
    let source=await fs.readFile(new URL('../public/app.js',import.meta.url),'utf8');
    source=source.replace(/\}\)\(\);\s*$/, `
      const fixtureKey = new URLSearchParams(location.search).get('fixture');
      if (fixtureKey) {
        document.getElementById('opening').remove();
        profile = {age:'25',job:'서비스직',jobTitle:'서비스직',situation:'면접',practiceMode:fixtureKey==='F'?'free':'read'};
        startChat().then(() => { showSpeakingProfile(); });
        document.title = '고정 데이터 미리보기 · 말결';
        const label = document.createElement('p'); label.textContent = '고정 테스트 데이터 · 실제 음성 분석 아님'; label.style.cssText='margin:0;padding:4px;font-size:11px;background:#f4e6b9;color:#183d32'; document.querySelector('.chat-header__brand-wrap').append(label);
      }
    })();`);
    res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});res.end(source);return;
  }
  if(url.pathname==='/opening.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end('');return;}
  app(req,res);
}).listen(Number(process.env.PREVIEW_PORT || 8788),'127.0.0.1',()=>console.log(`Fixture preview: http://127.0.0.1:${process.env.PREVIEW_PORT || 8788}/preview/B`));
