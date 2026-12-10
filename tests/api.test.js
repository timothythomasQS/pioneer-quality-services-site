import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {onRequest,hashToken} from '../lib/api.js';
import {generateKeyPair, exportJWK, SignJWT} from 'jose';
const origin='https://www.pioneerqualityservicesllc.com';
class D1 {
 constructor(){this.db=new DatabaseSync(':memory:');this.db.exec(readFileSync(new URL('../migrations/0001_employee_hub.sql',import.meta.url),'utf8'));this.db.exec(readFileSync(new URL('../migrations/0002_time_tracking.sql',import.meta.url),'utf8'));this.db.exec(readFileSync(new URL('../migrations/0003_task_approvals.sql',import.meta.url),'utf8'));this.db.exec(readFileSync(new URL('../migrations/0004_governance.sql',import.meta.url),'utf8'));}
 prepare(sql){
  const db=this.db;
  const statement=(args=[])=>({
   bind(...values){return statement(values);},
   async first(){return db.prepare(sql).get(...args)||null;},
   async all(){return {results:db.prepare(sql).all(...args)};},
   async run(){return {meta:{changes:Number(db.prepare(sql).run(...args).changes)}};}
  });return statement();
 }
 async batch(statements){this.db.exec('BEGIN');try{const out=[];for(const statement of statements)out.push(await statement.run());this.db.exec('COMMIT');return out;}catch(e){this.db.exec('ROLLBACK');throw e;}}
}
async function fixture(){
 const DB=new D1();
 const env={DB,GOOGLE_CLIENT_ID:'test.apps.googleusercontent.com',ADMIN_EMAIL:'admin@example.com'};
 const tokens={};
 for(const [id,role] of [['alice','employee'],['bob','employee'],['admin','admin']]){
  DB.db.prepare('INSERT INTO users(id,email,name,role) VALUES(?,?,?,?)').run(id,`${id}@example.com`,id,role);
  tokens[id]=crypto.randomUUID().replaceAll('-','').repeat(2);
  DB.db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hashToken(tokens[id]),id,Math.floor(Date.now()/1000)+3600);
 }
 const request=async(path,{user='alice',method='GET',body,requestOrigin=origin,environment=env}={})=>{
  const headers={'Content-Type':'application/json',Origin:requestOrigin};
  if(user)headers.Cookie=`__Host-pioneer-session=${tokens[user]}`;
  const response=await onRequest({request:new Request(origin+path,{method,headers,...(body!==undefined?{body:JSON.stringify(body)}:{})}),env:environment});
  return {status:response.status,body:await response.json(),headers:response.headers};
 };
 return {DB,env,request};
}
const bid=(overrides={})=>({id:crypto.randomUUID(),name:'West Valley cleaning',client:'Example office',work_type:'Commercial cleaning',description:'Weekly cleaning and floor care.',submitted_date:'2026-12-10',award_date:'2026-12-20',next_step:'Follow up with purchasing',next_step_date:'2026-12-21',amount:2500,...overrides});
test('unconfigured service fails closed and advertises setup state',async()=>{
 const {request}=await fixture();
 assert.equal((await request('/api/config',{environment:{}})).body.ready,false);
 assert.equal((await request('/api/dashboard',{environment:{}})).status,503);
});
test('requires session, same-origin writes, and a valid Google token',async()=>{
 const {request}=await fixture();
 assert.equal((await request('/api/dashboard',{user:null})).status,401);
 assert.equal((await request('/api/bids',{method:'POST',requestOrigin:'https://evil.example',body:bid()})).status,403);
 assert.equal((await request('/api/login',{method:'POST',body:{credential:'not-a-token'}})).status,401);
});
test('employees can see aggregate totals but cannot read other employee records',async()=>{
 const {request}=await fixture();
 assert.equal((await request('/api/bids',{user:'bob',method:'POST',body:bid({name:'Private Bob bid'})})).status,201);
 const result=await request('/api/dashboard');
 assert.equal(result.status,200);assert.equal(result.body.company.applied,0);assert.equal(result.body.personal.applied,0);assert.deepEqual(result.body.bids,[]);
 assert.equal((await request('/api/dashboard?employee=bob')).status,403);
 assert.equal((await request('/api/employees')).status,403);
 assert.equal((await request('/api/dashboard?employee=bob',{user:'admin'})).body.bids[0].name,'Private Bob bid');
 assert.equal((await request('/api/employees',{user:'admin'})).body.employees.length,3);
});
test('bid details are required, dates are validated, and retry does not double-count',async()=>{
 const {request}=await fixture();
 for(const field of ['name','client','work_type','description','award_date','next_step']){
  assert.equal((await request('/api/bids',{method:'POST',body:bid({[field]:''})})).status,400,field);
 }
 assert.equal((await request('/api/bids',{method:'POST',body:bid({award_date:'2026-02-30'})})).status,400);
 assert.equal((await request('/api/bids',{method:'POST',body:bid({award_date:'2026-12-01'})})).status,400);
 assert.equal((await request('/api/bids',{method:'POST',body:bid({amount:-2})})).status,400);
 const record=bid();
 assert.equal((await request('/api/bids',{method:'POST',body:record})).status,201);
 assert.equal((await request('/api/bids',{method:'POST',body:record})).status,200);
 assert.equal((await request('/api/dashboard')).body.personal.applied,0);
 assert.equal((await request('/api/bids',{user:'bob',method:'POST',body:record})).status,409);
});
test('stage transitions retain attribution and cannot be changed by another employee',async()=>{
 const {request}=await fixture(),record=bid();await request('/api/bids',{method:'POST',body:record});
 await request(`/api/bid-approvals/${record.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}});
 const update={status:'completed',note:'Work finished',next_step:'Send invoice'};
 assert.equal((await request(`/api/bids/${record.id}`,{method:'PATCH',body:update})).status,400);
 assert.equal((await request(`/api/bids/${record.id}`,{user:'bob',method:'PATCH',body:{...update,status:'won'}})).status,403);
 assert.equal((await request(`/api/bids/${record.id}`,{method:'PATCH',body:{...update,status:'won'}})).status,200);
 let review=(await request('/api/work-reviews',{user:'admin'})).body.reviews[0];
 await request(`/api/work-reviews/${review.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}});
 assert.equal((await request(`/api/bids/${record.id}`,{method:'PATCH',body:update})).status,200);
 review=(await request('/api/work-reviews',{user:'admin'})).body.reviews[0];
 await request(`/api/work-reviews/${review.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}});
 const result=(await request('/api/dashboard')).body;
 assert.equal(result.personal.applied,1);assert.equal(result.personal.awarded,1);assert.equal(result.personal.delivered,1);
 assert.equal(result.updates.length,2);assert.ok(result.updates.every(u=>u.actor_name==='alice'));
});
test('activity records credit only their authenticated owner and require supporting details',async()=>{
 const {request}=await fixture();
 const activity={id:crypto.randomUUID(),metric:'skills',title:'Estimate',description:'Site walk and pricing',amount:1,activity_date:'2026-12-10',user_id:'bob'};
 assert.equal((await request('/api/activities',{method:'POST',body:activity})).status,201);
 assert.equal((await request('/api/activities',{method:'POST',body:activity})).status,200);
 const review=(await request('/api/work-reviews',{user:'admin'})).body.reviews[0];
 await request(`/api/work-reviews/${review.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}});
 const result=(await request('/api/dashboard')).body;
 assert.equal(result.personal.skills,1);assert.equal(result.company.skills,1);
 assert.equal((await request('/api/dashboard',{user:'bob'})).body.personal.skills,0);
 assert.equal((await request('/api/activities',{method:'POST',body:{...activity,metric:'awarded'}})).status,400);
 assert.equal((await request('/api/activities',{method:'POST',body:{...activity,amount:0.1}})).status,400);
 assert.equal((await request('/api/activities',{method:'POST',body:{...activity,description:''}})).status,400);
});
test('invitations and reward fulfillment are admin-only',async()=>{
 const {request}=await fixture();
 assert.equal((await request('/api/invitations',{method:'POST',body:{email:'new@example.com'}})).status,403);
 assert.equal((await request('/api/invitations',{user:'admin',method:'POST',body:{email:'new@example.com',role:'admin'}})).status,201);
 assert.equal((await request('/api/employees',{user:'admin'})).body.invitations[0].email,'new@example.com');
 assert.equal((await request(`/api/redemptions/${crypto.randomUUID()}`,{method:'PATCH',body:{}})).status,403);
});
test('goals and notes are personal and never grant unrecorded progress',async()=>{
 const {request}=await fixture();
 await request('/api/goals',{method:'POST',body:{title:'Win a contract',next_step:'Submit proposal'}});
 await request('/api/notes',{method:'POST',body:{body:'Private work notes'}});
 const mine=(await request('/api/dashboard')).body;
 assert.equal(mine.notes,'Private work notes');assert.equal(mine.goals.length,1);
 assert.equal((await request(`/api/goals/${mine.goals[0].id}`,{user:'bob',method:'PATCH',body:{done:true}})).status,404);
 assert.equal((await request(`/api/goals/${mine.goals[0].id}`,{method:'PATCH',body:{done:true}})).status,200);
 assert.equal((await request('/api/dashboard')).body.personal.awarded,0);
 assert.equal((await request('/api/dashboard',{user:'bob'})).body.notes,'');
});
test('reward balance cannot be overspent and logout revokes access',async()=>{
 const {request,DB}=await fixture();
 DB.db.prepare('INSERT INTO time_entries(id,user_id,quest,description,started_at,ended_at) VALUES(?,?,?,?,?,?)').run(crypto.randomUUID(),'alice','Estimates','Preparation',100,90100);
 assert.equal((await request('/api/dashboard')).body.earnedPoints,120);
 const results=await Promise.all(Array.from({length:4},()=>request('/api/redemptions',{method:'POST',body:{item:'coffee'}})));
 assert.equal(results.filter(r=>r.status===201).length,3);
 assert.equal(results.filter(r=>r.status===409).length,1);
 const result=(await request('/api/dashboard')).body;
 assert.equal(result.redemptions.length,3);
 assert.equal((await request('/api/logout',{method:'POST',body:{}})).status,200);
 assert.equal((await request('/api/dashboard')).status,401);
});
test('expired and disabled sessions are denied',async()=>{
 const {DB,request}=await fixture();
 DB.db.prepare("UPDATE users SET active=0 WHERE id='alice'").run();
 assert.equal((await request('/api/dashboard')).status,401);
 DB.db.prepare('UPDATE sessions SET expires_at=0').run();
 assert.equal((await request('/api/dashboard',{user:'bob'})).status,401);
});
test('Google signatures, audience, expiry, verified email, invitations, and admin bootstrap are enforced',async()=>{
 const {request,DB}=await fixture();
 const {publicKey,privateKey}=await generateKeyPair('RS256');
 const jwk={...await exportJWK(publicKey),kid:'test-google-key',alg:'RS256',use:'sig'};
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async url=>{
  assert.equal(String(url),'https://www.googleapis.com/oauth2/v3/certs');
  return new Response(JSON.stringify({keys:[jwk]}),{headers:{'Content-Type':'application/json'}});
 };
 try {
  const token=async({subject='newemployee',email='new@example.com',verified=true,audience='test.apps.googleusercontent.com',expiration='1h'}={})=>new SignJWT({email,email_verified:verified,name:'New Employee'})
   .setProtectedHeader({alg:'RS256',kid:jwk.kid}).setIssuer('https://accounts.google.com').setAudience(audience).setSubject(subject).setIssuedAt().setExpirationTime(expiration).sign(privateKey);
  const login=async options=>request('/api/login',{user:null,method:'POST',body:{credential:await token(options)}});
  assert.equal((await login()).status,403);
  assert.equal((await login({audience:'another-app'})).status,401);
  assert.equal((await login({verified:false})).status,401);
  assert.equal((await login({expiration:'-1h'})).status,401);
  await request('/api/invitations',{user:'admin',method:'POST',body:{email:'new@example.com'}});
  const accepted=await login();assert.equal(accepted.status,200);
  assert.match(accepted.headers.get('Set-Cookie'),/HttpOnly; Secure; SameSite=Lax/);
  assert.equal(DB.db.prepare("SELECT role FROM users WHERE id='newemployee'").get().role,'employee');
  assert.equal(DB.db.prepare("SELECT COUNT(*) AS n FROM invitations WHERE email='new@example.com'").get().n,0);
  // A fresh configured admin receives admin privileges without an employee invitation.
  DB.db.prepare("DELETE FROM sessions WHERE user_id='admin'").run();
  DB.db.prepare("UPDATE users SET email='old-admin@example.com' WHERE id='admin'").run();
  assert.equal((await login({subject:'google-admin-sub',email:'admin@example.com'})).status,200);
  assert.equal(DB.db.prepare("SELECT role FROM users WHERE id='google-admin-sub'").get().role,'admin');
 } finally {globalThis.fetch=originalFetch;}
});

