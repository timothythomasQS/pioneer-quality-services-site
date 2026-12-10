import {settings,saveSetting} from './settings.js';
const run=(db,sql,...args)=>db.prepare(sql).bind(...args);
const rows=async statement=>(await statement.all()).results;
export function reviewStatement(db,kind,recordId,owner,actor,details={}) {
 return run(db,'INSERT INTO work_reviews(id,kind,record_id,user_id,submitted_by,details) VALUES(?,?,?,?,?,?)',crypto.randomUUID(),kind,recordId,owner,actor,JSON.stringify(details));
}
export async function listOptions(db) {
 return rows(db.prepare('SELECT * FROM list_options ORDER BY list_name,rowid'));
}
export async function goalValue(db,owner,metric,counters) {
 if(metric==='tasks') return (await run(db,"SELECT COUNT(*) AS total FROM tasks WHERE (? IS NULL OR user_id=?) AND approval_status='approved'",owner,owner).first()).total;
 if(metric?.startsWith('task:')) return (await run(db,"SELECT COUNT(*) AS total FROM tasks WHERE (? IS NULL OR user_id=?) AND task_type=? AND approval_status='approved'",owner,owner,metric.slice(5)).first()).total;
 return counters[metric] || 0;
}
export async function governance({db,user,path,method,input,fail,json,text}) {
 const admin=()=>{if(user.role!=='admin')fail(403,'Administrator access is required.');};
 if(path==='/api/settings'&&method==='GET'){admin();return json(await settings(db));}
 if(path==='/api/settings'&&method==='POST'){admin();return json({item:await saveSetting(db,input,{fail,text})});}
 if(path==='/api/admin-audit'&&method==='GET'){
  admin();const before=Number(input.before)||Number.MAX_SAFE_INTEGER;
  return json({entries:await rows(run(db,'SELECT * FROM admin_audit WHERE id<? ORDER BY id DESC LIMIT 50',before))});
 }
 if(path==='/api/lists'&&method==='GET')return json({options:await listOptions(db)});
 if(path==='/api/lists'&&method==='POST'){
  admin();if(!['task_types','work_types'].includes(input.list_name))fail(400,'Choose a supported list.');
  const label=text(input.label,'Option label',100),value=input.value?text(input.value,'Option',100):crypto.randomUUID();
  const existing=await run(db,'SELECT * FROM list_options WHERE list_name=? AND value=?',input.list_name,value).first();
  if(input.value&&!existing)fail(404,'Option not found.');
  const active=input.active===false?0:1;
  if(value==='bid'&&!active)fail(400,'The bid workflow must remain available. You can rename its label.');
  await run(db,'INSERT INTO list_options(list_name,value,label,active) VALUES(?,?,?,?) ON CONFLICT(list_name,value) DO UPDATE SET label=excluded.label,active=excluded.active',input.list_name,value,label,active).run();
  return json({ok:true});
 }
 if(path==='/api/employee-role'&&method==='PATCH'){
  admin();if(!['admin','employee'].includes(input.role))fail(400,'Choose admin or employee.');
  if(input.user_id===user.id)fail(403,'Another administrator must change your role.');
  const result=await run(db,"UPDATE users SET role=? WHERE id=? AND active=1 AND (role<>'admin' OR ?='admin' OR (SELECT COUNT(*) FROM users WHERE role='admin' AND active=1)>1)",input.role,text(input.user_id,'Employee',200),input.role).run();
  if(!result.meta.changes)fail(409,'Employee not found or this is the last administrator.');
  return json({ok:true});
 }
 if(path==='/api/work-reviews'&&method==='GET'){
  admin();return json({reviews:await rows(db.prepare("SELECT r.*,u.name AS employee_name,a.name AS submitter_name FROM work_reviews r JOIN users u ON u.id=r.user_id JOIN users a ON a.id=r.submitted_by WHERE r.status='pending' ORDER BY r.created_at"))});
 }
 const match=path.match(/^\/api\/work-reviews\/([a-f0-9-]{36})$/);
 if(match&&method==='PATCH'){
  admin();const review=await run(db,'SELECT * FROM work_reviews WHERE id=?',match[1]).first();
  if(!review||review.status!=='pending')fail(409,'This work has already been reviewed.');
  if(review.user_id===user.id||review.submitted_by===user.id)fail(403,'A different administrator must review this work.');
  if(!['approved','rejected'].includes(input.status))fail(400,'Choose approve or reject.');
  const note=text(input.note,'Review note',2000,input.status==='approved');
  const statements=[run(db,"UPDATE work_reviews SET status=?,reviewed_by=?,review_note=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'",input.status,user.id,note,review.id)];
  const payload=JSON.parse(review.details);
  const tables={task:'tasks',time:'time_entries',activity:'activities'};
  if(tables[review.kind]) statements.push(run(db,`UPDATE ${tables[review.kind]} SET approval_status=? WHERE id=? AND changes()=1`,input.status,review.record_id));
  else if(review.kind==='task_edit'&&input.status==='approved') statements.push(run(db,"UPDATE tasks SET title=?,task_type=?,description=?,next_step=?,approval_status='approved' WHERE id=? AND changes()=1",payload.title,payload.task_type,payload.description,payload.next_step,review.record_id));
  else if(review.kind==='bid_edit'&&input.status==='approved') statements.push(run(db,"UPDATE bids SET name=?,client=?,work_type=?,description=?,submitted_date=?,award_date=?,next_step=?,next_step_date=?,amount=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND changes()=1",payload.name,payload.client,payload.work_type,payload.description,payload.submitted_date,payload.award_date,payload.next_step,payload.next_step_date,payload.amount,review.record_id));
  else if(review.kind==='bid_update'&&input.status==='approved'){
   const bid=await run(db,'SELECT * FROM bids WHERE id=?',review.record_id).first();
   if(bid.status!==payload.previous_status)fail(409,'The bid stage changed. Reject this outdated request.');
   statements.push(run(db,'UPDATE bids SET status=?,next_step=?,next_step_date=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND changes()=1',payload.status,payload.next_step,payload.next_step_date,review.record_id));
   statements.push(run(db,'INSERT INTO bid_updates(id,bid_id,actor_id,status,note,next_step,next_step_date) SELECT ?,?,?,?,?,?,? WHERE changes()=1',crypto.randomUUID(),review.record_id,review.submitted_by,payload.status,payload.note,payload.next_step,payload.next_step_date));
  }
  const results=await db.batch(statements);
  if(!results[0].meta.changes)fail(409,'This work has already been reviewed.');
  return json({ok:true});
 }
 return null;
}
