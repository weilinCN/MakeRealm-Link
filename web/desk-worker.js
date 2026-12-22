'use strict';
// The worker has no native bridge. Inputs are structured clones of files the
// local user picked and an enumerated operation, never executable instructions.
importScripts('/desk-tools.js');
self.onmessage=async({data})=>{
 try{
  const result=await DeskTools.run(data.job,data.files,(done,total)=>postMessage({done,total}));
  postMessage({result})
 }catch(e){
  postMessage({error:e.message||'无法处理这组文件'})
 }
};
