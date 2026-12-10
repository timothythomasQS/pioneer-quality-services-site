import { settings } from './settings.js';
import { governance, listOptions, goalValue, reviewStatement } from './governance.js';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { metrics, pointsFor, shopItems } from '../employees/catalog.js';

const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const cookieName = '__Host-pioneer-session';
const sessionSeconds = 60 * 60 * 12;
const writableMetrics = new Set(['skills','revenue','profit']);
const statuses = new Set(['submitted','won','completed','lost','withdrawn']);
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type':'application/json', 'Cache-Control':'no-store', ...headers }
});
const email = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
function text(value, name, max = 200, optional = false) {
  if (optional && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(400, `${name} is required and must be at most ${max} characters.`);
  return value.trim();
}
function date(value, name, optional = false) {
  if (optional && !value) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(400, `${name} needs a valid date.`);
  const d = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== value) fail(400, `${name} needs a valid date.`);
  return value;
}
function amount(value, name, min = 0, step = 0.01) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || Math.abs(value) > 1e9 || Math.abs(value / step - Math.round(value / step)) > 0.0001) fail(400, `${name} is invalid.`);
  return value;
}
export async function hashToken(token) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))), b => b.toString(16).padStart(2,'0')).join('');
}
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2,'0')).join('');
const sessionCookie = (token, maxAge = sessionSeconds) => `${cookieName}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const publicUser = u => ({ id:u.id, name:u.name, email:u.email, role:u.role });
const rows = async statement => (await statement.all()).results;
const run = (db, sql, ...args) => db.prepare(sql).bind(...args);
async function readBody(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) fail(415, 'Send JSON.');
  const body = await request.text();
  if (body.length > 40000) fail(413, 'Request is too large.');
  let parsed;
  try { parsed = JSON.parse(body); } catch { fail(400, 'Invalid JSON.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail(400,'Send a JSON object.');
  return parsed;
}
async function signedIn(db, request) {
  const token = request.headers.get('Cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) fail(401, 'Please sign in with Google.');
  const user = await run(db, 'SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1', await hashToken(token), Math.floor(Date.now()/1000)).first();
  if (!user) fail(401, 'Your session expired. Please sign in again.');
  return user;
}
function requireAdmin(user) { if (user.role !== 'admin') fail(403, 'Administrator access is required.'); }
async function counters(db, userId = null) {
  const where = userId ? ' WHERE user_id=?' : '';
  const args = userId ? [userId] : [];
  const [bidCounts, activityCounts, count] = await Promise.all([
    run(db, `SELECT COUNT(*) AS applied, COALESCE(SUM(status IN ('won','completed')),0) AS awarded, COALESCE(SUM(status='completed'),0) AS delivered FROM bids WHERE approval_status='approved'${userId ? ' AND user_id=?' : ''}`, ...args).first(),
    rows(run(db, `SELECT metric,SUM(amount) AS value FROM activities WHERE approval_status='approved'${userId ? ' AND user_id=?' : ''} GROUP BY metric`, ...args)),
    userId ? Promise.resolve(null) : db.prepare('SELECT COUNT(*) AS total FROM users WHERE active=1').first()
  ]);
  const out = Object.fromEntries(metrics.map(m => [m.id,0]));
  Object.assign(out,bidCounts);
  for (const entry of activityCounts) if (writableMetrics.has(entry.metric)) out[entry.metric] = entry.value;
  out.prep = (await run(db, `SELECT COALESCE(SUM(ended_at-started_at),0)/3600.0 AS hours FROM time_entries WHERE approval_status='approved' AND ended_at IS NOT NULL${userId ? ' AND user_id=?' : ''}`, ...args).first()).hours;
  out.employees = count?.total || 0;
  const config=await settings(db);
  for(const track of config.metrics){if(track.source!==track.id)out[track.id]=await goalValue(db,userId,track.source,out);}
  return out;
}
async function dashboard(db, user, selected) {
  if (selected && selected !== user.id) requireAdmin(user);
  const owner = selected || user.id;
  const profile = await run(db,'SELECT * FROM users WHERE id=? AND active=1',owner).first();
  if (!profile) fail(404,'Employee not found.');
  const [company, personal, bids, activities, goals, note, redemptions] = await Promise.all([
    counters(db), counters(db,owner),
    rows(run(db,'SELECT * FROM bids WHERE user_id=? ORDER BY created_at DESC,id DESC',owner)),
    rows(run(db,'SELECT * FROM activities WHERE user_id=? ORDER BY activity_date DESC,created_at DESC',owner)),
    rows(run(db,'SELECT * FROM goals WHERE user_id=? ORDER BY done, due_date IS NULL, due_date,created_at',owner)),
    run(db,'SELECT body FROM notes WHERE user_id=?',owner).first(),
    rows(run(db,'SELECT * FROM redemptions WHERE user_id=? ORDER BY created_at DESC',owner))
  ]);
  const updates = await rows(run(db,'SELECT bu.*,u.name AS actor_name FROM bid_updates bu JOIN bids b ON b.id=bu.bid_id JOIN users u ON u.id=bu.actor_id WHERE b.user_id=? ORDER BY bu.created_at DESC,bu.id DESC',owner));
  const timeEntries = await rows(run(db,'SELECT * FROM time_entries WHERE user_id=? ORDER BY started_at DESC',owner));
  const timeRequests = await rows(run(db,'SELECT r.*,t.quest,u.name AS employee_name FROM time_requests r JOIN time_entries t ON t.id=r.entry_id JOIN users u ON u.id=r.user_id WHERE r.user_id=? ORDER BY r.created_at DESC',owner));
  const activeClock = await run(db,'SELECT * FROM time_entries WHERE user_id=? AND ended_at IS NULL',user.id).first();
  const tasks = await rows(run(db,'SELECT * FROM tasks WHERE user_id=? ORDER BY created_at DESC',owner));
  for (const goal of goals) if(goal.metric){goal.progress=Math.max(0,await goalValue(db,owner,goal.metric,personal)-goal.baseline);goal.done=Number(goal.progress>=goal.target);}
  const options=await listOptions(db);
  const workReviews=await rows(run(db,'SELECT * FROM work_reviews WHERE user_id=? ORDER BY created_at DESC',owner));
  const configuration=await settings(db);
  return { configuration, options, workReviews, tasks, activeClock, timeEntries, timeRequests, serverNow:Math.floor(Date.now()/1000), user:publicUser(user), profile:publicUser(profile), company, personal, bids, updates, activities, goals, notes:note?.body || '', redemptions, earnedPoints:pointsFor(personal,configuration.metrics) };
}
async function handleRequest({request, env}) {
  try {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/,'');
    const method = request.method;
    if (!['GET','POST','PATCH','DELETE'].includes(method)) return json({error:'Method not allowed.'},405,{Allow:'GET, POST, PATCH, DELETE'});
    if (method !== 'GET' && request.headers.get('Origin') !== url.origin) fail(403,'Request origin is not allowed.');
    if (path === '/api/config' && method === 'GET') return json({ googleClientId:env.GOOGLE_CLIENT_ID || '', ready:Boolean(env.DB && env.GOOGLE_CLIENT_ID && env.ADMIN_EMAIL),content:env.DB?(await settings(env.DB)).content[0]:null });
    if (!env.DB || !env.GOOGLE_CLIENT_ID || !env.ADMIN_EMAIL) fail(503,'Employee sign-in is being configured. Your existing local backup is still available.');
    const db = env.DB;
    if (path === '/api/login' && method === 'POST') {
      const input = await readBody(request);
      const credential = text(input.credential,'Google credential',10000);
      let payload;
      try {
        ({payload} = await jwtVerify(credential,googleKeys,{issuer:['https://accounts.google.com','accounts.google.com'],audience:env.GOOGLE_CLIENT_ID,algorithms:['RS256'],maxTokenAge:'1h'}));
      } catch { fail(401,'Google sign-in could not be verified. Please try again.'); }
      if (payload.email_verified !== true || !payload.sub || !payload.email) fail(401,'A verified Google email is required.');
      const address = email(payload.email);
      const bootstrapAdmin = address === email(env.ADMIN_EMAIL);
      const existing = await run(db,'SELECT * FROM users WHERE id=? OR email=?',payload.sub,address).first();
      if (existing && (!existing.active || existing.id !== payload.sub)) fail(403,'This account is not permitted. Contact your administrator.');
      if (!bootstrapAdmin && !existing && !await run(db,'SELECT email FROM invitations WHERE email=?',address).first()) fail(403,'Ask your administrator to invite this Google email before signing in.');
      const name = typeof payload.name === 'string' ? payload.name.slice(0,160) : address;
      await run(db,`INSERT INTO users(id,email,name,role) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET email=excluded.email,name=excluded.name`,payload.sub,address,name,bootstrapAdmin ? 'admin':'employee').run();
      const token = newToken();
      await db.batch([
        run(db,'DELETE FROM sessions WHERE expires_at<=?',Math.floor(Date.now()/1000)),
        run(db,'DELETE FROM invitations WHERE email=?',address),
        run(db,'INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)',await hashToken(token),payload.sub,Math.floor(Date.now()/1000)+sessionSeconds)
      ]);
      return json({ok:true},200,{'Set-Cookie':sessionCookie(token)});
    }
    const user = await signedIn(db,request);
    const governed=await governance({db,user,path,method,input:method==='GET'?Object.fromEntries(url.searchParams):await readBody(request.clone()),fail,json,text});
    if(governed)return governed;
    if (path === '/api/logout' && method === 'POST') {
      const token = request.headers.get('Cookie').split(';').map(v=>v.trim()).find(v=>v.startsWith(`${cookieName}=`)).slice(cookieName.length+1);
      await run(db,'DELETE FROM sessions WHERE token_hash=?',await hashToken(token)).run();
      return json({ok:true},200,{'Set-Cookie':sessionCookie('',0)});
    }
    if (path === '/api/dashboard' && method === 'GET') return json(await dashboard(db,user,url.searchParams.get('employee')));
    if (path === '/api/employees' && method === 'GET') {
      requireAdmin(user);
      const people = await rows(db.prepare('SELECT id,email,name,role FROM users WHERE active=1 ORDER BY name'));
      const employees = await Promise.all(people.map(async p => ({...p,counters:await counters(db,p.id)})));
      return json({employees,invitations:await rows(db.prepare('SELECT email,created_at FROM invitations ORDER BY created_at DESC'))});
    }
    if (path === '/api/clock-in' && method === 'POST') {
      const input = await readBody(request);
      const quest = text(input.quest,'Quest / task name',160), description = text(input.description,'What you are working on',2000);
      const result = await run(db,`INSERT INTO time_entries(id,user_id,quest,description,started_at,approval_status) SELECT ?,?,?,?,?,'pending' WHERE NOT EXISTS(SELECT 1 FROM time_entries WHERE user_id=? AND ended_at IS NULL)`,crypto.randomUUID(),user.id,quest,description,Math.floor(Date.now()/1000),user.id).run();
      if (!result.meta.changes) fail(409,'You are already clocked in.');
      return json({ok:true},201);
    }
    if (path === '/api/clock-out' && method === 'POST') {
      const input = await readBody(request);
      const entry=await run(db,'SELECT * FROM time_entries WHERE id=? AND user_id=? AND ended_at IS NULL',text(input.id,'Time entry',36),user.id).first();
      if(!entry)fail(409,'This timer has already stopped or is not yours.');
      const endedAt=Math.floor(Date.now()/1000);
      const results=await db.batch([
        run(db,"UPDATE time_entries SET ended_at=?,approval_status='pending' WHERE id=? AND user_id=? AND ended_at IS NULL",endedAt,entry.id,user.id),
        run(db,"INSERT INTO work_reviews(id,kind,record_id,user_id,submitted_by,details) SELECT ?,'time',?,?,?,? WHERE changes()=1",crypto.randomUUID(),entry.id,user.id,user.id,JSON.stringify({title:entry.quest,description:entry.description,started_at:entry.started_at,ended_at:endedAt}))
      ]);
      if (!results[0].meta.changes) fail(409,'This timer has already stopped or is not yours.');
      return json({ok:true});
    }
    if (path === '/api/time-requests' && method === 'GET') {
      requireAdmin(user);
      return json({requests:await rows(db.prepare("SELECT r.*,t.quest,u.name AS employee_name FROM time_requests r JOIN time_entries t ON t.id=r.entry_id JOIN users u ON u.id=r.user_id WHERE r.status='pending' ORDER BY r.created_at"))});
    }
    if (path === '/api/time-requests' && method === 'POST') {
      const input = await readBody(request);
      const entry = await run(db,'SELECT * FROM time_entries WHERE id=?',text(input.entry_id,'Time entry',36)).first();
      if (!entry || entry.ended_at === null) fail(400,'Clock out before requesting a correction.');
      if(entry.user_id!==user.id)requireAdmin(user);
      const start = input.started_at, end = input.ended_at, now = Math.floor(Date.now()/1000);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > now) fail(400,'Enter valid start and end times in the past.');
      const reason = text(input.reason,'Reason for correction',2000);
      const result = await run(db,`INSERT INTO time_requests(id,entry_id,user_id,reason,original_start,original_end,requested_start,requested_end,created_at,submitted_by) SELECT ?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM time_requests WHERE entry_id=? AND status='pending')`,crypto.randomUUID(),entry.id,entry.user_id,reason,entry.started_at,entry.ended_at,start,end,now,user.id,entry.id).run();
      if (!result.meta.changes) fail(409,'A correction is already awaiting approval.');
      return json({ok:true},201);
    }
    const timeRequestMatch = path.match(/^\/api\/time-requests\/([a-f0-9-]{36})$/);
    if (timeRequestMatch && method === 'PATCH') {
      requireAdmin(user);
      const input = await readBody(request);
      if (!['approved','rejected'].includes(input.status)) fail(400,'Choose approve or reject.');
      const id = timeRequestMatch[1];
      const correction=await run(db,'SELECT user_id,submitted_by FROM time_requests WHERE id=?',id).first();
      if(correction?.user_id===user.id||correction?.submitted_by===user.id)fail(403,'A different administrator must review your time correction.');
      const results = await db.batch([
        run(db,"UPDATE time_requests SET status=?,reviewer_id=?,reviewed_at=? WHERE id=? AND status='pending'",input.status,user.id,Math.floor(Date.now()/1000),id),
        run(db,`UPDATE time_entries SET started_at=(SELECT requested_start FROM time_requests WHERE id=?),ended_at=(SELECT requested_end FROM time_requests WHERE id=?) WHERE id=(SELECT entry_id FROM time_requests WHERE id=? AND status='approved') AND changes()=1`,id,id,id)
      ]);
      if (!results[0].meta.changes) fail(409,'This request has already been reviewed.');
      return json({ok:true});
    }
    if (path === '/api/invitations' && method === 'POST') {
      requireAdmin(user);
      const input = await readBody(request);
      const address = email(input.email);
      if (address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) fail(400,'Enter a valid Google email address.');
      await run(db,'INSERT INTO invitations(email,invited_by) VALUES(?,?) ON CONFLICT(email) DO NOTHING',address,user.id).run();
      return json({ok:true},201);
    }
    const taskEdit=path.match(/^\/api\/task-details\/([a-f0-9-]{36})$/);
    if ((path === '/api/tasks' && method === 'POST')||(taskEdit&&method==='PATCH')) {
      const input = await readBody(request);
      const id = taskEdit?taskEdit[1]:text(input.id,'Task ID',36);
      if (!/^[a-f0-9-]{36}$/.test(id)) fail(400,'Invalid task ID.');
      const title=text(input.title,'Task name',160), type=text(input.task_type,'Task type',100), description=text(input.description,'Description',2000), next=text(input.next_step,'Next step',500);
      if(!await run(db,"SELECT value FROM list_options WHERE list_name='task_types' AND value=? AND active=1 AND value<>'bid'",type).first())fail(400,'Choose an active task type.');
      const existing=await run(db,'SELECT user_id FROM tasks WHERE id=?',id).first();
      if(taskEdit){
        if(!existing)fail(404,'Task not found.');if(existing.user_id!==user.id)requireAdmin(user);
        if(await run(db,"SELECT id FROM work_reviews WHERE record_id=? AND status='pending'",id).first())fail(409,'Review the pending work before requesting an edit.');
        await reviewStatement(db,'task_edit',id,existing.user_id,user.id,{title,task_type:type,description,next_step:next}).run();return json({ok:true});
      }
      if(existing){if(existing.user_id!==user.id)fail(409,'Task ID already used.');return json({ok:true});}
      await db.batch([
        run(db,"INSERT INTO tasks(id,user_id,title,task_type,description,next_step,approval_status) VALUES(?,?,?,?,?,?,'pending')",id,user.id,title,type,description,next),
        reviewStatement(db,'task',id,user.id,user.id,{title,task_type:type,description,next_step:next})
      ]);
      return json({ok:true},201);
    }
    if (path === '/api/approvals' && method === 'GET') {
      requireAdmin(user);
      return json({bids:await rows(db.prepare("SELECT b.*,u.name AS employee_name FROM bids b JOIN users u ON u.id=b.user_id WHERE approval_status='pending' ORDER BY b.created_at")),rewards:await rows(db.prepare("SELECT r.*,u.name AS employee_name FROM redemptions r JOIN users u ON u.id=r.user_id WHERE status='requested' ORDER BY r.created_at"))});
    }
    const approvalMatch = path.match(/^\/api\/bid-approvals\/([a-f0-9-]{36})$/);
    if (approvalMatch && method === 'PATCH') {
      requireAdmin(user);
      const input=await readBody(request);
      if (!['approved','rejected'].includes(input.status)) fail(400,'Choose approve or reject.');
      const owner=await run(db,'SELECT user_id FROM bids WHERE id=?',approvalMatch[1]).first();
      if(owner?.user_id===user.id)fail(403,'A different administrator must review your bid.');
      const note=text(input.note,'Review note',2000,input.status==='approved');
      const result=await run(db,"UPDATE bids SET approval_status=?,reviewed_by=?,review_note=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND approval_status='pending'",input.status,user.id,note,approvalMatch[1]).run();
      if (!result.meta.changes) fail(409,'This bid has already been reviewed.');
      return json({ok:true});
    }
    const bidEdit=path.match(/^\/api\/bid-details\/([a-f0-9-]{36})$/);
    if ((path === '/api/bids' && method === 'POST')||(bidEdit&&method==='PATCH')) {
      const b = await readBody(request);
      const id = bidEdit?bidEdit[1]:text(b.id,'Submission ID',36);
      if (!/^[a-f0-9-]{36}$/.test(id)) fail(400,'Invalid submission ID.');
      const name = text(b.name,'Bid name',160), client = text(b.client,'Client or organization',160);
      const work = text(b.work_type,'Type of work',100), description = text(b.description,'Description',2000);
      if(!await run(db,"SELECT value FROM list_options WHERE list_name='work_types' AND value=? AND active=1",work).first())fail(400,'Choose an active work type.');
      const submitted = date(b.submitted_date,'Submission date'), award = date(b.award_date,'Expected award date');
      if (award < submitted) fail(400,'Expected award date must be on or after submission.');
      const next = text(b.next_step,'Next step',500), nextDate = date(b.next_step_date,'Follow-up date',true);
      const value = b.amount == null ? null : amount(b.amount,'Bid value');
      const existing = await run(db,'SELECT user_id FROM bids WHERE id=?',id).first();
      if(bidEdit){
        if(!existing)fail(404,'Bid not found.');if(existing.user_id!==user.id)requireAdmin(user);
        if(await run(db,"SELECT id FROM work_reviews WHERE record_id=? AND status='pending'",id).first())fail(409,'Review the pending change before requesting an edit.');
        await reviewStatement(db,'bid_edit',id,existing.user_id,user.id,{title:name,name,client,work_type:work,description,submitted_date:submitted,award_date:award,next_step:next,next_step_date:nextDate,amount:value}).run();return json({ok:true});
      }
      if (existing) { if(existing.user_id !== user.id) fail(409,'Submission ID already used.'); return json({ok:true,id}); }
      await run(db,'INSERT INTO bids(id,user_id,name,client,work_type,description,submitted_date,award_date,next_step,next_step_date,amount,approval_status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',id,user.id,name,client,work,description,submitted,award,next,nextDate,value,'pending').run();
      return json({ok:true,id},201);
    }
    const bidMatch = path.match(/^\/api\/bids\/([a-f0-9-]{36})$/);
    if (bidMatch && method === 'PATCH') {
      const bid = await run(db,'SELECT * FROM bids WHERE id=?',bidMatch[1]).first();
      if (!bid) fail(404,'Bid not found.');
      if (bid.approval_status !== 'approved') fail(409,'An administrator must approve this bid before stage updates.');
      if (bid.user_id !== user.id) requireAdmin(user);
      const input = await readBody(request);
      if (!statuses.has(input.status)) fail(400,'Choose a valid bid stage.');
      if (input.status === 'completed' && !['won','completed'].includes(bid.status)) fail(400,'Record the contract award before completing the work.');
      const note = text(input.note,'Update details',2000), next = text(input.next_step,'Next step',500), nextDate = date(input.next_step_date,'Next step date',true);
      if(await run(db,"SELECT id FROM work_reviews WHERE kind='bid_update' AND record_id=? AND status='pending'",bid.id).first())fail(409,'This bid already has a stage update awaiting approval.');
      await reviewStatement(db,'bid_update',bid.id,bid.user_id,user.id,{title:bid.name,previous_status:bid.status,status:input.status,note,next_step:next,next_step_date:nextDate}).run();
      return json({ok:true});
    }
    if (path === '/api/activities' && method === 'POST') {
      const input = await readBody(request);
      if (!writableMetrics.has(input.metric)) fail(400,'Use the bid form for submissions, awards, and completed contracts.');
      const value = amount(input.amount,'Amount',input.metric === 'profit' ? -1e9 : 0.01,['buyers','skills'].includes(input.metric) ? 1 : input.metric === 'prep' ? 0.25 : 0.01);
      const id = text(input.id,'Activity ID',36);
      if (!/^[a-f0-9-]{36}$/.test(id)) fail(400,'Invalid activity ID.');
      const title = text(input.title,'Activity name',160), description = text(input.description,'Activity details',2000), day = date(input.activity_date,'Activity date');
      const existing = await run(db,'SELECT user_id FROM activities WHERE id=?',id).first();
      if (existing) {if(existing.user_id !== user.id) fail(409,'Activity ID already used.');return json({ok:true});}
      await db.batch([
        run(db,"INSERT INTO activities(id,user_id,metric,title,description,activity_date,amount,approval_status) VALUES(?,?,?,?,?,?,?,'pending')",id,user.id,input.metric,title,description,day,value),
        reviewStatement(db,'activity',id,user.id,user.id,{title,metric:input.metric,description,activity_date:day,amount:value})
      ]);
      return json({ok:true},201);
    }
    const goalDefinitionMatch=path.match(/^\/api\/goal-definitions\/([a-f0-9-]{36})$/);
    if ((path === '/api/goals' && method === 'POST') || (goalDefinitionMatch && method==='PATCH')) {
      const input = await readBody(request);
      const existingGoal=goalDefinitionMatch?await run(db,'SELECT * FROM goals WHERE id=?',goalDefinitionMatch[1]).first():null;
      if(goalDefinitionMatch&&!existingGoal)fail(404,'Goal not found.');
      const owner=existingGoal?.user_id||user.id;if(owner!==user.id)requireAdmin(user);
      const metric=input.metric||null;
      if(metric&&!['applied','awarded','delivered','prep','skills','revenue','profit','tasks'].includes(metric)){
        if(!metric.startsWith('task:')||!await run(db,"SELECT value FROM list_options WHERE list_name='task_types' AND value=? AND value<>'bid'",metric.slice(5)).first())fail(400,'Choose a valid progress measure.');
      }
      const target=metric?amount(input.target,'Goal target',0.01):null;
      const baseline=existingGoal&&input.keep_baseline===true&&existingGoal.metric===metric?existingGoal.baseline:metric&&input.start_from_now===true?await goalValue(db,owner,metric,await counters(db,owner)):0;
      await run(db,'INSERT INTO goals(id,user_id,title,due_date,next_step,metric,target,baseline) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,due_date=excluded.due_date,next_step=excluded.next_step,metric=excluded.metric,target=excluded.target,baseline=excluded.baseline',existingGoal?.id||crypto.randomUUID(),owner,text(input.title,'Goal',160),date(input.due_date,'Due date',true),text(input.next_step,'Next step',500),metric,target,baseline).run();
      return json({ok:true},201);
    }
    const goalMatch = path.match(/^\/api\/goals\/([a-f0-9-]{36})$/);
    if (goalMatch && method === 'PATCH') {
      const input = await readBody(request);
      if (typeof input.done !== 'boolean') fail(400,'Invalid goal status.');
      const result = await run(db,'UPDATE goals SET done=? WHERE id=? AND user_id=? AND metric IS NULL',Number(input.done),goalMatch[1],user.id).run();
      if (!result.meta.changes) fail(404,'Goal not found.');
      return json({ok:true});
    }
    if (path === '/api/notes' && method === 'POST') {
      const input = await readBody(request);
      const owner=input.user_id||user.id;if(owner!==user.id)requireAdmin(user);
      await run(db,'INSERT INTO notes(user_id,body) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET body=excluded.body',owner,text(input.body,'Notes',20000,true)).run();
      return json({ok:true});
    }
    if (path === '/api/redemptions' && method === 'POST') {
      const input = await readBody(request), configuration=await settings(db), item = configuration.shop.find(i=>i.id===input.item&&i.active);
      if (!item) fail(400,'Unknown reward.');
      const earned = pointsFor(await counters(db,user.id),configuration.metrics);
      if (earned < 100) fail(400,'Earn 100 skill points to open the shop.');
      // The balance check and insert are one SQL statement, preventing concurrent overspending.
      const result = await run(db,`INSERT INTO redemptions(id,user_id,item_id,points,item_name,item_cost) SELECT ?,?,?,?,?,? WHERE ? - COALESCE((SELECT SUM(points) FROM redemptions WHERE user_id=?),0) >= ?`,crypto.randomUUID(),user.id,item.id,item.points,item.name,item.cost,earned,user.id,item.points).run();
      if (!result.meta.changes) fail(409,'Not enough available skill points.');
      return json({ok:true},201);
    }
    const redemptionMatch = path.match(/^\/api\/redemptions\/([a-f0-9-]{36})$/);
    if (redemptionMatch && method === 'PATCH') {
      requireAdmin(user);
      const reward=await run(db,'SELECT user_id FROM redemptions WHERE id=?',redemptionMatch[1]).first();
      if(reward?.user_id===user.id)fail(403,'A different administrator must fulfill your reward.');
      const result = await run(db,"UPDATE redemptions SET status='fulfilled' WHERE id=?",redemptionMatch[1]).run();
      if (!result.meta.changes) fail(404,'Reward request not found.');
      return json({ok:true});
    }
    fail(404,'Not found.');
  } catch(error) {
    if (error instanceof HttpError) return json({error:error.message},error.status);
    console.error('Employee Hub request failed',error.name);
    return json({error:'The request could not be completed. Please try again.'},500);
  }
}

// Record privileged requests before execution; a started entry remains visible if a request is interrupted.
export async function onRequest(context) {
 const {request,env}=context,url=new URL(request.url),path=url.pathname;
 let auditId=null;
 if(env.DB&&path!=='/api/login'&&path!=='/api/admin-audit'){
  let actor;
  try{actor=await signedIn(env.DB,request);}catch{}
  const privilegedRead=request.method==='GET'&&(['/api/employees','/api/approvals','/api/work-reviews','/api/time-requests','/api/settings','/api/lists'].includes(path)||(path==='/api/dashboard'&&url.searchParams.has('employee')));
  if(actor?.role==='admin'&&(request.method!=='GET'||privilegedRead)){
   try{
    let details=request.method==='GET'?Object.fromEntries(url.searchParams):await readBody(request.clone());
    const targetMatch=path.match(/^\/api\/(bid-approvals|work-reviews|time-requests|bid-details|task-details|goal-definitions|redemptions)\/([a-f0-9-]{36})$/);
    const auditTables={'bid-approvals':'bids','bid-details':'bids','work-reviews':'work_reviews','time-requests':'time_requests','task-details':'tasks','goal-definitions':'goals','redemptions':'redemptions'};
    if(targetMatch){
      const record=await run(env.DB,`SELECT * FROM ${auditTables[targetMatch[1]]} WHERE id=?`,targetMatch[2]).first();
      if(record){const owner=await run(env.DB,'SELECT name FROM users WHERE id=?',record.user_id).first();details={...details,record_name:record.name||record.title||record.item_name||(record.details?JSON.parse(record.details).title:'')||record.entry_id||record.id,employee_name:owner?.name};}
    }
    if(path==='/api/employee-role'){const person=await run(env.DB,'SELECT name,role FROM users WHERE id=?',details.user_id||'').first();if(person)details={...details,employee_name:person.name,previous_role:person.role};}
    const audit=await run(env.DB,'INSERT INTO admin_audit(actor_id,actor_name,action,details) VALUES(?,?,?,?) RETURNING id',actor.id,actor.name,`${request.method} ${path}`,JSON.stringify(details)).first();
    auditId=audit.id;
   }catch{return json({error:'The admin action could not be logged. Please try again.'},503);}
  }
 }
 const response=await handleRequest(context);
 if(auditId!==null){
  try{await run(env.DB,'UPDATE admin_audit SET outcome=? WHERE id=?',response.ok?'completed':`denied or failed (${response.status})`,auditId).run();}
  catch{console.error('Admin audit outcome could not be recorded');}
 }
 return response;
}
