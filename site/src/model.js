import {emailEstimates} from './email-estimates.js';
import {wholesaleEstimates} from './wholesale-estimates.js';
export {parseAddress,addressSearch,matchICPs,registryQuery} from './address.js';
export const labels={email:'Email tariff data',regional:'Regional example',sampled:'Sampled connection rates',comparison:'Comparison source rates',partial:'Partial evidence',unavailable:'No residential plans',missing:'No pricing data'};
export function retailers(d){
 const planNames=new Map((d.plans??[]).map(p=>[p.retailer+'|'+p.plan_key,p.name]));
 return d.registry.traders.map(name=>{
  const sources=d.manifest.filter(s=>(d.registry.aliases[s.retailer]??s.retailer)===name).map(s=>({...s,...d.sources.find(r=>r.source_id===s.id)}));
  const web=d.websiteRates.filter(r=>sources.some(s=>s.id===r.source_id));
  const email=d.emailRates.filter(r=>(d.registry.aliases[r.retailer]??r.retailer)===name).map(r=>({...r,plan_name:planNames.get(r.retailer+'|'+r.plan_key)}));
  const level=email.length?'email':web.some(r=>['regional-example','regional-list-rate','regional-monthly-ratecard'].includes(sources.find(s=>s.id===r.source_id)?.scope))?'regional':web.some(r=>sources.find(s=>s.id===r.source_id)?.scope==='sampled-connection-rate')?'sampled':web.some(r=>sources.find(s=>s.id===r.source_id)?.scope==='comparison-source-sample')?'comparison':web.length?'partial':'missing';
  // A retailer's own statement that it has nothing to sell here beats any sample.
  const unavailable=d.registry.unavailable?.[name];
  if(unavailable)return {name,sources,web:[],email:[],level:'unavailable',unavailable,count:0};
  const caveat=d.registry.caveats?.[name];
  return {name,sources,web,email,level,count:web.length+email.length,...(caveat&&{caveat})};
 });
}
// Characters 11-12 of an ICP name the distributor that created it. Checked
// against the Electricity Authority meter lookup; other codes stay unselected.
export function networkFromICP(icp){
 const match=/^\d{10}(LC|UN)[0-9A-F]{3}$/i.exec(String(icp).trim());
 return match?{LC:'VECT',UN:'UNET'}[match[1].toUpperCase()]:'';
}
// A typical household, used until the visitor enters their own figure.
export const typicalAnnualKWh=8000;
const nzClock = new Intl.DateTimeFormat('en-NZ',{timeZone:'Pacific/Auckland',year:'numeric',month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const weekdays=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const stampPattern=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::00(?:\.000)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const dateKey=p=>[p.year,String(p.month).padStart(2,'0'),String(p.day).padStart(2,'0')].join('-');
const partsAt=t=>Object.fromEntries(nzClock.formatToParts(t).map(p=>[p.type,p.value]));
export function usageProfile(rows) {
 if(!Array.isArray(rows)||!rows.length||rows.length>17568)throw Error('Supply up to one year of half-hour readings');
 const readings=rows.map(({timestamp,kwh})=>{
  if(typeof timestamp!=='string'||!stampPattern.test(timestamp)||typeof kwh!=='number'||!Number.isFinite(kwh)||kwh<0||kwh>10000)throw Error('Invalid half-hour reading');
  const t=Date.parse(timestamp);
  if(!Number.isFinite(t)||t%1800000)throw Error('Invalid half-hour timestamp');
  const p=partsAt(t);
  return {t,kwh,date:dateKey(p),day:weekdays.indexOf(p.weekday),month:Number(p.month),minute:Number(p.hour)*60+Number(p.minute)};
 }).sort((a,b)=>a.t-b.t);
 if(readings.some((r,i)=>i>0&&r.t===readings[i-1].t))throw Error('Readings must be unique');
 const groups=new Map();
 for(const r of readings){if(!groups.has(r.date))groups.set(r.date,[]);groups.get(r.date).push(r)}
 const complete=[...groups.values()].filter(day=>{
  const first=day[0],last=day.at(-1),next=partsAt(last.t+1800000);
  return first.minute===0&&Number(next.hour)===0&&Number(next.minute)===0&&dateKey(next)!==first.date&&day.every((r,i)=>!i||r.t-day[i-1].t===1800000);
 });
 const actual=complete.flat(),kwh=actual.reduce((sum,r)=>sum+r.kwh,0),days=complete.length;
 if(!days||!(kwh>0&&kwh<=365000))throw Error('No complete local days of electricity consumption');
 return {readings:actual,kwh,days,discarded:readings.length-actual.length,start:actual[0].date,end:actual.at(-1).date,completeYear:(days===365||days===366)&&actual.every((r,i)=>!i||r.t-actual[i-1].t===1800000)};
}
export function parseUsageCSV(text) {
 const lines=text.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
 if(lines.shift()?.toLowerCase()!=='timestamp,kwh')throw Error('CSV must start with timestamp,kwh');
 return usageProfile(lines.map(line=>{
  const [timestamp,quantity,...rest]=line.split(',');
  if(rest.length||!/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(quantity??''))throw Error('Use ISO timestamps with time zones and numeric kWh');
  return {timestamp,kwh:Number(quantity)};
 }));
}
export function parseRetailerImport(payload){
 if(payload?.version!==1||payload.retailer!=='Powershop'||!/^\d{10}[A-Z0-9]{5}$/i.test(payload.icp))throw Error('Invalid retailer import');
 if(!['','UNET','VECT'].includes(payload.network))throw Error('Invalid network');
 return {icp:payload.icp.toUpperCase(),network:payload.network,profile:usageProfile(payload.readings)};
}
const flatLabels=/^(anytime usage|usage|usage including levy|anytime including levy)$/i;
const gross=x=>x.amount*(x.gst==='exclusive'?1.15:1);
export function sourceFreshness(source, now = new Date()) {
 const date=source?.last_verified;
 if(!date)return {label:'No verified data',stale:true};
 const localDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Pacific/Auckland',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const parsed=Date.parse(date);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(parsed)||new Date(parsed).toISOString().slice(0,10)!==date)return {label:'Invalid verification date',stale:true};
 const age=Math.floor((Date.parse(localDate)-parsed)/86400000);
 if(!Number.isFinite(age)||age<0)return {label:'Invalid verification date',stale:true};
 const retained=source.status!=='verified-components';
 return {label:retained?'Last valid data retained':age>30?'Older than 30 days':'Verified '+date,stale:age>30||retained,age};
}

function completeWeeklySchedule(rows){
 const grid=Array.from({length:7},()=>Array(48).fill(null));
 for(const x of rows){
  if(!Number.isInteger(x.start)||!Number.isInteger(x.end)||x.start<0||x.end>1440||x.start%30||x.end%30||x.start>=x.end||!/^([0-6]+)$/.test(x.days)||new Set(x.days).size!==x.days.length)return null;
  for(const day of x.days)for(let i=x.start/30;i<x.end/30;i++){
   if(grid[Number(day)][i]!==null)return null;
   grid[Number(day)][i]=gross(x);
  }
 }
 return grid.every(d=>d.every(x=>x!==null))?grid:null;
}
export function estimates(rs,kwh,network,userClass="standard",options={}){
 if(!['VECT','UNET'].includes(network)||!['standard','low'].includes(userClass)||!Number.isFinite(kwh)||kwh<=0||kwh>365000)return [];
 const {profile=null,includeSampled=false,illustrative=false,schedules=[],now=new Date()}=options;
 const out=[];
 const days=profile?.days??365.25;
 if(!Number.isFinite(days)||days<=0)return [];
 for(const r of rs){
  const groups=new Map();
  for(const row of r.web){
   const key=JSON.stringify([row.source_id,row.plan]);
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(row);
  }
  for(const rows of groups.values()){
   const source=r.sources.find(s=>s.id===rows[0].source_id);
   const plan=rows[0].plan.toLowerCase();
   const low=/\blow(?:[ _-]*(?:user|fixed charge))?\b/.test(plan);
   if((userClass==='standard'&&low)||(userClass==='low'&&!low))continue;
   const sampled=source?.scope==='sampled-connection-rate';
   const monthly=source?.scope==='regional-monthly-ratecard';
   const hanergy=source?.id==='hanergy-freedom';
   if(sampled){
    // Observed on a single North Shore connection, not a universal network tariff.
    if((!illustrative&&(!includeSampled||network!=='UNET'))||!/(standard|low[ _-]*user)/.test(plan)&&source.id!=='snapshot-stack')continue;
    if(/evhome|solar|broadband|fibre|1-year credit|power shout|sunday saver/.test(plan)||(!illustrative&&['snapshot-2degrees','snapshot-wise','snapshot-electric-kiwi','snapshot-ecotricity'].includes(source.id)))continue;
   }else if(monthly){
    if((!illustrative&&(network!=='UNET'||!profile))||!/standard power rates/.test(plan))continue;
   }else if(!['regional-example','regional-list-rate'].includes(source?.scope)||(!hanergy&&network!=='VECT'))continue;
   const daily=rows.filter(x=>x.unit==='day'&&/daily/i.test(x.component));
   if(daily.length!==1)continue;
   const isRate=x=>Number.isFinite(x.amount)&&x.amount>=0&&['inclusive','exclusive'].includes(x.gst);
   if(!isRate(daily[0]))continue;
   // Only known metadata may be ignored. Unknown mandatory charges block the estimate.
   const fees=rows.filter(x=>x.component==='Weekly invoice fee');
   if(fees.length>1||fees.some(x=>!isRate(x)||x.unit!=='week'))continue;
   const cap=rows.find(x=>x.component==='Free usage weekly limit');
   if(cap&&cap.amount>0)continue;
   const allowedMetadata=new Set(['Peak usage','Off-peak usage','Conditional monthly credit','Credit duration','Free usage weekly limit','Weekly invoice fee','Controlled including levy']);
   const variable=rows.filter(x=>x.unit==='kWh'&&flatLabels.test(x.component));
   const scheduled=rows.filter(x=>x.unit==='kWh'&&x.start!=null&&['Scheduled usage','Daytime usage','Night usage'].includes(x.component));
   let variableCost,method='Flat usage';
   if(monthly){
    const monthlyRates=Array.from({length:12},(_,i)=>rows.find(x=>x.component==='Anytime month '+String(i+1).padStart(2,'0')));
    const alternateRates=rows.filter(x=>/^(Peak|Off Peak) month (0[1-9]|1[0-2])$/.test(x.component));
    // The ratecard lists alternative meter tariffs, not additional usage charges.
    // Use the anytime column alone; reject unexpected units or duplicate components.
    const monthlyRateValid=x=>isRate(x)&&x.unit==='kWh'&&x.start==null&&x.end==null&&!x.days;
    if(monthlyRates.some(x=>!x||!monthlyRateValid(x))||rows.filter(x=>/^Anytime month /.test(x.component)).length!==12||alternateRates.some(x=>!monthlyRateValid(x))||new Set(alternateRates.map(x=>x.component)).size!==alternateRates.length||rows.some(x=>x!==daily[0]&&!monthlyRates.includes(x)&&!alternateRates.includes(x)&&!allowedMetadata.has(x.component)))continue;
    variableCost=profile?profile.readings.reduce((n,x)=>n+x.kwh*gross(monthlyRates[x.month-1]),0):kwh*monthlyRates.reduce((n,x)=>n+gross(x),0)/12;
    method=profile?'Monthly anytime rates':'Equal monthly consumption assumption';
   }else if(scheduled.length){
    if((!profile&&!illustrative)||scheduled.some(x=>!isRate(x))||variable.length)continue;
    const grid=completeWeeklySchedule(scheduled);if(!grid)continue;
    if(rows.some(x=>x!==daily[0]&&!scheduled.includes(x)&&!allowedMetadata.has(x.component)))continue;
    variableCost=profile?profile.readings.reduce((n,x)=>n+x.kwh*grid[x.day][x.minute/30],0):kwh*grid.flat().reduce((n,x)=>n+x,0)/336;
    method=profile?'Half-hour usage':'Uniform half-hour consumption assumption';
   }else{
    if(variable.length!==1||!isRate(variable[0]))continue;
    if(rows.some(x=>x!==daily[0]&&!variable.includes(x)&&!allowedMetadata.has(x.component)))continue;
    variableCost=gross(variable[0])*kwh;
   }
   const annual=gross(daily[0])*days+variableCost+fees.reduce((sum,x)=>sum+gross(x)*days/7,0);
   if(!Number.isFinite(annual)||annual<0)continue;
   out.push({name:r.name,plan:daily[0].plan,annual,daily:gross(daily[0]),url:source.url,sampled,method,asOf:source.last_verified||'',sourceId:source.id,exampleNetwork:sampled||monthly?'UNET':network,freshness:sourceFreshness(source)});
  }
 }
 const preferred=out.sort((a,b)=>Number(a.freshness.stale)-Number(b.freshness.stale)||b.asOf.localeCompare(a.asOf)||Number(a.sourceId.startsWith('snapshot-'))-Number(b.sourceId.startsWith('snapshot-')));
 const unique=preferred.filter((r,i)=>preferred.findIndex(x=>x.name===r.name&&x.plan.toLowerCase()===r.plan.toLowerCase()&&x.method===r.method)===i);
 // A retailer's own tariff file outranks anything read from a website.
 const emailed=emailEstimates(rs,schedules,kwh,network,userClass,{profile,now});
 const supplied=new Set(emailed.map(x=>x.name));
 return [...emailed,...unique.filter(x=>!supplied.has(x.name))].sort((a,b)=>Number(a.freshness.stale)-Number(b.freshness.stale)||a.annual-b.annual||a.name.localeCompare(b.name)||a.plan.localeCompare(b.plan));
}
export const money=n=>new Intl.NumberFormat('en-NZ',{style:'currency',currency:'NZD',maximumFractionDigits:0}).format(n);
export function rateText(r){return r.amount==null?'Variable':r.unit==='kWh'?(r.amount*100).toFixed(2)+'¢':['fraction','fraction/month'].includes(r.unit)?(r.amount*100).toFixed(1)+'%':r.unit==='multiplier'?r.amount+'×':r.unit==='boolean'?(r.amount?'Yes':'No'):['months','kWh/year'].includes(r.unit)?String(r.amount):'$'+r.amount.toFixed(2)}

// These are deliberately separate from the network comparison. A sample on another
// connection is never promoted into a quote or into the matched ranking.
const examplePlans = {
 'snapshot-globug':[/auckland north\/west/i,['Anytime usage'],'Existing customers only; new enrolments paused'],
 'snapshot-2degrees':[/standard user plan \(base electricity rates\)$/i,['Anytime usage'],'Broadband required; electricity only'],
 'snapshot-wise':[/standard user/i,['Anytime usage'],'Top-up and closure fees excluded'],
 'snapshot-electric-kiwi':[/everyday.*standard/i,['Peak usage'],'Before free-hour savings'],
 'snapshot-ecotricity':[/ecoanytime.*standard/i,['Peak usage','Off-peak usage'],'Usage allocation unknown'],
 'snapshot-adonis':[/standard everyday/i,['Peak including levy','Off peak including levy'],'Advertised example; network not established'],
 'billy-pulse-energy':[/power shift plan/i,['Weekdays Peak','Weekdays Off-Peak','Weekdays Night','Weekends Peak','Weekends Off-Peak','Weekends Night'],'Usage allocation unknown'],
 'snapshot-stack':[/residential icp pricing plan/i,['Usage including levy'],'Sampled connection'],
 'snapshot-octopus':[/octopus flexi.*standard/i,['Peak usage','Off-peak usage','Scheduled usage'],'Usage allocation unknown'],
};
export function additionalExamples(rs,kwh,network,userClass,profile=null,schedules=[]){
 if(!Number.isFinite(kwh)||kwh<=0||kwh>365000||!['VECT','UNET'].includes(network))return [];
 const days=profile?.days??365.25;
 const all=estimates(rs,kwh,network,userClass,{profile,includeSampled:true,illustrative:true,schedules}).filter(x=>x.sampled||x.sourceId==='snapshot-powershop'||x.method.includes('assumption'));
 for(const r of rs)for(const source of r.sources){
  const rule=examplePlans[source.id];if(!rule)continue;
  // A rule naming the standard plan has a low-user twin; others have none.
  if(userClass==='low'&&!rule[0].source.includes('standard'))continue;
  const pattern=userClass==='low'?new RegExp(rule[0].source.replace('standard','low'),'i'):rule[0];
  const groups=new Map();
  for(const x of r.web.filter(x=>x.source_id===source.id&&pattern.test(x.plan))){
   if(!groups.has(x.plan))groups.set(x.plan,[]);groups.get(x.plan).push(x);
  }
  for(const [plan,rows] of groups){
   const daily=rows.filter(x=>x.unit==='day'&&/daily/i.test(x.component));
   const usage=rows.filter(x=>x.unit==='kWh'&&rule[1].includes(x.component));
   if(daily.length!==1||!usage.length||[...daily,...usage].some(x=>!Number.isFinite(x.amount)||x.amount<0||!['inclusive','exclusive'].includes(x.gst)))continue;
   if(source.id==='snapshot-octopus'&&!completeWeeklySchedule(usage.filter(x=>x.component==='Scheduled usage')))continue;
   const rates=usage.map(gross),fixed=gross(daily[0])*days,min=fixed+Math.min(...rates)*kwh,max=fixed+Math.max(...rates)*kwh;
   all.push({name:r.name,plan,annual:min,maximum:max,method:rule[2],url:source.url,sourceId:source.id,asOf:source.last_verified||'',exampleNetwork:source.scope==='sampled-connection-rate'||source.scope==='comparison-source-sample'?'UNET':null,sampled:true,freshness:sourceFreshness(source)});
  }
 }
 const supplied=new Set(emailEstimates(rs,schedules,kwh,network,userClass,{profile}).map(x=>x.name));
 const found=[...all.filter(x=>!supplied.has(x.name)),...wholesaleEstimates(rs,kwh,network,userClass,{profile})];
 // Rather than leave a retailer out, show its nearest published price and say so.
 const priced=new Set([...found,...estimates(rs,kwh,network,userClass,{profile,schedules})].map(x=>x.name));
 const nearest=(otherNetwork,otherClass,note)=>{
  const others=[...estimates(rs,kwh,otherNetwork,otherClass,{profile,schedules}),...additionalExamples(rs,kwh,otherNetwork,otherClass,profile,schedules)];
  for(const x of others)if(!priced.has(x.name))found.push({...x,method:note+'. '+x.method,sampled:true});
  for(const x of others)priced.add(x.name);
 };
 if(userClass==='low')nearest(network,'standard','Standard-user price; no low-user price found');
 if(network==='UNET')nearest('VECT',userClass,'Price for the other Auckland network');
 return found.sort((a,b)=>a.name.localeCompare(b.name)||a.annual-b.annual);
}

// Prefer the selected-network calculation, then the best available illustrative
// calculation. A midpoint is an explicit estimate, not a claim about actual TOU usage.
const rank=x=>x.estimate?Number(x.estimate.sourceId==='wholesale'):2;
export function comparisonRows(rs,result){
 const cost=x=>x.maximum>x.annual?(x.annual+x.maximum)/2:x.annual;
 const order=(a,b)=>Number(!!a.freshness?.stale)-Number(!!b.freshness?.stale)||Number(a.maximum>a.annual)-Number(b.maximum>b.annual)||cost(a)-cost(b);
 return rs.map(r=>{
  const matched=result.rows.filter(x=>x.name===r.name).sort(order);
  const examples=result.examples.filter(x=>x.name===r.name).sort(order);
  const x=matched[0]??examples[0];
  // A caveat about missing tariff data lapses once a usable file arrives.
  const caveat=x?.sourceId==='email'?undefined:r.caveat;
  return {name:r.name,...(r.unavailable&&{unavailable:r.unavailable}),...(caveat&&{caveat}),estimate:x?{...x,cost:cost(x)}:null};
 // Prices that move with the wholesale market are listed after the rest.
 }).sort((a,b)=>rank(a)-rank(b)||(a.estimate?.cost??Infinity)-(b.estimate?.cost??Infinity)||a.name.localeCompare(b.name));
}
