import {metrics, groups, sampleRewards, shopItems, titleRanks, pointsFor} from './catalog.js';
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dollars = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2});
const number = new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const fmt = (m,v) => m.money ? dollars.format(v || 0) : number.format(v || 0);
const day = value => value ? new Date(`${value.slice(0,10)}T12:00:00`).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}) : 'Not set';
const today = () => { const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const empty = text => `<p class="empty">${esc(text)}</p>`;
const stageNames = {submitted:'Awaiting decision',won:'Awarded',completed:'Completed',lost:'Not awarded',withdrawn:'Withdrawn'};
let data, currentView='company', selectedEmployee='', loadVersion=0;
let googleClientId='';
function message(text='',error=false) { $('message').textContent=text;$('message').classList.toggle('error',error); }
async function api(path,options={}) {
  const response=await fetch(`/api/${path}`,{credentials:'same-origin',...options,headers:{'Content-Type':'application/json',...options.headers}});
  let result;
  try { result=await response.json(); } catch { throw new Error('The Employee Hub service is not available yet. Please try again later.'); }
  if (!response.ok) {
    if (response.status===401 && path!=='login') signedOut();
    throw new Error(result.error || 'The request failed.');
  }
  return result;
}
const post=(path,body,method='POST')=>api(path,{method,body:JSON.stringify(body)});
function signedOut() {
  data=null;selectedEmployee='';currentView='company';loadVersion++;
  $('workspace').hidden=true;$('signout').hidden=true;$('signin').hidden=false;$('identity').textContent='';
  for(const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  for(const id of ['bids','activities','goals','redemptions','employees','invitations','time-entries','time-requests','time-approvals','active-clock','tasks','bid-approvals','reward-approvals','personal-tracks','company-tracks','company-summary','personal-summary']) $(id).replaceChildren();
  $('notes').value='';
}
function stat(label,value) { return `<div class="stat"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`; }
function summary(counters,personal=false) {
  return stat('Bids submitted',number.format(counters.applied))+stat('Contracts won',number.format(counters.awarded))+stat('Contracts completed',number.format(counters.delivered))+stat(personal?'Skill points earned':'Team members',number.format(personal?pointsFor(counters):counters.employees));
}
function tracks(counters,personal=false) {
  return metrics.filter(m=>m.id!=='score' && (!personal || m.id!=='employees')).map(m=>{
    const value=counters[m.id] || 0,next=m.goals.find(g=>g>value),prior=m.goals.filter(g=>g<=value).at(-1)||0;
    const percentage=next?Math.max(0,Math.min(100,(value-prior)/(next-prior)*100)):100;
    return `<article class="track"><div class="track-top"><h3>${esc(m.title)}</h3><strong>${esc(fmt(m,value))}</strong></div><div class="milestones">${m.goals.map(g=>`<span class="${value>=g?'done':''}">${value>=g?'✓ ':''}${esc(fmt(m,g))}</span>`).join('')}</div><progress max="100" value="${percentage}" aria-label="${esc(m.title)} progress to next milestone"></progress><div class="muted">${next?`${esc(fmt(m,next-value))} to the next milestone`:'All milestones reached'}</div></article>`;
  }).join('');
}
function companyRewards() {
  return Object.entries(groups).map(([id,title])=>`<article class="track"><h3>${esc(title)}</h3>${sampleRewards.filter(r=>r.group===id).map(r=>`<div class="history"><span class="badge ${data.company.profit>=r.target?'good':''}">${data.company.profit>=r.target?'Milestone reached':'In progress'}</span><p>${esc(r.name)}</p><span class="muted">${dollars.format(r.target)} profit milestone · ${dollars.format(r.cost)} spending cap</span></div>`).join('')}</article>`).join('');
}
function render() {
  $('signin').hidden=true;$('workspace').hidden=false;$('signout').hidden=false;
  $('identity').textContent=`${data.user.name}${data.user.role==='admin'?' · Admin':''}`;
  $('tab-employees').hidden=data.user.role!=='admin';
  $('company-summary').innerHTML=summary(data.company);$('company-tracks').innerHTML=tracks(data.company);$('company-rewards').innerHTML=companyRewards();
  const own=data.profile.id===data.user.id;
  $('personal-title').textContent=own?'My progress':`${data.profile.name}’s progress`;
  $('personal-eyebrow').textContent=own?'YOUR CONTRIBUTION':'EMPLOYEE DETAIL · ADMIN VIEW';
  $('personal-subtitle').textContent=data.profile.email;
  $('personal-summary').innerHTML=summary(data.personal,true);$('personal-tracks').innerHTML=tracks(data.personal,true);
  $('bids').innerHTML=data.bids.map(b=>`<article class="record"><div class="record-header"><div><h3>${esc(b.name)}</h3><span class="muted">${esc(b.client)} · ${esc(b.work_type)}</span></div><span class="badge ${['won','completed'].includes(b.status)?'good':''}">${esc(b.approval_status==='pending'?'Awaiting admin approval':b.approval_status==='rejected'?'Rejected':stageNames[b.status])}</span></div><p>${esc(b.description)}</p><div class="record-meta"><span>Submitted ${day(b.submitted_date)}</span><span>Expected award ${day(b.award_date)}</span>${b.amount==null?'':`<span>Bid value ${dollars.format(b.amount)}</span>`}</div><div class="next-step"><strong>Next step</strong><p>${esc(b.next_step)}</p>${b.next_step_date?`<span class="muted">Follow up ${day(b.next_step_date)}</span>`:''}</div>${b.approval_status==='approved'?`<button class="quiet" data-update="${esc(b.id)}">Record stage update</button>`:''}${b.review_note?`<p>Admin review: ${esc(b.review_note)}</p>`:''}${renderHistory(b.id)}</article>`).join('')||empty('No bids recorded yet. Submit your first bid to start the pipeline.');
  $('activities').innerHTML=data.activities.filter(a=>metrics.some(m=>m.id===a.metric)).map(a=>`<article class="record"><div class="record-header"><div><h3>${esc(a.title)}</h3><span class="muted">${esc(metrics.find(m=>m.id===a.metric)?.title)} · ${day(a.activity_date)}</span></div><span class="badge">${esc(fmt(metrics.find(m=>m.id===a.metric),a.amount))}</span></div><p>${esc(a.description)}</p></article>`).join('')||empty('Credentials, revenue, and profit will appear here.');
  $('goals').innerHTML=data.goals.map(g=>`<label class="goal ${g.done?'completed':''}"><input type="checkbox" data-goal="${esc(g.id)}" ${g.done?'checked':''} ${own?'':'disabled'}><span><strong>${esc(g.title)}</strong><span class="muted"><br>${esc(g.next_step)}${g.due_date?`<br>Due ${day(g.due_date)}`:''}</span></span></label>`).join('')||empty('Set a clear goal and its next step.');
  $('notes').value=data.notes;$('notes').readOnly=!own;$('save-notes').hidden=!own;$('new-goal').hidden=!own;
  const spent=data.redemptions.reduce((sum,r)=>sum+r.points,0),balance=Math.max(0,data.earnedPoints-spent);
  const rank=titleRanks.filter(([threshold])=>data.earnedPoints>=threshold).at(-1)[1];
  $('wallet').textContent=`${rank} · ${number.format(balance)} SP available`;
  $('shop').innerHTML=shopItems.map(item=>`<article class="track"><h3>${esc(item.name)}</h3><p class="muted">Up to ${dollars.format(item.cost)}</p><span class="shop-price">${item.points} SP</span><div class="shop-actions"><button class="quiet" data-redeem="${item.id}" ${!own||data.earnedPoints<100||balance<item.points?'disabled':''}>Request reward</button></div></article>`).join('');
  $('redemptions').innerHTML=data.redemptions.map(r=>`<article class="record"><div class="record-header"><div><h3>${esc(shopItems.find(i=>i.id===r.item_id)?.name)}</h3><span class="muted">${r.points} SP · ${day(r.created_at)} · ${esc(r.status)}</span></div></div></article>`).join('')||empty('No reward requests yet.');
  $('tasks').innerHTML=(data.tasks||[]).map(t=>`<article class="record"><h3>${esc(t.title)}</h3><span class="badge">${esc(t.task_type)}</span><p>${esc(t.description)}</p><p>Next step: ${esc(t.next_step)}</p></article>`).join('')||empty('No tasks submitted yet.');
  renderTime();
  showView(currentView);
}
function renderHistory(id) {
  const updates=data.updates.filter(u=>u.bid_id===id);
  return updates.length?`<details><summary>Stage history (${updates.length})</summary>${updates.map(u=>`<div class="history"><strong>${stageNames[u.status]}</strong><p>${esc(u.note)}</p><p class="muted">Next: ${esc(u.next_step)}${u.next_step_date?` · ${day(u.next_step_date)}`:''}</p><span class="muted">${esc(u.actor_name)} · ${day(u.created_at)}</span></div>`).join('')}</details>`:'';
}
function showView(view) {
  if(view==='employees'&&data?.user.role!=='admin') view='company';
  currentView=view;
  const admin=view==='employees';
  $('work-clock').hidden=admin;$('new-bid').hidden=admin;
  if(admin&&selectedEmployee)$('admin-detail').append($('personal-view'));
  else $('workspace').insertBefore($('personal-view'),$('employees-view'));
  for(const [id,section] of [['company','company-view'],['mine','personal-view'],['employees','employees-view']]) {
    const active=id===view;$(section).hidden=!active;$(`tab-${id}`).setAttribute('aria-selected',String(active));$(`tab-${id}`).tabIndex=active?0:-1;
  }
  if(admin&&selectedEmployee)$('personal-view').hidden=false;
}
async function refresh(employee=selectedEmployee) {
  const version=++loadVersion;
  const result=await api(`dashboard${employee?`?employee=${encodeURIComponent(employee)}`:''}`);
  if(version!==loadVersion)return;
  selectedEmployee=employee;data=result;render();
}
async function loadEmployees() {
  const result=await api('employees');
  const approvals=await api('time-requests');
  const queue=await api('approvals');
  $('bid-approvals').innerHTML=queue.bids.map(b=>`<article class="record"><h3>${esc(b.name)}</h3><p>${esc(b.employee_name)} · ${esc(b.client)} · ${esc(b.work_type)}</p><p>${esc(b.description)}</p><p>Submitted ${day(b.submitted_date)} · Expected award ${day(b.award_date)}${b.amount==null?'':` · ${dollars.format(b.amount)}`}</p><p>Next step: ${esc(b.next_step)}</p><button class="primary" data-review-bid="${esc(b.id)}">Review bid</button></article>`).join('')||empty('No bids awaiting approval.');
  $('reward-approvals').innerHTML=queue.rewards.map(r=>`<article class="record"><h3>${esc(r.employee_name)} · ${esc(shopItems.find(i=>i.id===r.item_id)?.name)}</h3><p>${r.points} SP</p><button class="quiet" data-admin-fulfill="${esc(r.id)}">Mark fulfilled</button></article>`).join('')||empty('No reward requests.');
  $('time-approvals').innerHTML=approvals.requests.map(r=>requestCard(r,true)).join('')||empty('No time corrections awaiting approval.');
  if(!data || data.user.role!=='admin')return;
  $('employees').innerHTML=result.employees.map(p=>`<article class="track employee-card"><div class="track-top"><h3>${esc(p.name)}</h3><span class="badge">${esc(p.role)}</span></div><p class="muted">${esc(p.email)}</p><div class="record-meta"><span>${p.counters.applied} bids</span><span>${p.counters.awarded} wins</span><span>${pointsFor(p.counters)} SP</span></div><button class="quiet" data-employee="${esc(p.id)}">View progress</button></article>`).join('');
  $('invitations').innerHTML=result.invitations.map(i=>`<p class="muted">${esc(i.email)} · Awaiting first sign-in</p>`).join('')||'<p class="muted">No pending invitations.</p>';
}
async function action(task) { try {await task();} catch(e) {message(e.message,true);} }
for(const button of document.querySelectorAll('[data-view]'))button.addEventListener('click',()=>action(async()=>{
  message();const view=button.dataset.view;
  if(view!=='employees'&&selectedEmployee){$('personal-view').hidden=true;await refresh('');}
  if(view==='employees')await loadEmployees();
  showView(view);
}));
document.querySelector('[role=tablist]').addEventListener('keydown',event=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  const buttons=[...document.querySelectorAll('[role=tab]')].filter(b=>!b.hidden),index=buttons.indexOf(document.activeElement);
  if(index<0)return;
  event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;
  buttons[next].focus();buttons[next].click();
});
function openForm(id) {
  const dialog=$(id),form=dialog.querySelector('form');form.reset();form.dataset.id=crypto.randomUUID();form.querySelector('.form-error').textContent='';
  dialog.showModal();return form;
}
for(const button of document.querySelectorAll('[data-close]'))button.addEventListener('click',()=>button.closest('dialog').close());
$('new-bid').addEventListener('click',()=>{openForm('task-dialog');taskType();});
$('new-activity')?.addEventListener('click',()=>{openForm('activity-dialog').elements.activity_date.value=today();activityAmount();});
$('new-goal').addEventListener('click',()=>openForm('goal-dialog'));
$('invite').addEventListener('click',()=>openForm('invite-dialog'));
function activityAmount(){
  const form=$('activity-form'),metric=form.elements.metric.value,input=form.elements.amount;
  $('activity-amount-label').textContent=metric==='prep'?'Hours':metric==='revenue'||metric==='profit'?'Amount ($)':'Count';
  input.min=metric==='profit'?'-1000000000':metric==='prep'?'0.25':['buyers','skills'].includes(metric)?'1':'0.01';
  input.step=metric==='prep'?'0.25':['buyers','skills'].includes(metric)?'1':'0.01';
}
$('activity-metric').addEventListener('change',activityAmount);
function bindForm(id,path,transform=values=>values,method='POST') {
  const form=$(id);
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(form.dataset.busy)return;
    const error=form.querySelector('.form-error');error.textContent='';
    const buttons=[...form.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);form.dataset.busy='true';
    try {
      const values=transform(Object.fromEntries(new FormData(form)));
      await post(typeof path==='function'?path(form):path,values,method);
      form.closest('dialog').close();message(id==='invite-form'?'Employee email added. Share this page’s link so they can sign in.':'Saved successfully.');
      if(id==='invite-form')await loadEmployees();
      else {
        // New work always belongs to the signed-in person, even while an admin views another employee.
        const adminAction=id==='approval-form'||(id==='update-form'&&currentView==='employees');
        const employee=adminAction?selectedEmployee:'';
        currentView=adminAction?'employees':'mine';
        if(adminAction)await loadEmployees();
        await refresh(employee);
      }
    }catch(e){if(form.closest('dialog').open)error.textContent=e.message;else message(`Saved, but the view could not refresh: ${e.message}`,true);}
    finally{delete form.dataset.busy;buttons.forEach(b=>b.disabled=false);}
  });
}
bindForm('bid-form','bids',v=>({...v,id:$('bid-form').dataset.id,amount:v.amount===''?null:Number(v.amount)}));
bindForm('activity-form','activities',v=>({...v,id:$('activity-form').dataset.id,amount:Number(v.amount)}));
bindForm('goal-form','goals');bindForm('invite-form','invitations');
bindForm('update-form',form=>`bids/${form.dataset.bid}`,v=>v,'PATCH');
$('bids').addEventListener('click',event=>{
  const button=event.target.closest('[data-update]');if(!button)return;
  const bid=data.bids.find(b=>b.id===button.dataset.update),form=openForm('update-dialog');
  form.dataset.bid=bid.id;$('update-name').textContent=`${bid.name} · ${bid.client}`;
  form.elements.status.value=bid.status;form.elements.next_step.value=bid.next_step;form.elements.next_step_date.value=bid.next_step_date||'';
});
$('employees').addEventListener('click',event=>{
  const button=event.target.closest('[data-employee]');if(!button)return;
  action(async()=>{await refresh(button.dataset.employee);showView('employees');$('personal-title').scrollIntoView({block:'start'});});
});
$('goals').addEventListener('change',event=>{
  const checkbox=event.target.closest('[data-goal]');if(!checkbox)return;
  action(async()=>{checkbox.disabled=true;try{await post(`goals/${checkbox.dataset.goal}`,{done:checkbox.checked},'PATCH');await refresh();}catch(e){checkbox.checked=!checkbox.checked;throw e;}finally{checkbox.disabled=false;}});
});
$('notes-form').addEventListener('submit',event=>{
  event.preventDefault();action(async()=>{const button=$('save-notes');button.disabled=true;try{await post('notes',{body:$('notes').value});$('notes-status').textContent='Notes saved.';}finally{button.disabled=false;}});
});
$('shop').addEventListener('click',event=>{
  const button=event.target.closest('[data-redeem]');if(!button||button.disabled)return;
  action(async()=>{button.disabled=true;try{await post('redemptions',{item:button.dataset.redeem});await refresh();message('Reward requested. Your administrator can mark it fulfilled.');}finally{button.disabled=false;}});
});
$('redemptions').addEventListener('click',event=>{
  const button=event.target.closest('[data-fulfill]');if(!button)return;
  action(async()=>{button.disabled=true;try{await post(`redemptions/${button.dataset.fulfill}`,{},'PATCH');await refresh();}finally{button.disabled=false;}});
});
$('signout').addEventListener('click',()=>action(async()=>{await post('logout',{});signedOut();message('Signed out.');}));
try{$('legacy').hidden=!localStorage.getItem('contract-quest-goals-draft');}catch{}
$('export-legacy').addEventListener('click',()=>{
  action(async()=>{const raw=localStorage.getItem('contract-quest-goals-draft');if(!raw)throw new Error('No earlier progress is stored in this browser.');const url=URL.createObjectURL(new Blob([raw],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='pioneer-earlier-progress.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
});
async function setupGoogle(){
  if(window.google?.accounts?.id)return renderGoogle();
  await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.async=true;script.onload=resolve;script.onerror=()=>reject(new Error('Google sign-in could not load. Check your connection and reload this page.'));document.head.appendChild(script);});
  renderGoogle();
}
function renderGoogle(){
  window.google.accounts.id.initialize({client_id:googleClientId,auto_select:false,callback:response=>action(async()=>{
    $('signin-status').textContent='Signing in…';
    try{await post('login',{credential:response.credential});selectedEmployee='';currentView='company';await refresh('');message();}
    finally{$('signin-status').textContent='Use the Google email invited by your administrator.';}
  })});
  window.google.accounts.id.renderButton($('google-signin'),{theme:'outline',size:'large',text:'signin_with',shape:'pill'});
  $('signin-status').textContent='Use the Google email invited by your administrator.';
}
async function start(){
  $('signin').hidden=false;
  try {
    const config=await api('config');googleClientId=config.googleClientId;
    if(!config.ready){$('signin-status').textContent='Employee sign-in is being set up. Please check back soon.';return;}
    await setupGoogle();
    try{await refresh('');}catch(error){if(!error.message.includes('sign in')&&!error.message.includes('session expired'))message(error.message,true);}
  }catch(error){$('signin-status').textContent=error.message;}
}
let clockOffset=0;
const stamp=value=>new Date(value*1000).toLocaleString();
const duration=seconds=>{const n=Math.max(0,Math.floor(seconds));return `${Math.floor(n/3600)}h ${String(Math.floor(n%3600/60)).padStart(2,'0')}m ${String(n%60).padStart(2,'0')}s`;};
function requestCard(r,review=false){return `<article class="record"><h3>${esc(r.quest)} · ${esc(r.employee_name)}</h3><p>Original: ${esc(stamp(r.original_start))} → ${esc(stamp(r.original_end))}</p><p>Requested: ${esc(stamp(r.requested_start))} → ${esc(stamp(r.requested_end))}</p><p>${esc(r.reason)}</p><span class="badge">${esc(r.status)}</span>${review?`<div class="actions"><button class="primary" data-review="${esc(r.id)}" data-decision="approved">Approve</button><button class="quiet" data-review="${esc(r.id)}" data-decision="rejected">Reject</button></div>`:''}</article>`;}
function renderTime(){
 clockOffset=data.serverNow*1000-Date.now();
 const own=data.profile.id===data.user.id, entries=data.timeEntries||[], active=data.activeClock;
 $('inline-clock-form').hidden=Boolean(active);
 $('active-clock').innerHTML=active?`<h3>${esc(active.quest)}</h3><p>${esc(active.description)}</p><strong id="elapsed-clock" data-start="${active.started_at}"></strong><p>Checked in ${esc(stamp(active.started_at))}</p><button class="primary" data-clock-out="${esc(active.id)}">Clock out</button>`:empty(own?'Not clocked in. Start a quest to track your work.':'Open My progress to see your running clock.');
 $('time-entries').innerHTML=entries.map(t=>`<article class="record"><h3>${esc(t.quest)}</h3><p>${esc(t.description)}</p><p>${esc(stamp(t.started_at))} → ${t.ended_at===null?'In progress':esc(stamp(t.ended_at))}</p><strong>${t.ended_at===null?'Timer running':duration(t.ended_at-t.started_at)}</strong>${own&&t.ended_at!==null?`<p><button class="quiet" data-correct="${esc(t.id)}">Request time correction</button></p>`:''}</article>`).join('')||empty('No quests tracked yet.');
 $('time-requests').innerHTML=(data.timeRequests||[]).map(r=>requestCard(r)).join('')||empty('No time correction requests.');
 tickClock();
}
function tickClock(){const clock=$('elapsed-clock');if(clock&&data)clock.textContent=duration((Date.now()+clockOffset)/1000-Number(clock.dataset.start));}
window.setInterval(tickClock,1000);
$('inline-clock-form').addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget,button=$('clock-start');if(button.disabled)return;button.disabled=true;form.querySelector('.form-error').textContent='';(async()=>{try{const description=$('work-description').value.trim();await post('clock-in',{quest:description,description});form.reset();await refresh('');}catch(e){form.querySelector('.form-error').textContent=e.message;}finally{button.disabled=false;}})();});
bindForm('clock-form','clock-in');
bindForm('task-form','tasks',v=>({...v,id:$('task-form').dataset.id}));
bindForm('approval-form',form=>`bid-approvals/${form.dataset.bid}`,v=>v,'PATCH');
function taskType(){const bid=$('task-type').value==='bid';$('general-task-fields').hidden=bid;for(const field of $('general-task-fields').querySelectorAll('input,textarea'))field.disabled=bid;$('submit-task').textContent=bid?'Continue to bid details':'Submit task';}
$('task-type').addEventListener('change',taskType);
$('task-form').addEventListener('submit',event=>{if($('task-type').value!=='bid')return;event.preventDefault();event.stopImmediatePropagation();$('task-dialog').close();openForm('bid-dialog').elements.submitted_date.value=today();},true);
$('bid-approvals').addEventListener('click',event=>{const button=event.target.closest('[data-review-bid]');if(button)openForm('approval-dialog').dataset.bid=button.dataset.reviewBid;});
$('reward-approvals').addEventListener('click',event=>{const button=event.target.closest('[data-admin-fulfill]');if(!button)return;action(async()=>{button.disabled=true;try{await post(`redemptions/${button.dataset.adminFulfill}`,{},'PATCH');await loadEmployees();await refresh();}finally{button.disabled=false;}});});
$('active-clock').addEventListener('click',event=>{const button=event.target.closest('[data-clock-out]');if(!button)return;action(async()=>{button.disabled=true;try{await post('clock-out',{id:button.dataset.clockOut});await refresh('');}finally{button.disabled=false;}});});
const localTime=value=>{const d=new Date(value*1000);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,19);};
$('time-entries').addEventListener('click',event=>{const button=event.target.closest('[data-correct]');if(!button)return;const entry=data.timeEntries.find(t=>t.id===button.dataset.correct),form=openForm('time-dialog');form.dataset.entry=entry.id;form.elements.started_at.value=localTime(entry.started_at);form.elements.ended_at.value=localTime(entry.ended_at);});
bindForm('time-form','time-requests',v=>({entry_id:$('time-form').dataset.entry,reason:v.reason,started_at:Math.floor(new Date(v.started_at).getTime()/1000),ended_at:Math.floor(new Date(v.ended_at).getTime()/1000)}));
$('time-approvals').addEventListener('click',event=>{const button=event.target.closest('[data-review]');if(!button)return;action(async()=>{button.disabled=true;try{await post(`time-requests/${button.dataset.review}`,{status:button.dataset.decision},'PATCH');await loadEmployees();await refresh();}finally{button.disabled=false;}});});
start();
