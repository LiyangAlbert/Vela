import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {upload, download, writeText, readText, deploy, imageInfo, readImage, imageLimit} from '../web/transfer.js';

const block = 1024 * 1024;
const payload = (path, text='hello') => ({path, data: new TextEncoder().encode(text)});

async function mock(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'vela-transfer-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  await fs.mkdir(dir + '/project');
  const calls = [];
  const api = async (op, v) => {
    const file = dir + v.path;
    calls.push([op, v.path, v.offset]);
    assert.ok(path.resolve(file).startsWith(dir+path.sep));
    if (op==='stat') {
      try {
        const s=await fs.lstat(file);
        return {exists:true, dir:s.isDirectory(), link:s.isSymbolicLink(), size:s.size, perm:s.mode&0o777, mtime:Math.floor(s.mtimeMs/1000)};
      } catch(e) { if (e.code==='ENOENT') return {exists:false}; throw e; }
    }
    if (op==='mkdir') return fs.mkdir(file);
    if (op==='remove') return (await fs.lstat(file)).isDirectory() ? fs.rmdir(file) : fs.unlink(file);
    if (op==='move') {
      const to = dir + v.to;
      if (!v.replace) await assert.rejects(fs.lstat(to));
      return fs.rename(file,to);
    }
    if (op==='write') {
      const data = Buffer.from(v.data,'base64');
      if (v.offset===0) await fs.writeFile(file,data,{flag:v.exclusive?'wx':'w', mode:v.mode});
      else {
        assert.equal((await fs.stat(file)).size,v.offset);
        await fs.appendFile(file,data);
      }
      return {size:(await fs.stat(file)).size};
    }
    if (op==='read') {
      const data = await fs.readFile(file);
      return {size:data.length, data:data.subarray(v.offset,v.offset+v.length).toString('base64'),mtime:1};
    }
    throw Error('Unknown '+op);
  };
  return {dir, api, calls};
}

test('static file previews require a matching format, bounded dimensions and no animation',async()=>{
  const png=await fs.readFile(new URL('../assets/vela.png',import.meta.url));
  const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAAEAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJVAA//Z','base64');
  const webp=Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoDAAQAAUAmJaQAA3AA/v02aAA=','base64');
  assert.deepEqual(imageInfo('a.JPEG',jpeg),{type:'image/jpeg',width:3,height:4});
  assert.deepEqual(imageInfo('a.webp',webp),{type:'image/webp',width:3,height:4});
  assert.equal(imageInfo('a.PNG',png).type,'image/png');
  assert.throws(()=>imageInfo('a.png',Buffer.from('<svg><script>alert(1)</script></svg>')));
  assert.throws(()=>imageInfo('a.jpg',png));
  assert.throws(()=>imageInfo('a.svg',png));
  assert.throws(()=>imageInfo('a.png',png.subarray(0,-1)));
  const huge=Buffer.from(png);
  huge.writeUInt32BE(65535,16);
  assert.throws(()=>imageInfo('a.png',huge),/像素/);
  huge.writeUInt32BE(8192,16);huge.writeUInt32BE(8192,20);
  assert.throws(()=>imageInfo('a.png',huge),/像素/);
  const animated=Buffer.from(webp);
  animated.write('ANIM',12);
  assert.throws(()=>imageInfo('a.webp',animated),/动画/);
  const apng=Buffer.from(png);
  apng.write('acTL',37);
  assert.throws(()=>imageInfo('a.png',apng),/动画/);
});

test('preflight rejects oversized files and links without fetching image bytes',async t=>{
  const {api,dir,calls}=await mock(t);
  const path='/project/plot.png',png=await fs.readFile(new URL('../assets/vela.png',import.meta.url));
  await fs.writeFile(dir+path,png);
  const {blob}=await readImage(api,path);
  assert.equal(blob.type,'image/png');
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()),png);
  await fs.symlink('plot.png',dir+'/project/link.png');
  await fs.truncate(dir+path,imageLimit+1);
  calls.length=0;
  await assert.rejects(readImage(api,path),/8 MiB/);
  await assert.rejects(readImage(api,'/project/link.png'),/普通图片/);
  await assert.rejects(readImage(api,'/project/evil.html'),/静态图片/);
  const ctl=new AbortController();ctl.abort();
  await assert.rejects(readImage(api,path,ctl.signal),{name:'AbortError'});
  assert.deepEqual(calls.map(([op])=>op),['stat','stat']);
});

test('UTF-8 split across a chunk boundary, empty files and safe edit',async t=>{
  const {api,dir} = await mock(t);
  const path='/project/校验.txt', value='a'.repeat(block-1)+'训练';
  await writeText(api,path,value);
  assert.equal(await readText(api,path),value);
  await assert.rejects(readText(api,path,200),/限制/);
  await assert.rejects(writeText(api,path,'b',{expectedMtime:0}),/修改/);
  assert.equal(await readText(api,path),value);
  await fs.chmod(dir+path,0o750);
  await writeText(api,path,'');
  assert.equal((await fs.stat(dir+path)).mode & 0o777, 0o750);
  assert.equal(await readText(api,path),'');
  await upload(api,'/project/empty',new File([], 'empty'));
  assert.equal(await readText(api,'/project/empty'),'');
  await fs.writeFile(dir+path,Buffer.from([0,1,2]));
  await assert.rejects(readText(api,path),/二进制/);
  await fs.writeFile(dir+path,Buffer.from([0xff]));
  await assert.rejects(readText(api,path),/UTF-8/);
});

