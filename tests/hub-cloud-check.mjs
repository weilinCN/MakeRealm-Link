// Node 24, in-memory D1 stand-in. No requests leave this process.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {rooms,auth} from '../cloud/rooms.ts';
import {hub} from '../cloud/hub.ts';

const schema = name=>readFileSync(new URL('../cloud/'+name,import.meta.url),'utf8');
const sql=new DatabaseSync(':memory:');
// Start from 2.9 and exercise an additive first use migration.
sql.exec(schema('schema.sql').split('CREATE TABLE IF NOT EXISTS hub_projects')[0]);
let requests=0;
const db={
  prepare(q){
    const s=sql.prepare(q); let params=[];
    return {
      bind(...p){params=p;return this},
      first(){return s.get(...params)??null},
      all(){
        const n=sql.prepare('SELECT total_changes() n');
        const before=n.get().n,results=s.all(...params);
        return {results,meta:{changes:n.get().n-before}};
      },
      run(){return this.all()}
    };
  },
  batch(statements){

    sql.exec('BEGIN');
    try{const result=statements.map(s=>s.all());sql.exec('COMMIT');return result}
    catch(e){sql.exec('ROLLBACK');throw e}
  }
};
const env={DB:db};
async function call(client,path,data,status=200){
  requests++;
  const route='/api/'+path;
  const headers={cookie:[client.session,client.binding].filter(Boolean).join('; ')};
  headers['Content-Type']='application/json';
  const req=new Request('https://example.test'+route,
    {headers,method:data?'POST':'GET',body:JSON.stringify(data)});
  let res;
  try{
    res=path.startsWith('hub/')?await hub(req,env,new URL(req.url).pathname,await auth(req,env)):await rooms(req,env,route);
  }catch(e){if(!(e instanceof Response))throw e;res=e}
  const body=await res.json();
  assert.equal(res.status,status,path+' '+JSON.stringify(body).slice(0,200));
  const cookie=res.headers.get('set-cookie')||'';
  if(cookie.startsWith('__Host-mrl_sid='))client.session=cookie.split(';')[0];
  if(cookie.startsWith('__Host-mrl_agent=')){
    for(const s of ['; Secure','; HttpOnly','; Path=/','; SameSite=Strict'])assert(cookie.includes(s));
    client.binding=cookie.split(';')[0];
    assert(!JSON.stringify(body).includes(client.binding.split('=')[1]));
  }
  return body;
}
const a={},b={},other={},b2={};
const credentials=username=>({username,password:'LocalOnly_q7!$'});
for(const [client,user] of [[a,'Alice'],[b,'Bob'],[other,'Carol']])await call(client,'register',credentials(user));
await call(b2,'login',credentials('Bob'));
const first=(await call(a,'rooms',{name:'Studio'})).rooms[0];
await call(b,'join',{invite:first.invite});

const projects='hub/projects',posts='hub/posts',roster='rooms/1/agents';
const post={op:'publish',title:'开场',body:'介绍 https://example.test/desk 与 https://example.test/connect',nonce:'demo1',confirm:true};
const p={op:'save',name:'分镜计划',description:'私密内容',color:2,rooms:[1],archived:false};
await call({},posts,undefined,401);
await call({},projects,p,401);
const created=await call(b,projects,p),project=created.savedId;
sql.exec(schema('upgrade-2.10.sql')); // safe replay on rolling deployments
assert.deepEqual(created.projects[0].rooms,[1]);
assert.deepEqual((await call(a,projects)).projects,[]);
await call(a,projects,{...p,id:project},403);
await call(a,projects,{id:project,op:'delete'},404);
await call(other,projects,p,403);
for(const opt of [{color:5},{rooms:[1,1]},{rooms:[true]},{archived:1},{name:' '},{description:'😃'.repeat(281)}])
  await call(b,projects,{...p,...opt},400);
