export function initializeSettings({$,esc,getData,post,refresh,loadEmployees,openForm,action}) {
 const areas={content:'Hub text',metrics:'Progress tracks & milestones',groups:'Company reward groups',companyRewards:'Company reward milestones',shop:'Reward shop',ranks:'Rank names & thresholds'};
 const fields={content:{title:'Hub title',tagline:'Tagline',eyebrow:'Heading above title',welcome:'Sign-in heading',welcomeText:'Sign-in description'},metrics:{title:'Track title',label:'Unit label',source:'Progress source',goals:'Milestone targets (comma separated)'},groups:{name:'Group name'},companyRewards:{name:'Milestone name',group:'Reward group',target:'Profit target ($)',cost:'Spending cap ($)'},shop:{name:'Reward name',points:'Point price',cost:'Spending cap ($)'},ranks:{name:'Rank name',threshold:'Points required'}};
 const numeric=new Set(['target','cost','points','threshold']);
 $('settings-area').innerHTML=Object.entries(areas).map(([key,label])=>`<option value="${key}">${label}</option>`).join('');
 function render(){
  const data=getData(),area=$('settings-area').value;if(!data.configuration)return;
  $('add-setting').hidden=area==='content';
  $('settings-items').innerHTML=data.configuration[area].map(item=>`<article class="record"><h3>${esc(item.name||item.title)}</h3><p>${item.active===false?'Retired':'Active'}${item.goals?` · Targets: ${item.goals.map(esc).join(', ')}`:''}${item.points!==undefined?` · ${item.points} points`:''}${item.threshold!==undefined?` · ${item.threshold} points`:''}</p><button class="quiet" data-setting="${esc(item.id)}">Edit</button></article>`).join('');
 }
 function edit(id){
  const data=getData(),area=$('settings-area').value,item=data.configuration[area].find(i=>i.id===id)||{};
  const form=openForm('settings-dialog');form.dataset.area=area;form.dataset.setting=id||'';
  $('settings-heading').textContent=`${id?'Edit':'Add'} ${areas[area]}`;
  $('settings-fields').innerHTML=Object.entries(fields[area]).map(([key,label])=>{
   let input;
   if(key==='source'){
    const choices={applied:'Approved bids',awarded:'Contracts won',delivered:'Contracts completed',prep:'Approved work hours',employees:'Team size',skills:'Credentials',revenue:'Revenue',profit:'Profit',tasks:'Approved tasks',score:'Personal score',...Object.fromEntries((data.options||[]).filter(o=>o.list_name==='task_types'&&o.value!=='bid').map(o=>[`task:${o.value}`,`Tasks: ${o.label}`]))};
    input=`<select name="${key}">${Object.entries(choices).map(([value,name])=>`<option value="${esc(value)}" ${item[key]===value?'selected':''}>${esc(name)}</option>`).join('')}</select>`;
   }else if(key==='group')input=`<select name="group">${data.configuration.groups.filter(g=>g.active).map(g=>`<option value="${esc(g.id)}" ${item.group===g.id?'selected':''}>${esc(g.name)}</option>`).join('')}</select>`;
   else input=`<input name="${key}" ${numeric.has(key)?'type="number" min="0" max="1000000000" step="0.01"':'maxlength="1000"'} required value="${esc(Array.isArray(item[key])?item[key].join(', '):item[key]??'')}">`;
   return `<label>${label}${input}</label>`;
  }).join('');
  form.elements.active.value=String(item.active!==false);
 }
 $('settings-area').addEventListener('change',render);
 $('add-setting').addEventListener('click',()=>edit());
 $('settings-items').addEventListener('click',event=>{const button=event.target.closest('[data-setting]');if(button)edit(button.dataset.setting);});
 $('settings-form').addEventListener('submit',async event=>{
  event.preventDefault();const form=event.currentTarget;if(form.dataset.busy)return;form.dataset.busy='true';const button=form.querySelector('button[type=submit]');button.disabled=true;
  try{
   const values=Object.fromEntries(new FormData(form));values.section=form.dataset.area;values.id=form.dataset.setting||undefined;values.active=values.active==='true';
   for(const key of numeric)if(key in values)values[key]=Number(values[key]);
   if(values.goals)values.goals=values.goals.split(',').map(value=>Number(value.trim()));
   await post('settings',values);form.closest('dialog').close();await refresh();await loadEmployees();
  }catch(error){form.querySelector('.form-error').textContent=error.message;}
  finally{delete form.dataset.busy;button.disabled=false;}
 });
 return render;
}
