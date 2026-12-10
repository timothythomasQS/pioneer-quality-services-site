import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {onRequest,hashToken} from '../lib/api.js';
import {generateKeyPair, exportJWK, SignJWT} from 'jose';
const origin='https://www.pioneerqualityservicesllc.com';
class D1 {
 constructor(){this.db=new DatabaseSync(':memory:');this.db.exec(readFileSync(new URL('../migrations/0001_employee_hub.sql',import.meta.url),'utf8'));this.db.exec(readFileSync(new URL('../migrations/0002_time_tracking.sql',import.meta.url),'utf8'));this.db.exec(readFileSync(new URL('../migrations/0003_task_approvals.sql',import.meta.url),'utf8'));}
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
 assert.equal((await request(`/api/bids/${record.id}`,{user:'admin',method:'PATCH',body:update})).status,200);
 const result=(await request('/api/dashboard')).body;
 assert.equal(result.personal.applied,1);assert.equal(result.personal.awarded,1);assert.equal(result.personal.delivered,1);
 assert.equal(result.updates.length,2);assert.ok(result.updates.some(u=>u.actor_name==='admin'));
});
test('activity records credit only their authenticated owner and require supporting details',async()=>{
 const {request}=await fixture();
 const activity={id:crypto.randomUUID(),metric:'skills',title:'Estimate',description:'Site walk and pricing',amount:1,activity_date:'2026-12-10',user_id:'bob'};
 assert.equal((await request('/api/activities',{method:'POST',body:activity})).status,201);
 assert.equal((await request('/api/activities',{method:'POST',body:activity})).status,200);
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
  DB.db.prepare("DELETE FROM users WHERE id='admin'").run();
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
 assert.equal((await request('/api/time-requests',{user:'bob',method:'POST',body:correction})).status,400);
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