test('upload cancellation, correct resume, conflicts, and verification against a stale temporary file',async t=>{
  const {api,dir,calls} = await mock(t);
  const path='/project/data.bin', data=Buffer.alloc(block*2+13,65), file=new File([data],'data.bin',{lastModified:1234});
  const ctl=new AbortController();
  await assert.rejects(upload(api,path,file,{signal:ctl.signal,onProgress:()=>ctl.abort()}),{name:'AbortError'});
  await assert.rejects(fs.stat(dir+path));
  const first = dir+'/project/'+(await fs.readdir(dir+'/project'))[0];
  assert.equal((await fs.stat(first)).size,block);
  await fs.writeFile(first, Buffer.alloc(block,111));
  await assert.rejects(upload(api,path,file),/不一致/);
  await fs.writeFile(first, data.subarray(0,block));
  await upload(api,path,file);
  assert.deepEqual(calls.filter(c=>c[0]==='write').map(c=>c[2]),[0,block,2*block]);
  assert.deepEqual(await fs.readFile(dir+path),data);
  await assert.rejects(upload(api,path,file),/同名/);
  await upload(api,path,new File(['replacement'],'new'),{replace:true});
  assert.equal(await readText(api,path),'replacement');
});

test('failed atomic save leaves original intact',async t=>{
  const {api,dir}=await mock(t);
  await writeText(api,'/project/x','first');
  const bad=(op,data)=>op==='move'?Promise.reject(Error('rename unsupported')):api(op,data);
  await assert.rejects(writeText(bad,'/project/x','second'),/rename unsupported/);
  assert.deepEqual(await fs.readdir(dir+'/project'),['x']);
  assert.equal(await readText(api,'/project/x'),'first');
});

test('download streams and aborts if remote changes',async t=>{
  const {api}=await mock(t);
  const path='/project/weights', source=Buffer.alloc(block*2+33,7);
  await upload(api,path,new File([source],'weights'));
  const received=[]; let closed=0,aborted=0;
  globalThis.showSaveFilePicker = async ()=>({createWritable:async()=>({
    write:async chunk=>received.push(chunk),close:async()=>closed++,abort:async()=>aborted++
  })});
  t.after(()=>delete globalThis.showSaveFilePicker);
  assert.equal(await download(api,path),source.length);
  assert.deepEqual(Buffer.concat(received),source);
  assert.equal(closed,1);
  const changed=async(op,req)=>({...await api(op,req),mtime:req.offset===0?1:2});
  await assert.rejects(download(changed,path),/变化/);
  assert.equal(aborted,1);
  assert.equal(closed,1);
  globalThis.showSaveFilePicker=async()=>{throw new DOMException('Cancel','AbortError')};
  await assert.rejects(download(api,path),{name:'AbortError'});
});

test('reject unsafe imports, stage safely, isolate versions, clean up on error',async t=>{
  const {api,dir}=await mock(t);
  for (const path of ['../escape','/abs','bad\\name','a/../b','.vela/file','.git/config','a//b','C:/bad']) {
    await assert.rejects(deploy(api,'/project',[payload(path)]));
  }
  await assert.rejects(deploy(api,'/project',[payload('x'),payload('x/y')]));
  await assert.rejects(deploy(api,'/project',[payload('x/y'),payload('x')]));
  await assert.rejects(deploy(api,'/project',[payload('x'),payload('x')]));
  assert.deepEqual(await fs.readdir(dir+'/project'),[]);
  await fs.symlink('../',dir+'/project/.vela');
  await assert.rejects(deploy(api,'/project',[payload('x')]),/版本目录/);
  await fs.unlink(dir+'/project/.vela');
  await writeText(api,'/project/train.py','unchanged');
  const files=[payload('train.py','version 1'),payload('data/a.txt'),payload('data/b.txt',''),payload('data/abc/种子.csv')];
  const progress=[];
  const v1=await deploy(api,'/project',files,{onProgress:n=>progress.push(n)});
  assert.equal(progress.at(-1),files.reduce((s,f)=>s+f.data.length,0));
  assert.equal(await readText(api,v1+'/data/abc/种子.csv'),'hello');
  assert.equal(await readText(api,v1+'/data/b.txt'),'');
  const v2=await deploy(api,'/project',[payload('train.py','version 2')]);
  assert.notEqual(v1,v2);
  assert.equal(await readText(api,v1+'/train.py'),'version 1');
  assert.equal(await readText(api,v2+'/train.py'),'version 2');
  assert.equal(await readText(api,'/project/train.py'),'unchanged');
  const bad=(op,req)=>op==='write'&&req.path.endsWith('a.txt') ? Promise.reject(Error('disk full')) : api(op,req);
  await assert.rejects(deploy(bad,'/project',files),/disk full/);
  assert.equal((await fs.readdir(dir+'/project/.vela/releases')).length,2);
});
