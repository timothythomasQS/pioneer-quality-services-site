import {metrics,groups,sampleRewards,shopItems,titleRanks} from '../employees/catalog.js';
export const defaults={
 metrics:metrics.map(m=>({...m,source:m.id,active:true})),
 groups:Object.entries(groups).map(([id,name])=>({id,name,active:true})),
 companyRewards:sampleRewards.map(r=>({...r,active:true})),
 shop:shopItems.map(r=>({...r,active:true})),
 ranks:titleRanks.map(([threshold,name],i)=>({id:`rank-${i}`,threshold,name,active:true})),
 content:[{id:'main',title:'Employee Hub',tagline:'Every bid has a story. Every milestone starts with a next step.',eyebrow:'THE WORK BEHIND THE PROGRESS',welcome:'Welcome to Pioneer.',welcomeText:'Sign in with your invited Google account to view company progress and manage your own work.',active:true}]
};
export async function settings(db){
 const result=structuredClone(defaults);
 for(const row of (await db.prepare('SELECT * FROM hub_settings').all()).results){const list=result[row.section];if(!list)continue;const index=list.findIndex(item=>item.id===row.id);if(index<0)list.push(JSON.parse(row.value));else list[index]=JSON.parse(row.value);}
 return result;
}
export async function saveSetting(db,input,{fail,text}){
 const section=input.section;if(!Object.hasOwn(defaults,section))fail(400,'Unknown settings area.');
 const previous=await settings(db),id=input.id?text(input.id,'Setting',100):crypto.randomUUID();
 const old=previous[section].find(row=>row.id===id);
 if(input.id&&!old)fail(404,'Setting not found.');
 const fields={metrics:['title','label','source'],groups:['name'],companyRewards:['name','group'],shop:['name'],ranks:['name'],content:['title','tagline','eyebrow','welcome','welcomeText']};
 const item={...(old||{}),id,active:input.active!==false};
 for(const field of fields[section])item[field]=text(input[field],field,field==='welcomeText'?1000:200);
 const numeric={companyRewards:['cost','target'],shop:['cost','points'],ranks:['threshold']};
 for(const field of numeric[section]||[]){const value=input[field];if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1e9||(field==='points'&&(!Number.isInteger(value)||value<1)))fail(400,`Invalid ${field}.`);item[field]=value;}
 if(section==='metrics'){
  if(!Array.isArray(input.goals)||!input.goals.length||input.goals.length>12||input.goals.some((n,i)=>typeof n!=='number'||!Number.isFinite(n)||n<=0||n>1e9||(i&&n<=input.goals[i-1])))fail(400,'Enter increasing positive milestone targets.');
  item.goals=input.goals;
  if(!['applied','awarded','delivered','prep','employees','skills','revenue','profit','score','tasks'].includes(item.source)&&!item.source.startsWith('task:'))fail(400,'Choose a progress source.');
  if(item.source.startsWith('task:')&&!previous.metrics.some(m=>m.source===item.source)&&!await db.prepare("SELECT value FROM list_options WHERE list_name='task_types' AND value=?").bind(item.source.slice(5)).first())fail(400,'Unknown task type.');
  if(defaults.metrics.some(m=>m.id===id)&&old.source!==item.source)fail(400,'The built-in progress source cannot be changed. Add a new track instead.');
  item.money=['revenue','profit'].includes(item.source);item.step=old?.step||1;item.color=old?.color||'#cdeb8c';
 }
 if(section==='companyRewards'){
  if(!previous.groups.some(g=>g.id===item.group&&g.active))fail(400,'Choose an active reward group.');
  item.metric='profit';
 }
 if(section==='ranks'&&id==='rank-0'&&(!item.active||item.threshold!==0))fail(400,'Keep a starting rank at zero points.');
 if(section==='content'&&(!old||!item.active))fail(400,'The main page content must remain active.');
 if(section==='groups'&&!item.active&&previous.companyRewards.some(r=>r.active&&r.group===id))fail(400,'Move or retire rewards in this group first.');
 await db.prepare('INSERT INTO hub_settings(section,id,value) VALUES(?,?,?) ON CONFLICT(section,id) DO UPDATE SET value=excluded.value').bind(section,id,JSON.stringify(item)).run();
 return item;
}
