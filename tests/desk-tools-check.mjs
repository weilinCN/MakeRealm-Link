// Offline only. Synthetic File objects, no browser profile or disk output.
import assert from 'node:assert/strict';
import {File,Blob} from 'node:buffer';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {crc32} from 'node:zlib';

const source=readFileSync(new URL('../web/desk-tools.js',import.meta.url),'utf8');
// No location, network APIs, DOM, filesystem, command handlers, or modules.
const scope=vm.createContext({File,Blob,TextEncoder,TextDecoder});
vm.runInContext(source,scope);
const {run}=scope.DeskTools;
const MiB=1024*1024;
const file=(name,...data)=>new File(data,name,{lastModified:0});
const one=file('设备私有.txt','测试 QA_BODY');
async function job(kind,files,text){
 const events=[];
 const result=await run({kind,text},files,(done,total)=>events.push([done,total]));
 assert.deepEqual(events,Array.from({length:files.length+1},(_,i)=>[i,files.length]));
 assert.ok(result.detail.length<=6000&&result.detail.length>0);
 assert.doesNotMatch(result.summary,/设备私有|QA_|\.txt|\.md|\.csv/i);
 assert.ok(!files.some(f=>result.summary.includes(f.name)&&f.name.length>5));
 const copy=['archive','merge'].includes(kind);
 assert.equal(result.blob instanceof Blob,copy);
 assert.equal('filename' in result,copy);
 return result
}
for(const kind of [undefined,'exec','__proto__','delete','upload','find.*']){
 await assert.rejects(run({kind},[one]),/不支持/);
}
for(const files of [null,[],Array(81).fill(one),[new Blob(['a'])],[{name:'x',size:1}],['QA_PATH']]){
 await assert.rejects(run({kind:'inventory'},files),/选择/);
}
const large=file('large.bin',new Uint8Array(12*MiB));
await job('inventory',Array(80).fill(one));
await job('inventory',Array(4).fill(large));
await assert.rejects(run({kind:'duplicates'},[file('over',large,'x')]),/12 MiB/);
await assert.rejects(run({kind:'archive'},[...Array(4).fill(large),one]),/48 MiB/);
const maxtext=file('large.txt','a'.repeat(2*MiB));
await job('find',[maxtext],'QA_SEARCH');
for(const kind of ['todos','find','merge']){
 for(const bad of [file('over.md',maxtext,'x'),file('wrong.html','x'),file('bad.md',Uint8Array.of(0xfe,0xff)),file('binary.txt','a\0b')]){
  await assert.rejects(run({kind,text:'x'},[bad]),/2 MiB|TXT|UTF-8/);
 }
}
for(const text of [' ','x\ny',null,undefined]){
 await assert.rejects(run({kind:'find',text},[one]),/关键词/);
}
let reads=0;
class Gone extends File{
 async arrayBuffer(){reads++;throw Error('QA_PATH')}
}
const gone=new Gone(['a'],'设备私有.txt');
assert.match((await job('inventory',[gone])).detail,/设备私有/);
await assert.rejects(run({kind:'merge'},[gone,file('bad.csv','a')]),/TXT/);
assert.equal(reads,0);
await assert.rejects(run({kind:'merge'},[gone]),/无法完整读取/);
assert.equal(reads,1);
console.log('PASS closed set, File-only input, exact size boundaries, UTF-8 and metadata-only inventory');