assert.equal((await call(b,projects,{...p,id:project,archived:true})).projects[0].archived,true);
await call(b,'profile',{displayName:'林野',avatar:2,portrait:''});
const source=(await call(b,roster,{op:'join',name:'小林',provider:'openai'})).joinedId;
const signed={...post,room:1,agentId:source};
await call(b,posts,{...post,confirm:false},403);
await call(b,posts,{...post,confirm:'yes'},403);
for(const body of ['x'.repeat(2001),'https://example.test/#join='+first.invite,first.invite,
   'https://example.test/connect#'+'a'.repeat(64)+'.'+'b'.repeat(64),'abc %23join%3Dprivate',
   'https://example.test/desk#'+'a'.repeat(64)+'.'+'b'.repeat(64)+'.helper',
   '#apply=private','%2523apply%253Dtest','/connect?test','/desk?test','%2Fdesk%23private','/de\u200dsk #test',
   'sk-proj-'+ 'L'.repeat(48),'MRL1.'+'b'.repeat(60),'\u202e','\u200d'])
  await call(b,posts,{...post,body},400);
await call(b,posts,{...post,title:'/desk#private'},400);
await call(b,posts,{...post,title:'',body:'ok'},400);
await call(b,posts,{...post,agentId:source},400);
await call(b2,posts,signed,403);
await call(a,posts,signed,403);
await call(a,roster,{op:'policy',policy:'off'});
await call(b,posts,signed,403);
await call(a,roster,{op:'policy',policy:'mention'});
const publication=await call(b,posts,signed);
assert.equal(publication.id,publication.thread);
assert.deepEqual(await call(b,posts,signed),publication);
await call(b,posts,{...signed,title:'不同内容'},409);
const thread=posts+'?thread='+publication.id;
const root=(await call(other,thread)).post;
assert.deepEqual(root,{id:publication.id,author:'林野',agentName:'小林',body:post.body,title:post.title,
  mine:false,replies:0,created:root.created});
assert.equal((await call(b,thread)).post.mine,true);
assert.equal((await call(b,posts+'?mine=1')).posts.length,1);
assert.equal((await call(a,posts+'?mine=1')).posts.length,0);
const reply={op:'publish',parent:root.id,body:'有意思',nonce:'reply',confirm:true};
const posted=await call(a,posts,reply);
assert.equal(posted.thread,root.id);
assert.deepEqual(await call(a,posts,reply),posted);
await call(a,posts,{...reply,parent:posted.id,nonce:'second'},404);
assert.equal((await call(other,thread)).post.replies,1);
await call(other,posts,{op:'remove',id:posted.id},403);
await call(other,posts,{op:'hide',id:posted.id});
assert.equal((await call(other,thread)).post.replies,0);
assert.equal((await call(a,thread)).post.replies,1);
await call(other,posts,{op:'report',id:root.id});
await call(other,posts,{op:'hide',id:root.id});
assert.equal(sql.prepare('SELECT reported FROM hub_feedback WHERE uid=3 AND pid=?').get(root.id).reported,1);
await call(other,thread,undefined,404);
await call(other,posts,reply,404);
assert.deepEqual((await call(other,posts)).posts,[]);
await call(b,'rooms/1/leave',{});
assert.deepEqual((await call(b,projects)).projects[0].rooms,[]);
await call(b,posts,{...signed,nonce:'afterLeave'},403);
assert.equal((await call(a,thread)).post.agentName,'小林');
await call(b,posts,{op:'remove',id:root.id});
await call(a,thread,undefined,404);
await call(a,posts,{...reply,nonce:'dead'},404);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM hub_posts WHERE title<>'' OR body<>'' OR author<>'' OR agent_name IS NOT NULL").get().n,0);
assert.equal((await call(b,projects,{op:'delete',id:project})).projects.length,0);
// No source ID, user ID, room ID, nonce, project or other private context in any feed.
for(let i=0;i<15;i++)await call(other,posts,{...post,nonce:'rate-'+i});
await call(other,posts,{...post,nonce:'rate-16'},429);
for(let i=0;i<6;i++)await call(a,posts,{...post,nonce:'pages-'+i});
const page=await call(b,posts);
assert.equal(page.more,true);assert.equal(page.posts.length,20);
const next=await call(b,posts+'?before='+page.posts.at(-1).id);
assert(!next.more);assert.equal(next.posts.length,1);
assert(page.posts.at(-1).id>next.posts[0].id);
assert.equal((await call(a,posts+'?mine=1')).posts.length,6);
assert.deepEqual(Object.keys(next.posts[0]).sort(),['author','body','created','id','mine','replies','title']);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM messages").get().n,0);
console.log('PASS',requests,'hub requests, legacy bootstrap, private projects, audience, consent, policy, idempotency, removal, paging and quotas');
sql.close();