test('server clocks resist manual edits and corrections require admin review',async()=>{
 const {request,DB}=await fixture();
 const begin=await request('/api/clock-in',{method:'POST',body:{quest:'Prepare bid',description:'Pricing materials',started_at:1}});
 assert.equal(begin.status,201);
 let entry=(await request('/api/dashboard')).body.timeEntries[0];
 assert.ok(entry.started_at>1);
 assert.equal((await request('/api/clock-in',{method:'POST',body:{quest:'Other',description:'Work'}})).status,409);
 assert.equal((await request('/api/clock-out',{user:'bob',method:'POST',body:{id:entry.id}})).status,409);
 assert.equal((await request('/api/clock-out',{method:'POST',body:{id:entry.id,ended_at:999}})).status,200);
 entry=(await request('/api/dashboard')).body.timeEntries[0];
 assert.ok(entry.ended_at>999);
 const correction={entry_id:entry.id,started_at:entry.started_at-3600,ended_at:entry.ended_at,reason:'Started an hour before checking in'};
 assert.equal((await request('/api/time-requests',{user:'bob',method:'POST',body:correction})).status,403);
 assert.equal((await request('/api/time-requests',{method:'POST',body:correction})).status,201);
 assert.equal((await request('/api/dashboard')).body.timeEntries[0].started_at,entry.started_at);
 assert.equal((await request('/api/time-requests')).status,403);
 const pending=(await request('/api/time-requests',{user:'admin'})).body.requests[0];
 assert.equal((await request(`/api/time-requests/${pending.id}`,{method:'PATCH',body:{status:'approved'}})).status,403);
 assert.equal((await request(`/api/time-requests/${pending.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}})).status,200);
 assert.equal((await request('/api/dashboard')).body.timeEntries[0].started_at,correction.started_at);
 assert.equal((await request(`/api/time-requests/${pending.id}`,{user:'admin',method:'PATCH',body:{status:'rejected'}})).status,409);
 assert.equal(DB.db.prepare('SELECT original_start FROM time_requests').get().original_start,entry.started_at);
 assert.equal((await request('/api/activities',{method:'POST',body:{metric:'prep'}})).status,400);
});

test('bids need admin approval before counting or stage updates; tasks stay personal',async()=>{
 const {request}=await fixture(),record=bid();
 await request('/api/bids',{method:'POST',body:record});
 assert.equal((await request('/api/dashboard')).body.bids[0].approval_status,'pending');
 assert.equal((await request('/api/dashboard')).body.company.applied,0);
 assert.equal((await request('/api/approvals')).status,403);
 assert.equal((await request(`/api/bid-approvals/${record.id}`,{method:'PATCH',body:{status:'approved'}})).status,403);
 assert.equal((await request(`/api/bids/${record.id}`,{method:'PATCH',body:{status:'won'}})).status,409);
 assert.equal((await request('/api/approvals',{user:'admin'})).body.bids.length,1);
 assert.equal((await request(`/api/bid-approvals/${record.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}})).status,200);
 assert.equal((await request('/api/dashboard')).body.company.applied,1);
 assert.equal((await request(`/api/bid-approvals/${record.id}`,{user:'admin',method:'PATCH',body:{status:'rejected',note:'Duplicate'}})).status,409);
 const rejected=bid();await request('/api/bids',{method:'POST',body:rejected});
 assert.equal((await request(`/api/bid-approvals/${rejected.id}`,{user:'admin',method:'PATCH',body:{status:'rejected',note:'Missing scope'}})).status,200);
 assert.equal((await request('/api/dashboard')).body.company.applied,1);
 const task={id:crypto.randomUUID(),title:'Site visit',task_type:'Site visit',description:'Measured floors',next_step:'Prepare estimate'};
 assert.equal((await request('/api/tasks',{method:'POST',body:task})).status,201);
 assert.equal((await request('/api/dashboard')).body.tasks.length,1);
 assert.equal((await request('/api/dashboard',{user:'bob'})).body.tasks.length,0);
});

