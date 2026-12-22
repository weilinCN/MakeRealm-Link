'use strict';
// Classic worker or browser script. Only the owner supplies File objects.
// No paths, handles, downloads or network. Return detail and blobs to the owner only.
globalThis.DeskTools=(()=>{
 const MiB=1024*1024,encoder=new TextEncoder();
 const actions=new Set(['inventory','duplicates','todos','find','merge','archive']);
 const names=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
 const types=new Map();
 for(const [folder,extensions] of [
  ['图片','jpg jpeg png gif webp heic heif avif svg bmp tif tiff raw dng'],
  ['视频','mp4 mov avi mkv m4v webm flv mpeg mpg'],
  ['音频','wav mp3 flac aac m4a ogg opus aiff'],
  ['文档','txt md pdf doc docx odt rtf ppt pptx pages epub'],
  ['表格','csv tsv xls xlsx ods numbers'],
  ['压缩包','zip rar 7z tar gz tgz bz2 xz']
 ])for(const ext of extensions.split(' '))types.set(ext,folder);

 // Limit the name in UTF-8 bytes, leaving room for the folder, suffix and extension.
 function shorten(stem){
  let out='',remaining=180;
  for(const c of stem){
   remaining-=encoder.encode(c).length;
   if(remaining<0)break;
   out+=c
  }
  return out
 }
 function archivePath(folder,original,used){
  let base=original.normalize('NFKC').split(/[\\/]/).at(-1)
   .replace(/[\p{C}\p{Zl}\p{Zp}:*?"<>|∕⁄]/gu,'_').replace(/^[.\s]+|[.\s]+$/gu,'')||'文件';
  if(/^(?:con|prn|aux|nul|conin\$|conout\$|com\d|lpt\d)\s*(?:\.|$)/i.test(base))base='_'+base;
  const ext=base.match(/\.[a-z0-9_-]{1,20}$/i)?.[0]||'';
  const stem=shorten(base.slice(0,base.length-ext.length)).replace(/[.\s]+$/gu,'')||'文件';
  for(let i=1;;i++){
   const path=folder+'/'+stem+(i===1?'':' ('+i+')')+ext;
   const key=path.normalize('NFKC').toUpperCase();
   if(!used.has(key)){used.add(key);return path}
  }
 }
 function prepare(kind,files){
  if(!Array.isArray(files)||!files.length||files.length>80)throw Error('请选择 1 至 80 份文件。');
  const text=['todos','find','merge'].includes(kind);
  let total=0;
  const entries=[];
  for(const file of files){
   if(!(file instanceof File))throw Error('请从本机重新选择文件。');
   if(file.size>12*MiB)throw Error('单份文件不能超过 12 MiB。');
   total+=file.size;
   if(total>48*MiB)throw Error('所选文件合计不能超过 48 MiB。');
   const ext=file.name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
   if(text){
    if(kind==='merge'&&!['txt','md'].includes(ext))throw Error('合并仅支持 TXT 和 MD 文件。');
    if(!['txt','md','csv'].includes(ext))throw Error('请选择 TXT、MD 或 CSV 文字文件。');
    if(file.size>2*MiB)throw Error('单份文字文件不能超过 2 MiB。')
   }
   const label=file.name.replace(/[\p{C}\p{Zl}\p{Zp}]/gu,'_');
   entries.push({file,label,folder:types.get(ext)||'其他',number:entries.length+1})
  }
  if(kind==='merge')entries.sort((a,b)=>names.compare(a.label,b.label));
  return {entries,total}
 }
 async function read(file){
  try{
   const bytes=new Uint8Array(await file.arrayBuffer());
   if(bytes.length===file.size)return bytes
  }catch{}
  throw Error('无法完整读取文件，请重新选择。')
 }
 function decode(bytes){
  try{
   const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
   if(!text.includes('\0'))return text
  }catch{}
  throw Error('请使用 UTF-8 纯文字文件。')
 }
 function excerpt(text,start,end){
  if(start&&/[\uDC00-\uDFFF]/.test(text[start]))start--;
  if(/[\uD800-\uDBFF]/.test(text[end-1]))end--;
  return text.slice(start,end)
 }
 function review(){
  let lines='',cut=false;
  return {
   get full(){return cut},
   add(value){
    if(cut)return;
    lines+=(lines?'\n':'')+value;
    if(lines.length>6000){
     lines=excerpt(lines,0,5960)+'\n… 本机预览已截短，统计包含所有文件。';cut=true
    }
   },
   finish(empty){return lines||empty}
  }
 }
 function todo(line){
  const body=line.trimStart().replace(/^(?:[-*+•]|\d+[.)、])\s+/u,'').replace(/^(?:\/\/|#)\s*/u,'');
  const marker=/^(?:\[[ \t]+\]|(?:todo|fixme|待办(?:事项)?|待处理|待做)(?:[：:]|\s))/i.exec(body);
  return !!marker&&!!body.slice(marker[0].length).trim()
 }
 function scan(text,label,keyword,notes){
  let lineNo=0,hits=0;
  // Stream line ranges so a file full of newlines never allocates a giant array.
  for(const match of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)){
   const line=match[0].trimEnd();
   lineNo++;
   if(!line)continue;
   const index=keyword?line.toLowerCase().indexOf(keyword):todo(line)?0:-1;
   if(index<0)continue;
   hits++;
   if(notes.full)continue;
   const start=Math.max(0,index-70),end=Math.min(line.length,start+230);
   const sample=excerpt(line,start,end).replace(/[\p{C}\p{Zl}\p{Zp}]/gu,' ');
   notes.add(label+' · 第 '+lineNo+' 行\n'+(start?'…':'')+sample+(end<line.length?'…':''))
  }
  return hits
 }

 // ZIP store method (uncompressed), classic 32-bit sizes under the 48 MiB cap.
 // CRC is also a grouping hint. Duplicate files still require byte equality.
 const table=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);
  return n
 });
 function crc32(bytes){
  let n=0xffffffff;
  for(let i=0;i<bytes.length;i++)n=table[(n^bytes[i])&255]^(n>>>8);
  return (n^0xffffffff)>>>0
 }
 function equal(a,b){
  if(a.length!==b.length)return false;
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
  return true
 }
 function zip(){
  const body=[],index=[],used=new Set();
  let offset=0,centralSize=0;
  return {
   add(entry,bytes){
    const path=archivePath(entry.folder,entry.file.name,used),name=encoder.encode(path);
    const local=new Uint8Array(30+name.length),view=new DataView(local.buffer);
    view.setUint32(0,0x04034b50,true);
    view.setUint16(4,20,true);
    view.setUint16(6,0x0800,true); // UTF-8
    view.setUint16(12,0x21,true); // 1980-01-01; no source timestamps
    view.setUint32(14,crc32(bytes),true);
    view.setUint32(18,bytes.length,true);
    view.setUint32(22,bytes.length,true);
    view.setUint16(26,name.length,true);
    local.set(name,30);
    const central=new Uint8Array(46+name.length),record=new DataView(central.buffer);
    record.setUint32(0,0x02014b50,true);
    record.setUint16(4,20,true);
    central.set(local.subarray(4,30),6);
    record.setUint32(42,offset,true);
    central.set(name,46);
    body.push(local,bytes);index.push(central);
    offset+=local.length+bytes.length;centralSize+=central.length;
    return path
   },
   finish(){
    const end=new DataView(new ArrayBuffer(22));
    end.setUint32(0,0x06054b50,true);
    end.setUint16(8,index.length,true);
    end.setUint16(10,index.length,true);
    end.setUint32(12,centralSize,true);
    end.setUint32(16,offset,true);
    return new Blob([...body,...index,end],{type:'application/zip'})
   }
  }
 }

 async function run(job,files,progress=()=>{}){
  const kind=job?.kind;
  if(!actions.has(kind))throw Error('此设备不支持这项操作。');
  let keyword='';
  if(kind==='find'){
   keyword=typeof job.text==='string'?job.text.trim().toLowerCase():'';
   if(!keyword||/[\r\n]/.test(keyword))throw Error('请输入单行查找关键词。')
  }
  const {entries,total}=prepare(kind,files),count=entries.length;
  const notes=review(),combined=[],archive=kind==='archive'?zip():null;
  const buckets=new Map(),folders=new Set();
  let hits=0,matched=0,summary,copy;
  progress(0,count);
  for(const [i,entry] of entries.entries()){
   const {file,folder,label,number}=entry;
   if(kind==='inventory'){
    notes.add(number+'. '+label+' · '+folder+' · '+file.size+' 字节')
   }else{
    const bytes=await read(file);
    if(kind==='archive'){
     folders.add(folder);notes.add(archive.add(entry,bytes))
    }else if(kind==='duplicates'){
     const key=bytes.length+'-'+crc32(bytes);
     if(!buckets.has(key))buckets.set(key,[]);
     const group=buckets.get(key),same=group.find(g=>equal(g.bytes,bytes));
     const item='  '+number+'. '+label;
     if(same)same.items.push(item);
     else group.push({bytes,items:[item]})
    }else{
     const text=decode(bytes);
     if(kind==='merge'){
      notes.add((i+1)+'. '+label);
      combined.push(i?'\n\n':'','──── '+label+' ────\n',text)
     }else{
      const found=scan(text,label,keyword,notes);
      if(found)matched++;hits+=found
     }
    }
   }
   if(i+1<count)progress(i+1,count)
  }
  if(kind==='inventory')summary=count+' 份文件，共 '+total+' 字节。';
  if(kind==='duplicates'){
   let groups=0,extra=0;
   for(const candidates of buckets.values())for(const {items,bytes} of candidates){
    if(items.length<2)continue;
    groups++;extra+=items.length-1;
    notes.add('第 '+groups+' 组 · '+items.length+' 份 · 每份 '+bytes.length+' 字节\n'+items.join('\n'))
   }
   summary=groups+' 组重复文件，重复副本 '+extra+' 份。'
  }
  if(kind==='todos')summary='共 '+count+' 份文件，其中 '+matched+' 份含 '+hits+' 条待办。';
  if(kind==='find')summary='共 '+count+' 份文件，匹配 '+matched+' 份、'+hits+' 行。';
  if(kind==='merge'){
   summary='已合并 '+count+' 份文件。';
   copy={filename:'合并文本.txt',blob:new Blob(combined,{type:'text/plain;charset=utf-8'})}
  }
  if(kind==='archive'){
   summary=count+' 份文件，共 '+folders.size+' 类。';
   copy={filename:'分类文件.zip',blob:archive.finish()}
  }
  progress(count,count);
  return {summary,detail:notes.finish(summary),...copy}
 }
 return Object.freeze({run})
})();
