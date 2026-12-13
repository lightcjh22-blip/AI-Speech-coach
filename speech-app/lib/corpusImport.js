/** Disabled by default. One-use, digest-pinned upload into private persistent storage. */
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { clearAihubCache, resolveAihubDir, readMeta } from './aihubInterview.js';

const digest = value => createHash('sha256').update(value).digest('hex');
const shardName = /^(BM|SM|PS|RND|ICT|ARD|MM)_(NEW|EXPERIENCED)\.jsonl$/;

export function mountCorpusImport(app) {
  const router = express.Router();
  let busy = false;
  router.use(async (req, res, next) => {
    const token = process.env.AIHUB_IMPORT_TOKEN || '';
    const supplied = req.get('x-corpus-import-token') || '';
    if (token.length < 32 || !timingSafeEqual(Buffer.from(digest(token)), Buffer.from(digest(supplied)))) {
      return res.status(404).json({ error:'not found' });
    }
    const target = resolveAihubDir();
    const receipt = path.join(path.dirname(target), `.corpus-import-${digest(token)}.json`);
    if (await fs.access(receipt).then(()=>true,()=>false)) return res.status(410).json({error:'import completed'});
    req.corpusImport = { target, receipt, stage: path.join(path.dirname(target), `.corpus-staging-${digest(token).slice(0,16)}`) };
    next();
  });
  router.post('/:name', express.raw({type:'application/octet-stream',limit:'10mb'}), async(req,res) => {
    if(busy) return res.status(409).json({error:'import busy'});
    busy = true;
    try {
      const manifest = JSON.parse(process.env.AIHUB_IMPORT_MANIFEST || '{}');
      const expected = manifest.files || {};
      const names = Object.keys(expected);
      if(names.length !== 14 || names.some(name=>!shardName.test(name))) throw new Error('invalid manifest');
      const {stage,target,receipt} = req.corpusImport;
      await fs.mkdir(path.join(stage,'shards'),{recursive:true});
      if(req.params.name === 'complete') {
        let total = 0;
        for(const name of names) {
          const data = await fs.readFile(path.join(stage,'shards',name));
          if(digest(data) !== expected[name].sha256) throw new Error('digest mismatch');
          total += expected[name].count;
        }
        if(total !== manifest.valid) throw new Error('count mismatch');
        const meta = {ready:true,corpus:'aihub:71592',valid:total,builtAt:manifest.builtAt,
          importedAt:new Date().toISOString(),byOccupation:manifest.byOccupation};
        await fs.writeFile(path.join(stage,'meta.json'),JSON.stringify(meta));
        // Refuse to overwrite an existing corpus; an upgrade needs a separate explicit migration.
        if(await fs.access(target).then(()=>true,()=>false)) throw new Error('target already exists');
        await fs.rename(stage,target);
        await fs.writeFile(receipt,JSON.stringify({valid:total,completedAt:meta.importedAt}));
        clearAihubCache();
        return res.json({ok:true,meta:await readMeta(target)});
      }
      const name = req.params.name;
      if(!shardName.test(name) || !expected[name]) return res.status(400).json({error:'invalid shard'});
      if(!Buffer.isBuffer(req.body)) throw new Error('missing body');
      const data = gunzipSync(req.body,{maxOutputLength:64*1024*1024});
      if(digest(data) !== expected[name].sha256) throw new Error('digest mismatch');
      const lines = data.toString('utf8').split('\n').filter(line=>line.trim());
      if(lines.length !== expected[name].count) throw new Error('count mismatch');
      const [occupation, experience] = name.replace('.jsonl','').split('_');
      for(const line of lines) {
        const row = JSON.parse(line);
        if(!row.id || !row.question || !row.answer || row.occupation !== occupation || row.experience !== experience) throw new Error('invalid row');
      }
      const temporary = path.join(stage,'shards',`${name}.tmp`);
      await fs.writeFile(temporary,data);
      await fs.rename(temporary,path.join(stage,'shards',name));
      return res.json({ok:true,name,count:lines.length});
    } catch {
      return res.status(400).json({error:'corpus import validation failed'});
    } finally { busy=false; }
  });
  app.use('/api/admin/corpus-import',router);
}
