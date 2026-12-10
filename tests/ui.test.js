import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {metrics} from '../employees/catalog.js';
import {defaults} from '../lib/settings.js';
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
async function fixture(role='employee'){
 const dom=new JSDOM(readFileSync(new URL('../employees/index.html',import.meta.url),'utf8'),{url:'https://www.pioneerqualityservicesllc.com/employees/'});
 const {window}=dom;
 globalThis.window=window;globalThis.document=window.document;globalThis.localStorage=window.localStorage;globalThis.FormData=window.FormData;
 window.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 window.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
 window.HTMLElement.prototype.scrollIntoView=function(){};
 window.google={accounts:{id:{initialize(){},renderButton(){}}}};
 const person={id:'alice',name:'Alice Example',email:'alice@example.com',role};
 const counts=Object.fromEntries(metrics.map(m=>[m.id,0]));counts.employees=2;
 const data={configuration:structuredClone(defaults),user:person,profile:person,company:counts,personal:counts,bids:[],updates:[],activities:[],goals:[],notes:'',redemptions:[],earnedPoints:0};
 const calls=[];
 globalThis.fetch=async(url,options={})=>{
  calls.push({url,options});
  let body={ok:true};
  if(url==='/api/config')body={ready:true,googleClientId:'test.apps.googleusercontent.com'};
  else if(url.startsWith('/api/dashboard'))body=url.includes('employee=bob')?{...data,profile:{id:'bob',name:'Bob',email:'bob@example.com',role:'employee'}}:data;
  else if(url==='/api/approvals')body={bids:[],rewards:[]};
  else if(url==='/api/work-reviews')body={reviews:[]};
  else if(url==='/api/lists')body={options:[]};
  else if(url.startsWith('/api/admin-audit'))body={entries:[]};
  else if(url==='/api/time-requests')body={requests:[]};
  else if(url==='/api/employees')body={employees:[{...person,counters:counts},{id:'bob',name:'Bob',email:'bob@example.com',role:'employee',counters:counts}],invitations:[]};
  return new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});
 };
 await import(`../employees/hub.js?test=${crypto.randomUUID()}`);
 await pause();await pause();
 return {dom,window,data,calls,$:id=>window.document.getElementById(id)};
}
test('employee UI shows Company and My progress without selectable Tim/Brother identities',async()=>{
 const {$,dom}=await fixture();
 assert.equal($('workspace').hidden,false);assert.equal($('signin').hidden,true);
 assert.equal($('tab-employees').hidden,true);
 assert.equal($('company-view').hidden,false);
 $('tab-mine').click();await pause();
 assert.equal($('personal-view').hidden,false);assert.equal($('company-view').hidden,true);
 assert.equal($('tab-mine').getAttribute('aria-selected'),'true');
 assert.equal($('personal-title').textContent,'My progress');
 assert.equal(dom.window.document.querySelector('[data-profile]'),null);
 dom.window.close();
});
test('bid form sends required details and idempotency ID without a user-controlled owner',async()=>{
 const {$,window,calls,dom}=await fixture();
 $('new-bid').click();assert.equal($('task-dialog').open,true);$('task-type').value='bid';$('task-type').dispatchEvent(new window.Event('change'));$('task-form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));assert.equal($('bid-dialog').open,true);
 const form=$('bid-form');
 for(const [key,value] of Object.entries({name:'Office contract',client:'Office LLC',work_type:'Commercial cleaning',description:'Clean common areas',submitted_date:'2026-12-10',award_date:'2026-12-20',next_step:'Call purchasing',next_step_date:'2026-12-21',amount:'2500.50'}))form.elements[key].value=value;
 form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await pause();await pause();
 const submission=calls.find(c=>c.url==='/api/bids');assert.ok(submission);
 const payload=JSON.parse(submission.options.body);
 assert.equal(payload.name,'Office contract');assert.equal(payload.amount,2500.5);assert.equal(payload.next_step,'Call purchasing');
 assert.match(payload.id,/^[a-f0-9-]{36}$/);assert.equal(payload.user_id,undefined);
 assert.equal($('bid-dialog').open,false);assert.equal($('personal-view').hidden,false);
 dom.window.close();
});
test('admins can open employee details and return to their own progress',async()=>{
 const {$,dom}=await fixture('admin');
 assert.equal($('tab-employees').hidden,false);
 $('tab-employees').click();await pause();
 assert.equal($('employees-view').hidden,false);
 dom.window.document.querySelector('[data-employee="bob"]').click();await pause();
 assert.equal($('personal-title').textContent,'Bob’s progress');assert.equal($('personal-view').parentElement.id,'admin-detail');assert.equal($('employees-view').hidden,false);assert.equal($('notes').readOnly,false);assert.equal($('save-notes').hidden,false);
 $('tab-mine').click();await pause();
 assert.equal($('personal-title').textContent,'My progress');assert.equal($('notes').readOnly,false);
 dom.window.close();
});
test('submitted text is rendered as text and sign-out clears employee records',async()=>{
 const {$,dom,data}=await fixture();
 data.bids=[{id:crypto.randomUUID(),name:'<img src=x onerror=alert(1)>',client:'<script>alert(1)</script>',work_type:'Other',description:'<b>Not markup</b>',submitted_date:'2026-12-10',award_date:'2026-12-20',next_step:'Call',status:'submitted'}];
 // Saving notes does not reload records, so use the ordinary mutation-and-refresh path.
 $('new-goal').click();const form=$('goal-form');form.elements.title.value='Goal';form.elements.next_step.value='Call';
 form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));await pause();await pause();
 assert.equal($('bids').querySelector('img'),null);assert.equal($('bids').querySelector('script'),null);
 assert.ok($('bids').textContent.includes('<img src=x onerror=alert(1)>'));
 $('signout').click();await pause();
 assert.equal($('workspace').hidden,true);assert.equal($('signin').hidden,false);assert.equal($('bids').textContent,'');
 dom.window.close();
});
test('check-in collects work details without manual time controls',async()=>{
 const {$,window,calls,dom}=await fixture();
 const form=$('inline-clock-form');$('work-description').value='Review scope and pricing';
 assert.equal(form.querySelector('input[type=datetime-local]'),null);
 form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await pause();await pause();
 const payload=JSON.parse(calls.find(c=>c.url==='/api/clock-in').options.body);
 assert.deepEqual(payload,{quest:'Review scope and pricing',description:'Review scope and pricing'});
 assert.equal($('clock-dialog').open,false);
 dom.window.close();
});

