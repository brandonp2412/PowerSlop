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

// One price for every weekday and half hour of a month, or null.
function grid(rows,schedules,month){
 const out=Array.from({length:7},()=>Array(48).fill(null));
 for(const x of rows)for(const key of words(x.schedule_key)){
  const s=schedules.get(key);
  if(!s||s.start_minute%30||s.end_minute%30||s.start_minute>=s.end_minute)return null;
  if(!matches(s.months,monthNames[month]))continue;
  for(let d=0;d<7;d++){
   if(!matches(s.days,dayNames[d]))continue;
   for(let i=s.start_minute/30;i<s.end_minute/30;i++){
    if(out[d][i]!==null&&out[d][i]!==x.rate)return null;
    out[d][i]=x.rate;
   }
  }
 }
 return out.every(d=>d.every(v=>v!==null))?out:null;
}

// The usage price in one calendar month: by day and half hour, and on average.
function monthPrice(usage,schedules,month){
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
  const g=grid(timed,schedules,month);if(!g)return null;
  return {at:(day,minute)=>g[day][minute/30]+extra,average:g.flat().reduce((a,b)=>a+b,0)/336+extra,timed:true};
 }
 let anytime=usage;
 if(registered.length){
  const has=token=>registered.filter(x=>words(x.register).includes(token));
  anytime=has('UN-24').length?has('UN-24'):has('IN-24');
 }
 const found=prices(anytime);
 return found.length===1?{at:()=>found[0]+extra,average:found[0]+extra,timed:false}:null;
}

// Today and the middle of each of the next eleven months.
function monthsAhead(today){
 const [year,month]=today.split('-').map(Number);
 return Array.from({length:12},(_,i)=>{
  const m=(month-1+i)%12;
  return {month:m,date:i?`${year+Math.floor((month-1+i)/12)}-${String(m+1).padStart(2,'0')}-15`:today};
 });
}

// The daily and usage price of each of the next twelve months, or null. Where a
// file stops short of a month, the last published price carries on.
function yearPrices(rows,schedules,months){
 const out=[];let daily,usage,carried=false;
 for(const {month,date} of months){
  const live=rows.filter(x=>x.valid_from<=date&&(!x.valid_until||x.valid_until>=date));
  const fixed=live.filter(x=>x.kind==='F'),variable=live.filter(x=>x.kind==='V');
  if(fixed.length){const found=prices(fixed);if(found.length!==1)return null;daily=found[0]}else carried=true;
  if(variable.length){usage=variable}else carried=true;
  if(daily===undefined||!usage)return null;
  const price=monthPrice(usage,schedules,month);if(!price)return null;
  out[month]={daily,...price};
 }
 return {months:out,carried};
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
   if(x.close_date&&x.close_date<=today)continue;
   const key=JSON.stringify([x.plan_key,x.nsp,x.price_category,x.loss_category]);
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(x);
  }
  const months=monthsAhead(today);
  const seen=new Set();
  for(const rows of groups.values()){
   if(rows.some(x=>!Number.isFinite(x.rate)||x.rate<0||!(x.kind==='F'&&/^day$/i.test(x.unit)||x.kind==='V'&&x.unit==='kWh')))continue;
   const year=yearPrices(rows,byKey,months);
   if(!year)continue;
   const share=m=>monthDays[m]/365.25;
   const daily=year.months.reduce((n,x,m)=>n+x.daily*share(m),0);
   const usage=profile
    ?profile.readings.reduce((n,x)=>n+x.kwh*year.months[x.month-1].at(x.day,x.minute),0)
    :year.months.reduce((n,x,m)=>n+kwh*share(m)*x.average,0);
   let method=year.months.some(x=>x.timed)?(profile?'Half-hour usage':'Uniform half-hour consumption assumption'):'Flat usage';
   if(year.carried)method+=', last published price carried forward';
   const plan=rows[0].plan_name||'Plan from retailer tariff file';
   const annual=(daily*days+usage)*GST;
   // The same plan repeats for every connection point it covers.
   const identity=plan+'|'+annual.toFixed(2);
   if(seen.has(identity))continue;
   seen.add(identity);
   const asOf=rows[0].source_date||'';
   // Retailers are asked again every 90 days.
   const age=(Date.parse(today)-Date.parse(asOf))/86400000;
   const stale=!(age>=0&&age<=100);
   out.push({name:r.name,plan,annual,daily:year.months[months[0].month].daily*GST,url:'',sampled:false,method,asOf,sourceId:'email',exampleNetwork:network,freshness:{label:stale?'Older than 100 days':'Supplied by retailer '+asOf,stale,age}});
  }
 }
 return out.sort((a,b)=>a.annual-b.annual);
}