test('admin role management and all approval routes prevent self review and keep an audit trail',async()=>{
 const {request,DB}=await fixture();
 assert.equal((await request('/api/employee-role',{method:'PATCH',body:{user_id:'bob',role:'admin'}})).status,403);
 assert.equal((await request('/api/employee-role',{user:'admin',method:'PATCH',body:{user_id:'bob',role:'admin'}})).status,200);
 assert.equal((await request('/api/employee-role',{user:'admin',method:'PATCH',body:{user_id:'admin',role:'employee'}})).status,403);
 const record=bid();await request('/api/bids',{user:'admin',method:'POST',body:record});
 assert.equal((await request(`/api/bid-approvals/${record.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}})).status,403);
 assert.equal((await request(`/api/bid-approvals/${record.id}`,{user:'bob',method:'PATCH',body:{status:'approved'}})).status,200);
 const task={id:crypto.randomUUID(),title:'Admin work',task_type:'Administration',description:'Planning',next_step:'Follow up'};
 await request('/api/tasks',{user:'admin',method:'POST',body:task});
 let review=(await request('/api/work-reviews',{user:'admin'})).body.reviews.find(r=>r.record_id===task.id);
 assert.equal((await request(`/api/work-reviews/${review.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}})).status,403);
 assert.equal((await request(`/api/work-reviews/${review.id}`,{user:'bob',method:'PATCH',body:{status:'approved'}})).status,200);
 assert.equal((await request(`/api/work-reviews/${review.id}`,{user:'bob',method:'PATCH',body:{status:'rejected',note:'No'}})).status,409);
 await request('/api/clock-in',{user:'admin',method:'POST',body:{quest:'Planning',description:'Scheduling'}});
 const entry=(await request('/api/dashboard',{user:'admin'})).body.activeClock;
 await request('/api/clock-out',{user:'admin',method:'POST',body:{id:entry.id}});
 review=(await request('/api/work-reviews',{user:'bob'})).body.reviews.find(r=>r.record_id===entry.id);
 assert.equal((await request(`/api/work-reviews/${review.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}})).status,403);
 assert.equal((await request(`/api/work-reviews/${review.id}`,{user:'bob',method:'PATCH',body:{status:'approved'}})).status,200);
 await request('/api/time-requests',{user:'admin',method:'POST',body:{entry_id:entry.id,started_at:entry.started_at-60,ended_at:entry.started_at,reason:'Forgot to check in'}});
 const correction=(await request('/api/time-requests',{user:'bob'})).body.requests[0];
 assert.equal((await request(`/api/time-requests/${correction.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}})).status,403);
 assert.equal((await request(`/api/time-requests/${correction.id}`,{user:'bob',method:'PATCH',body:{status:'approved'}})).status,200);
 assert.equal((await request('/api/admin-audit')).status,403);
 const log=(await request('/api/admin-audit',{user:'admin'})).body.entries;
 assert.ok(log.some(e=>e.action==='PATCH /api/employee-role'&&e.outcome==='completed'));
 assert.ok(log.some(e=>e.actor_id==='admin'&&e.outcome==='denied or failed (403)'));
 assert.ok(log.some(e=>e.actor_id==='bob'&&e.action.includes('/api/work-reviews/')&&e.outcome==='completed'));
 assert.equal(DB.db.prepare('SELECT COUNT(*) AS n FROM work_reviews WHERE reviewed_by=user_id').get().n,0);
});

