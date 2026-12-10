// Usage: node scripts/configure-cloudflare.mjs <token-file> <google-client-id-file>
// Tokens are read from secure files and are never printed or written to the repository.
import {readFile} from 'node:fs/promises';
const [tokenFile,clientFile]=process.argv.slice(2);
if(!tokenFile||!clientFile)throw new Error('Provide secure file paths for the Cloudflare API token and Google client ID.');
const token=(await readFile(tokenFile,'utf8')).trim();
const clientId=(await readFile(clientFile,'utf8')).trim();
if(!/^[a-zA-Z0-9._-]+\.apps\.googleusercontent\.com$/.test(clientId))throw new Error('Expected a Google OAuth Web application client ID.');
const account='dab8fd2c05bf0f914f7a3b9aa7aaa67d',projectName='pioneer-quality-services-site';
const prefix=`https://api.cloudflare.com/client/v4/accounts/${account}`;
async function cf(path,method='GET',body){
 const response=await fetch(prefix+path,{method,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const result=await response.json();
 if(!response.ok||!result.success)throw new Error(`Cloudflare ${method} ${path} failed (${response.status}): ${(result.errors||[]).map(e=>e.message).join('; ')}`);
 return result.result;
}
const project=await cf(`/pages/projects/${projectName}`);
if(project.source?.config?.owner!=='timothythomasQS'||project.source?.config?.repo_name!=='pioneer-quality-services-site')throw new Error('The Pages source repository differs from the expected Pioneer repository. No settings changed.');
const databases=await cf('/d1/database?per_page=100');
let database=databases.find(d=>d.name==='pioneer-employee-hub');
if(!database)database=await cf('/d1/database','POST',{name:'pioneer-employee-hub'});
const databaseId=database.uuid;
const current=project.deployment_configs?.production||{};
if(current.d1_databases?.DB&&current.d1_databases.DB.id!==databaseId)throw new Error('The production DB binding already points at another database. No binding was changed.');
// Preserve existing settings. Stop instead of accidentally replacing an unreadable secret.
for(const [name,entry] of Object.entries(current.env_vars||{})){
 if(entry.type==='secret_text')throw new Error(`Existing secret environment variable ${name} requires a manual settings merge. No project settings changed.`);
}
const schema=await cf(`/d1/database/${databaseId}/query`,'POST',{sql:"SELECT name FROM sqlite_master WHERE type='table' AND name='users'"});
if(!schema[0].results.length){
 const migration=await readFile(new URL('../migrations/0001_employee_hub.sql',import.meta.url),'utf8');
 await cf(`/d1/database/${databaseId}/query`,'POST',{sql:migration});
 console.log('Created employee database schema.');
}else{
 const columns=await cf(`/d1/database/${databaseId}/query`,'POST',{sql:'PRAGMA table_info(users)'});
 if(!['id','email','name','role','active'].every(name=>columns[0].results.some(column=>column.name===name)))throw new Error('Existing database schema does not match Employee Hub. No project settings changed.');
 console.log('Existing employee database retained.');
}
await cf(`/pages/projects/${projectName}`,'PATCH',{
 build_config:{...project.build_config,build_command:'npm run build',destination_dir:'dist',root_dir:''},
 deployment_configs:{production:{...current,
  compatibility_date:'2026-12-10',
  d1_databases:{...current.d1_databases,DB:{id:databaseId}},
  env_vars:{...current.env_vars,GOOGLE_CLIENT_ID:{type:'plain_text',value:clientId},ADMIN_EMAIL:{type:'plain_text',value:'TimothyThomas@pioneerqualityservicesllc.com'},NODE_VERSION:{type:'plain_text',value:'24'}}
 }}
});
console.log('Configured Pioneer Pages production build, Google client, administrator, and DB binding.');
console.log(`D1 database ID: ${databaseId}`);
console.log('Push the tested Employee Hub commit to main to deploy.');
