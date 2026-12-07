// Estimates from tariff files that retailers supplied under clause 11.32G.
// EIEP14A rates are GST exclusive. Anything ambiguous or incomplete is skipped.
const GST=1.15;
const dayNames=['SUN','MON','TUE','WED','THU','FRI','SAT'];
const monthNames=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const monthDays=[31,28.25,31,30,31,30,31,31,30,31,30,31];
const words=s=>String(s||'').split(/\s+/).filter(Boolean);
const matches=(value,name)=>{const list=words(value);return !list.length||list.includes('ANY')||list.includes(name)};
const prices=rows=>[...new Set(rows.map(x=>x.rate))];
const residential=/^[AW]R/;
// Vector residential categories without hot water control.
const uncontrolled=/^[AW]R(?:[HN][LS]U|U[LS])$/;
const nzDate=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'Pacific/Auckland'}).format(now);

// One price for every month, weekday and half hour, or null.
function grid(rows,schedules){
 const out=Array.from({length:12},()=>Array.from({length:7},()=>Array(48).fill(null)));
 for(const x of rows)for(const key of words(x.schedule_key)){
  const s=schedules.get(key);
  if(!s||s.start_minute%30||s.end_minute%30||s.start_minute>=s.end_minute)return null;
  for(let m=0;m<12;m++){
   if(!matches(s.months,monthNames[m]))continue;
   for(let d=0;d<7;d++){
    if(!matches(s.days,dayNames[d]))continue;
    for(let i=s.start_minute/30;i<s.end_minute/30;i++){
     if(out[m][d][i]!==null&&out[m][d][i]!==x.rate)return null;
     out[m][d][i]=x.rate;
    }
   }
  }
 }
 return out.every(m=>m.every(d=>d.every(v=>v!==null)))?out:null;
}

function usageCost(rows,schedules,kwh,profile){
 const usage=rows.filter(x=>x.kind==='V');
 const timed=usage.filter(x=>x.schedule_key);
 const untimed=usage.filter(x=>!x.schedule_key);
 const registered=untimed.filter(x=>x.register);
 // An unlabelled rate beside labelled or timed rates is a per-kWh levy.
 const extras=timed.length||registered.length?prices(untimed.filter(x=>!x.register)):[];
 if(extras.length>1||extras.some(x=>x>0.02))return null;
 const extra=extras[0]??0;
 if(timed.length){
  // Separate controlled-load registers may be ignored; other flat rates make it ambiguous.
  if(registered.some(x=>!words(x.register).every(t=>/^(CN|NO)-/.test(t))))return null;
  const g=grid(timed,schedules);if(!g)return null;
  if(profile)return {cost:profile.readings.reduce((n,x)=>n+x.kwh*(g[x.month-1][x.day][x.minute/30]+extra),0),method:'Half-hour usage'};
  const average=g.reduce((n,month,m)=>n+monthDays[m]*month.flat().reduce((a,b)=>a+b,0)/336,0)/365.25;
  return {cost:kwh*(average+extra),method:'Uniform half-hour consumption assumption'};
 }
 let anytime=usage;
 if(registered.length){
  const has=token=>registered.filter(x=>words(x.register).includes(token));
  anytime=has('UN-24').length?has('UN-24'):has('IN-24');
 }
 const found=prices(anytime);
 return found.length===1?{cost:kwh*(found[0]+extra),method:'Flat usage'}:null;
}

export function emailEstimates(rs,schedules,kwh,network,userClass,{profile=null,now=new Date()}={}){
 const today=nzDate(now),days=profile?.days??365.25;
 const byKey=new Map(schedules.map(s=>[s.schedule_key,s]));
 const out=[];
 for(const r of rs){
  const groups=new Map();
  for(const x of r.email??[]){
   const low=/^(y|yes|1|true)$/i.test(x.low_fixed_charge);
   const categories=words(x.price_category);
   if(x.network!==network||x.flow==='I'||low!==(userClass==='low'))continue;
   if(categories.length&&!categories.some(c=>residential.test(c)&&uncontrolled.test(c)))continue;
   if(x.valid_from>today||(x.valid_until&&x.valid_until<today)||(x.close_date&&x.close_date<=today))continue;
   const key=JSON.stringify([x.plan_key,x.nsp,x.price_category,x.loss_category]);
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(x);
  }
  for(const rows of groups.values()){
   if(rows.some(x=>!Number.isFinite(x.rate)||x.rate<0||!(x.kind==='F'&&/^day$/i.test(x.unit)||x.kind==='V'&&x.unit==='kWh')))continue;
   const daily=prices(rows.filter(x=>x.kind==='F'));
   if(daily.length!==1)continue;
   const usage=usageCost(rows,byKey,kwh,profile);
   if(!usage)continue;
   const asOf=rows[0].source_date||'';
   // Retailers are asked again every 90 days.
   const age=(Date.parse(today)-Date.parse(asOf))/86400000;
   const stale=!(age>=0&&age<=100);
   out.push({name:r.name,plan:rows[0].plan_name||'Plan from retailer tariff file',annual:(daily[0]*days+usage.cost)*GST,daily:daily[0]*GST,url:'',sampled:false,method:usage.method,asOf,sourceId:'email',exampleNetwork:network,freshness:{label:stale?'Older than 100 days':'Supplied by retailer '+asOf,stale,age}});
  }
 }
 return out.sort((a,b)=>a.annual-b.annual);
}