test('linked goals count only approved work, respect baselines, and cannot be checked off manually',async()=>{
 const {request}=await fixture();
 await request('/api/goals',{method:'POST',body:{title:'Submit two bids',next_step:'Find opportunities',metric:'applied',target:2}});
 const record=bid();await request('/api/bids',{method:'POST',body:record});
 let goal=(await request('/api/dashboard')).body.goals[0];assert.equal(goal.progress,0);assert.equal(goal.done,0);
 assert.equal((await request(`/api/goals/${goal.id}`,{method:'PATCH',body:{done:true}})).status,404);
 await request(`/api/bid-approvals/${record.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}});
 goal=(await request('/api/dashboard')).body.goals[0];assert.equal(goal.progress,1);
 await request('/api/goals',{method:'POST',body:{title:'One more bid',next_step:'Submit',metric:'applied',target:1,start_from_now:true}});
 const second=bid();await request('/api/bids',{method:'POST',body:second});await request(`/api/bid-approvals/${second.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}});
 const goals=(await request('/api/dashboard')).body.goals;assert.ok(goals.every(g=>g.done===1));assert.equal(goals.find(g=>g.title==='One more bid').progress,1);
 await request('/api/goals',{method:'POST',body:{title:'Two visits',next_step:'Arrange visits',metric:'task:Site visit',target:2}});
 const task={id:crypto.randomUUID(),title:'Visit',task_type:'Site visit',description:'Measured floors',next_step:'Estimate'};
 await request('/api/tasks',{method:'POST',body:task});
 assert.equal((await request('/api/dashboard')).body.goals.find(g=>g.title==='Two visits').progress,0);
 const review=(await request('/api/work-reviews',{user:'admin'})).body.reviews[0];await request(`/api/work-reviews/${review.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}});
 assert.equal((await request('/api/dashboard')).body.goals.find(g=>g.title==='Two visits').progress,1);
});

test('admins maintain lists and settings without changing identities or bypassing validation',async()=>{
 const {request}=await fixture();
 assert.equal((await request('/api/lists',{method:'POST',body:{list_name:'task_types',label:'New'}})).status,403);
 assert.equal((await request('/api/lists',{user:'admin',method:'POST',body:{list_name:'task_types',value:'Site visit',label:'Property inspection'}})).status,200);
 assert.equal((await request('/api/lists')).body.options.find(o=>o.value==='Site visit').label,'Property inspection');
 assert.equal((await request('/api/lists',{user:'admin',method:'POST',body:{list_name:'task_types',value:'bid',label:'Bid',active:false}})).status,400);
 assert.equal((await request('/api/settings',{user:'admin',method:'POST',body:{section:'shop',name:'New treat',points:25,cost:10}})).status,200);
 assert.equal((await request('/api/settings',{method:'POST',body:{section:'shop',name:'Free',points:0,cost:10}})).status,403);
 assert.equal((await request('/api/settings',{user:'admin',method:'POST',body:{section:'metrics',title:'Visits',label:'visits',source:'task:Site visit',goals:[1,2,5]}})).status,200);
 assert.equal((await request('/api/settings',{user:'admin',method:'POST',body:{section:'metrics',title:'Bad',label:'count',source:'tasks',goals:[2,1]}})).status,400);
 const task={id:crypto.randomUUID(),title:'Visit',task_type:'Site visit',description:'Measured',next_step:'Estimate'};await request('/api/tasks',{method:'POST',body:task});
 const review=(await request('/api/work-reviews',{user:'admin'})).body.reviews[0];await request(`/api/work-reviews/${review.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}});
 const data=(await request('/api/dashboard')).body,track=data.configuration.metrics.find(m=>m.title==='Visits');
 assert.equal(data.personal[track.id],1);assert.equal(data.company[track.id],1);
 assert.ok(data.configuration.shop.some(r=>r.name==='New treat'));
 assert.equal((await request('/api/settings',{user:'admin',method:'POST',body:{section:'ranks',id:'rank-0',name:'Starter',threshold:0,active:false}})).status,400);
});

