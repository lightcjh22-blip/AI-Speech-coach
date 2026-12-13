import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {mountCorpusImport} from '../lib/corpusImport.js';

test('corpus upload authenticates, validates pinned data and locks after atomic completion',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'corpus-import-test-'));
  const previous={...process.env};
  process.env.AIHUB_INTERVIEW_DIR=path.join(root,'corpus');
  const token=randomBytes(32).toString('hex'); process.env.AIHUB_IMPORT_TOKEN=token;
  const files={},payloads={};
  for(const occupation of ['BM','SM','PS','RND','ICT','ARD','MM']) for(const experience of ['NEW','EXPERIENCED']){
    const name=`${occupation}_${experience}.jsonl`;
    const data=Buffer.from(JSON.stringify({id:name,occupation,experience,question:'수리 업무를 어떻게 하시겠습니까?',answer:'상태를 확인하겠습니다.'})+'\n');
    files[name]={sha256:createHash('sha256').update(data).digest('hex'),count:1};payloads[name]=gzipSync(data);
  }
  process.env.AIHUB_IMPORT_MANIFEST=JSON.stringify({files,valid:14});
  const app=express();mountCorpusImport(app);const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const base=`http://127.0.0.1:${server.address().port}/api/admin/corpus-import/`;
  const post=(name,body,secret=token)=>fetch(base+name,{method:'POST',headers:{'content-type':'application/octet-stream','x-corpus-import-token':secret},body});
  try{
    assert.equal((await post('BM_NEW.jsonl',payloads['BM_NEW.jsonl'],'wrong')).status,404);
    assert.equal((await post('BM_NEW.jsonl',gzipSync('tampered'))).status,400);
    assert.equal((await post('complete',Buffer.alloc(0))).status,400);
    await assert.rejects(fs.access(path.join(root,'corpus','meta.json')));
    for(const [name,body] of Object.entries(payloads)) assert.equal((await post(name,body)).status,200);
    const completed=await post('complete',Buffer.alloc(0)); assert.equal(completed.status,200);
    assert.equal((await completed.json()).meta.valid,14);
    assert.equal((await post('BM_NEW.jsonl',payloads['BM_NEW.jsonl'])).status,410);
  }finally{
    await new Promise(resolve=>server.close(resolve));
    for(const key of ['AIHUB_INTERVIEW_DIR','AIHUB_IMPORT_TOKEN','AIHUB_IMPORT_MANIFEST']){
      if(previous[key]===undefined) delete process.env[key]; else process.env[key]=previous[key];
    }
    await fs.rm(root,{recursive:true,force:true});
  }
});
