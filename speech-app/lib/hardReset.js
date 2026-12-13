import fs from 'node:fs/promises';
import path from 'node:path';
import {getUser,deleteUserData} from './store.js';
import {clearListenerCache} from './geminiAudio.js';
import {clearUserQueues} from './scriptQueue.js';
import {isOwnedMediaFilename} from './session.js';
import {resolveDataDir} from './dataDir.js';

// Call only after acquiring the user's reset lock and draining active requests.
export async function hardResetUser(userId) {
  const user=await getUser(userId),root=resolveDataDir();
  const dirs=Object.fromEntries(['wav','takes','clips','tts'].map(k=>[k,path.resolve(root,k)]));
  const files=new Set();
  const add=(file,dir)=>{if(file&&path.dirname(path.resolve(file))===dir)files.add(path.resolve(file));};
  for(const take of [...(user?.takes||[]),...(user?.turns||[])]) {
    add(take.wavPath,dirs.wav);
    if(typeof take.id==='string'&&/^take_[a-zA-Z0-9_-]+$/.test(take.id)){
      const ext=/^\.[a-zA-Z0-9]+$/.test(take.originalExt||'')?take.originalExt:'';
      add(path.join(dirs.takes,`${take.id}_orig${ext}`),dirs.takes);
    }
    for(const clip of take.clips||[])add(path.join(dirs.clips,path.basename(clip.url||'')),dirs.clips);
  }
  for(const [kind,prefix] of [['tts','ref'],['clips','clip']]) {
    let names=[];try{names=await fs.readdir(dirs[kind]);}catch(e){if(e.code!=='ENOENT')throw e;}
    for(const name of names)if(isOwnedMediaFilename(name,prefix,userId,'mp3'))add(path.join(dirs[kind],name),dirs[kind]);
  }
  for(const file of files){try{await fs.unlink(file);}catch(e){if(e.code!=='ENOENT')throw e;}}
  await clearListenerCache(userId);
  clearUserQueues(userId);
  await deleteUserData(userId);
}