test('admin edits to work require another reviewer and goal definitions are scoped',async()=>{
 const {request}=await fixture();
 await request('/api/employee-role',{user:'admin',method:'PATCH',body:{user_id:'bob',role:'admin'}});
 const record=bid();await request('/api/bids',{method:'POST',body:record});await request(`/api/bid-approvals/${record.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}});
 assert.equal((await request(`/api/bid-details/${record.id}`,{user:'admin',method:'PATCH',body:{...record,name:'Revised scope'}})).status,200);
 let review=(await request('/api/work-reviews',{user:'bob'})).body.reviews[0];
 assert.equal((await request(`/api/work-reviews/${review.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}})).status,403);
 assert.equal((await request('/api/dashboard')).body.bids[0].name,record.name);
 assert.equal((await request(`/api/work-reviews/${review.id}`,{user:'bob',method:'PATCH',body:{status:'approved'}})).status,200);
 assert.equal((await request('/api/dashboard')).body.bids[0].name,'Revised scope');
 const task={id:crypto.randomUUID(),title:'Visit',task_type:'Site visit',description:'Measure',next_step:'Estimate'};await request('/api/tasks',{method:'POST',body:task});
 review=(await request('/api/work-reviews',{user:'admin'})).body.reviews[0];await request(`/api/work-reviews/${review.id}`,{user:'admin',method:'PATCH',body:{status:'approved'}});
 assert.equal((await request(`/api/task-details/${task.id}`,{user:'admin',method:'PATCH',body:{...task,title:'Updated visit'}})).status,200);
 review=(await request('/api/work-reviews',{user:'bob'})).body.reviews[0];await request(`/api/work-reviews/${review.id}`,{user:'bob',method:'PATCH',body:{status:'approved'}});
 assert.equal((await request('/api/dashboard')).body.tasks[0].title,'Updated visit');
 await request('/api/goals',{method:'POST',body:{title:'A goal',next_step:'Work',metric:'applied',target:10}});
 const goal=(await request('/api/dashboard')).body.goals[0];
 assert.equal((await request(`/api/goal-definitions/${goal.id}`,{user:'admin',method:'PATCH',body:{title:'Revised target',next_step:'Work',metric:'applied',target:20,keep_baseline:true}})).status,201);
 assert.equal((await request('/api/dashboard')).body.goals[0].target,20);
});