test('admin maintenance exposes role controls, configurable content and measurable goals',async()=>{
 const {$,dom,window,calls}=await fixture('admin');
 $('tab-employees').click();await pause();await pause();
 assert.equal($('employees-view').hidden,false);
 const roleButton=dom.window.document.querySelector('[data-role="bob"]');assert.ok(roleButton);roleButton.click();
 assert.equal($('role-dialog').open,true);assert.equal($('role-form').elements.role.value,'admin');
 $('role-form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await pause();await pause();
 assert.deepEqual(JSON.parse(calls.find(c=>c.url==='/api/employee-role').options.body),{role:'admin',user_id:'bob'});
 $('settings-area').value='shop';$('settings-area').dispatchEvent(new window.Event('change'));$('add-setting').click();
 const form=$('settings-form');form.elements.name.value='Team lunch';form.elements.points.value='50';form.elements.cost.value='25';
 form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await pause();await pause();
 const update=JSON.parse(calls.find(c=>c.url==='/api/settings').options.body);assert.equal(update.name,'Team lunch');assert.equal(update.points,50);assert.equal(update.section,'shop');
 $('tab-mine').click();await pause();$('new-goal').click();
 const goal=$('goal-form');goal.elements.title.value='Ten bids';goal.elements.next_step.value='Prepare proposals';goal.elements.metric.value='applied';goal.elements.target.value='10';
 goal.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await pause();await pause();
 const payload=JSON.parse(calls.find(c=>c.url==='/api/goals').options.body);assert.equal(payload.metric,'applied');assert.equal(payload.target,10);
 dom.window.close();
});
