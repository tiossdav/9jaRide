const base='http://127.0.0.1:3291';
const j=async(m,p,b,t)=>{const r=await fetch(base+p,{method:m,headers:{'content-type':'application/json',...(t?{authorization:'Bearer '+t}:{})},body:b?JSON.stringify(b):undefined});let body=null;try{body=await r.json()}catch{}return{s:r.status,body}};
(async()=>{
 const res=[];const rec=(n,r,ok)=>res.push([n,r.s,ok(r)?'ok':'FAIL']);
 rec('health',await j('GET','/health'),r=>r.s===200); rec('live',await j('GET','/live'),r=>r.s===200);
 const login=await j('POST','/auth/staff/login',{email:'rehearsal-admin@example.test',password:'rehearsal-pass-12345'}); rec('staff login',login,r=>r.s===200);
 const T=login.body?.accessToken;
 for(const p of ['dashboard','drivers','customers','trips','trips/overview','finance','ledger','live','notifications','pricing','ratings','revenue','safety','activity','vehicles','vehicle-plans']) rec('console/'+p,await j('GET','/admin/console/'+p,null,T),r=>r.s===200);
 for(const p of ['/admin/payouts','/admin/promos','/admin/reconciliation/findings','/admin/stakeholders','/admin/team','/admin/app-config','/admin/asset-types','/admin/home-cards','/admin/trip-checks','/app/config']) rec(p,await j('GET',p,null,T),r=>r.s===200||r.s===404);
 // a rider and a driver sign up with the test code, as the apps do
 async function signup(phone,role,name){await j('POST','/auth/otp/request',{phone});const v=await j('POST','/auth/otp/verify',{phone,code:'0000'});rec('verify '+role,v,r=>r.s===422||r.s===200);const g=await j('POST','/auth/register',{registrationTicket:v.body?.registrationTicket,role,fullName:name});rec('register '+role,g,r=>r.s===200);return g.body?.accessToken}
 const ph=()=>'+23480'+String(Math.floor(Math.random()*1e8)).padStart(8,'0');
 const R=await signup(ph(),'rider','Rehearsal Rider'), D=await signup(ph(),'driver','Rehearsal Driver');
 rec('/me rider',await j('GET','/me',null,R),r=>r.s===200); rec('/me driver',await j('GET','/me',null,D),r=>r.s===200);
 rec('rider wallet',await j('GET','/wallet',null,R),r=>r.s===200||r.s===404);
 rec('driver profile',await j('GET','/driver/profile',null,D),r=>r.s===200||r.s===404);
 const bad=res.filter(r=>r[2]!=='ok');
 for(const r of res)console.log(r[2].padEnd(5),String(r[1]).padEnd(4),r[0]);
 console.log('\nTOTAL',res.length,'FAILED',bad.length);
})();