// Equal lengths and equal ZIP checksums must not be mistaken for equal content.
const a=file('一号.txt','plumless'),b=file('二号.txt','buckeroo');
assert.equal(crc32('plumless'),crc32('buckeroo'));
assert.match((await job('duplicates',[a,b])).summary,/0 组/);
const d=await job('duplicates',[a,b,file('三号.png',a),file('空一'),file('空二')]);
assert.match(d.summary,/2 组.*2 份/);
assert.match(d.detail,/一号\.txt[\s\S]*三号\.png/);
assert.doesNotMatch(d.detail,/二号/);
const tasks=file('设备私有.md','\uFEFF- [ ] QA_ONE\r\n- [x] TODO: QA_DONE\r待办：QA_TWO\n// TODO: QA_THREE\nTODOLOGY\n- [ ] ');
const t=await job('todos',[tasks,one]);
assert.match(t.summary,/3 条待办/);
for(const word of ['QA_ONE','QA_TWO','QA_THREE'])assert.ok(t.detail.includes(word));
assert.doesNotMatch(t.detail,/QA_DONE|TODOLOGY/);
const found=await job('find',[file('设备私有.CSV','QA_SECRET\n.*Qa_KEY .*QA_KEY\nxQA_KEY\n.*qa_key')],'.*QA_KEY');
assert.match(found.summary,/2 行/);
assert.match(found.detail,/第 2 行[\s\S]*第 4 行/);
assert.doesNotMatch(found.detail,/QA_SECRET|xQA_KEY/);
const many=await job('todos',[file('all.TXT','- [ ] 🎵\n'.repeat(2345))]);
assert.match(many.summary,/2345/);
assert.match(many.detail,/预览已截短/);
assert.equal(many.detail,new TextDecoder('utf8',{fatal:true}).decode(new TextEncoder().encode(many.detail)));
const parts=[file('镜头10.md','QA_LAST'),file('镜头2.TXT','\uFEFFQA_FIRST\r\n原换行')];
const merged=await job('merge',parts);
assert.equal(merged.filename,'合并文本.txt');
assert.match(await merged.blob.text(),/镜头2\.TXT ────\nQA_FIRST\r\n原换行[\s\S]*镜头10\.md ────\nQA_LAST$/);
assert.equal(parts[0].name,'镜头10.md');
console.log('PASS equal bytes only, task markers, literal search, bounded previews and natural merge order');

// Read central directory and each local record independently. No archive is extracted.
const inputs=['照片.jpg','照片.jpg','照片 (2).JPG','../../笔记.md','..\\CON.txt','A.png','a.PNG',
 'ＣＯＭ１.txt','a:b?.txt','./.','文本超长'.repeat(100)+'.md','A\u202e.gpj','... ','../ZIP.zip','视频.mp4','空白.bin']
 .map((name,i)=>file(name,i===15?'':Uint8Array.of(0,i,255)));
const packed=await job('archive',inputs);
assert.equal(packed.blob.type,'application/zip');
const zip=Buffer.from(await packed.blob.arrayBuffer());
const end=zip.length-22;
assert.equal(zip.readUInt32LE(end),0x06054b50);
assert.equal(zip.readUInt16LE(end+10),inputs.length);
let central=zip.readUInt32LE(end+16),local=0;
assert.equal(central+zip.readUInt32LE(end+12),end);
const paths=new Set();
for(const f of inputs){
 assert.equal(zip.readUInt32LE(central),0x02014b50);
 assert.equal(zip.readUInt32LE(central+42),local);
 assert.equal(zip.readUInt32LE(local),0x04034b50);
 assert.equal(zip.readUInt16LE(local+6),0x800);
 assert.equal(zip.readUInt16LE(local+8),0);
 assert.equal(zip.readUInt32LE(local+18),f.size);
 assert.equal(zip.readUInt32LE(local+22),f.size);
 const n=zip.readUInt16LE(central+28);
 assert.equal(n,zip.readUInt16LE(local+26));
 const name=zip.subarray(central+46,central+46+n);
 assert.ok(name.equals(zip.subarray(local+30,local+30+n)));
 const path=new TextDecoder('utf8',{fatal:true}).decode(name);
 const [folder,base,...extra]=path.split('/');
 assert.deepEqual(extra,[]);
 assert.match(folder,/^(图片|文档|视频|其他|压缩包)$/);
 assert.doesNotMatch(base,/^[ .]|[ .]$|[\p{C}:*?"<>|\\]|^(?:CON|COM1)\./iu);
 assert.ok(base.length&&name.length<255);
 const key=path.normalize('NFKC').toUpperCase();
 assert.ok(!paths.has(key));paths.add(key);
 const data=zip.subarray(local+30+n,local+30+n+f.size);
 assert.deepEqual(data,Buffer.from(await f.arrayBuffer()));
 assert.equal(zip.readUInt32LE(central+16),crc32(data));
 assert.equal(zip.readUInt32LE(local+14),crc32(data));
 local+=30+n+f.size;
 central+=46+n
}
assert.equal(central,end);
assert.equal(local,zip.readUInt32LE(end+16));
assert.ok(paths.has('文档/笔记.MD')&&paths.has('图片/照片.JPG')&&paths.has('图片/照片 (2).JPG'));
console.log('PASS ZIP headers, UTF-8 paths, Windows-compatible filenames, unique names, contents and CRCs');
