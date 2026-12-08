// Estimates for retailers that charge the wholesale price as it moves. They
// replay last year's average prices, so they are a guide and not a quote.
import {wholesaleReference} from './wholesale-reference.js';

const GST=1.15;
// Vector's residential peak hours as a share of a year.
const peakShare=1133/8766;
const isPeak=({month,minute})=>(month>=6&&month<=8&&minute>=420&&minute<660)||(month>=5&&month<=9&&minute>=1020&&minute<1320);

// A published fee including GST. An unstated GST basis is treated as excluding
// it, so an estimate is never flattered.
function reader(r,planName){
 return (component,unit)=>{
  const rows=r.web.filter(x=>x.component===component&&x.unit===unit&&(!planName||x.plan===planName)&&Number.isFinite(x.amount)&&x.amount>=0);
  const row=rows.find(x=>!x.source_id.startsWith('snapshot-'))??rows[0];
  return row?{value:row.amount*(row.gst==='inclusive'?1:GST),amount:row.amount,source:row.source_id}:null;
 };
}
const none={value:0};

// Each retailer's own fees: per day, per kWh, per year and before starting.
const retailers={
 'Ecosmart':(r,userClass,ref)=>{
  const fee=reader(r),user=userClass==='low'?'Low User':'Standard User';
  return {plan:'Price not fixed; estimate ('+user+')',daily:[fee(user+' — daily charge','day'),fee('Metering','day')],kwh:[fee(user+' — service fee','kWh'),fee('Regulatory levies','kWh')],yearly:[],upfront:[]};
 },
 'Paua to the People':(r,userClass)=>{
  const fee=reader(r,userClass);
  return {plan:'Price not fixed; estimate ('+userClass+' user)',daily:[fee('Metering and administration daily','day')],kwh:[fee('Retailer components including levy','kWh')],yearly:[],upfront:[]};
 },
 'PowerHub':(r,userClass,ref)=>{
  const fee=reader(r);
  const times=(x,n)=>x&&{...x,value:x.value*n};
  // The smallest membership and joining fees, spread over its three years.
  return {plan:'Price not fixed; estimate (membership spread over 3 years)',daily:[{value:ref.meterDaily}],kwh:[fee('Consumption service','kWh'),fee('Levy','kWh')],
   yearly:[times(fee('Billing','month'),12),times(fee('Direct debit','payment'),12),times(fee('3-year Cat 1 membership','upfront'),1/3),times(fee('Switch-in','upfront'),1/3),times(fee('Residential credit check','upfront'),1/3)],upfront:[]};
 },
 'Aotea Energy':r=>{
  const fee=reader(r);
  const monthly=fee('Power plan','month');
  const upfront=[fee('Minimum battery','upfront'),fee('Advertised installation (conditions apply)','upfront')];
  const total=upfront.every(Boolean)?upfront.reduce((n,x)=>n+x.amount,0):0;
  return {plan:'Price not fixed; estimate, plus a battery from $'+total.toLocaleString('en-NZ')+' first',daily:[fee('Metering (policy; GST unverified)','day')],kwh:[fee('Levy (policy; GST unverified)','kWh')],yearly:[monthly&&{...monthly,value:monthly.value*12}],upfront};
 },
};

export function wholesaleEstimates(rs,kwh,network,userClass,{profile=null,now=new Date(),reference=wholesaleReference}={}){
 const ref=reference;
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Pacific/Auckland'}).format(now);
 const loss=ref.lossFactor[network],lines=ref.network[userClass];
 if(!loss||!lines||today>=ref.validUntil||!ref.energy.offPeak)return [];
 const days=profile?.days??365.25;
 const price=peak=>(peak?ref.energy.peak:ref.energy.offPeak)*loss*GST+(peak?lines.peak:lines.offPeak)*GST+ref.transmission;
 const supply=profile
  ?profile.readings.reduce((n,x)=>n+x.kwh*price(isPeak(x)),0)
  :kwh*(price(true)*peakShare+price(false)*(1-peakShare));
 const usage=profile?.kwh??kwh;
 const out=[];
 for(const r of rs){
  const build=retailers[r.name];if(!build)continue;
  const x=build(r,userClass,ref);
  if([...x.daily,...x.kwh,...x.yearly,...x.upfront].some(f=>!f))continue;
  const sum=list=>list.reduce((n,f)=>n+f.value,none.value);
  const annual=supply+lines.daily*GST*days+sum(x.daily)*days+sum(x.kwh)*usage+sum(x.yearly)*days/365.25;
  const source=r.sources.find(s=>s.id===[...x.kwh,...x.daily].find(f=>f.source)?.source);
  out.push({name:r.name,plan:x.plan,annual,method:'Wholesale prices from '+ref.energy.from+' to '+ref.energy.to+'; they change every half hour',url:source?.url??'',sourceId:'wholesale',asOf:ref.checked,exampleNetwork:null,sampled:true,freshness:{stale:false}});
 }
 return out;
}
