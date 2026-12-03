// Read-only assigned retailer adapters. No signup, form submission, or account changes.
import {captureWise} from './direct-browser.mjs';
import {enhanceSeven,wiseFollowup} from './seven-followup.mjs';
import {switchPowerDiscount} from './seven-exact.mjs';
import {readFile} from 'node:fs/promises';
import {liveVectorDistributionForICP} from './remaining-nine.mjs';
export const sources={
 'Switch':'https://www.2degrees.nz/power',
 'Wise Prepay Energy':'https://www.wiseprepay.co.nz/plans',
 'For Our Good':'https://www.forourgood.nz/',
 'Hanergy':'https://hanergy.nz/event/hanergy-12-month-fixed-price-electricity-broadband-bundle/',
 'Simply Energy':'https://simplyenergy.co.nz/electricity-supply/',
 'Plus Energy':'https://communitypower.co.nz/about-us/faqs/',
 'Gallagher & Co Consultants':'https://adonisenergy.net/electricity',
 'Deep Energy':'https://www.deepenergy.co.nz/pricing/',
 'Stack Energy':'https://cnergy.co.nz/',
 'PowerHub':'https://www.powerhubgroup.com/faqs'
};
export const simplySpotPricing='https://simplyenergy.co.nz/help-and-support/spot-pricing/';
export const simplyTransmissionPricing='https://simplyenergy.co.nz/price-change-notification-april-2026/';
export const deepJoinURL='https://www.deepenergy.co.nz/join/';
export const plusTerms='https://communitypower.co.nz/about-us/terms-and-conditions/';
const tidy=t=>t.replace(/\u00a0/g,' ').replace(/\r/g,'');
const need=(t,re)=>{if(!re.test(t))throw Error('Expected source evidence missing: '+re.source)};
const number=(t,re)=>{const m=t.match(re);if(!m)throw Error('Expected price missing: '+re.source);const n=Number(m[1].replaceAll(',',''));if(!Number.isFinite(n)||n<0)throw Error('Invalid price');return n};
const money=n=>'$'+n.toFixed(4);
const catalogue=(Retailer,Status,Plans=[])=>({Retailer,Source:sources[Retailer],Status,Plans});
const result=(cat,Rates=[])=>({Catalogues:[cat],Rates});
const plan=(Name,ID='')=>({Name,ID});
export function parseDeep(text){
 const t=tidy(text);
 need(t,/Current \(from now\)/i);
 const current=t.split(/Current \(from now\)/i)[1].split(/\nFrom \d{1,2} [A-Za-z]+ \d{4}/i)[0];
 need(t,/Switching an existing connected property to us is free/i);
 need(t,/Account setup \/ onboarding\s+\$0\.00/i);
 const rates=[];
 for(const [id,name,description] of [
 ['DEEP-STD-ANY','Standard Anytime','Published residential standard tariff.'],
 ['DEEP-LFC-ANY','Low Fixed Charge Anytime (approval required)','Principal residence, under about 8,000 kWh/year, application required.']]){
  const pos=current.indexOf('Product ID: '+id);
  if(pos<0)throw Error('Current product missing');
  const section=current.slice(pos).split(/\n(?:Low Fixed Charge Anytime|Standard Anytime)\s*\n/)[0];
  need(section,/Charge\s+Excl\. GST\s+Incl\. GST/i);
  const daily=number(section,/Daily fixed charge\s+\$[\d.]+ per day\s+\$([\d.]+) per day/i);
  const usage=number(section,/Usage charge\s+\$[\d.]+ per kWh\s+\$([\d.]+) per kWh/i);
  const levy=number(section,/Electricity Authority levy\s+\$[\d.]+ per kWh\s+\$([\d.]+) per kWh/i);
  rates.push({Retailer:'Deep Energy',Name:name,Region:'Auckland',Daily:daily,Flat:Number((usage+levy).toFixed(6)),GSTInclusive:true,PublishedComplete:true,Restriction:name.includes('Low')?'Low-user usage and residence requirements':'',Source:sources['Deep Energy'],Note:description+' Includes published levy; no setup/switch fee; optional service fees and conditional refundable bond excluded.'});
 }
 return result(catalogue('Deep Energy','Published residential list rates. Future and existing-customer-only TOU offers excluded.',[plan('Standard Anytime','DEEP-STD-ANY'),plan('Low Fixed Charge Anytime','DEEP-LFC-ANY')]),rates);
}
export function parseDeepJoin(text,form){
 const t=tidy(text);
 need(t,/Request to open a Deep Energy account/i);
 need(t,/we will review your request and send a secure link to confirm your supply details and accept our terms/i);
 need(t,/This is not an instant approval/i);
 need(t,/we will contact you before any supply starts/i);
 if(form?.method?.toLowerCase()!=='post'||new URL(form.action).origin!=='https://www.deepenergy.co.nz'||new URL(form.action).pathname!=='/join/')throw Error('Deep Energy join form changed');
 const fields=new Set(form.fields??[]);
 for(const required of ['full_name','email','phone','supply_address','icp'])if(!fields.has(required))throw Error('Deep Energy request fields changed: '+required);
 return 'Published pricing is separate from the account application; no submission or address lookup was made.';
}
export function parseHanergy(text){
 const t=tidy(text);need(t,/Vector Network Only/i);need(t,/12.month/i);need(t,/broadband/i);
 const plans=[], energy=[];
 for(const [label,end] of [['Low User Plan','Standard User Plan'],['Standard User Plan','']]){
  const x=t.split(label)[1];if(!x)throw Error('Plan not found');const sec=end?x.split(end)[0]:x.slice(0,500);
  const daily=number(sec,/Daily Charge:\s*\$([\d.]+)\s*\+ GST\/day/i)*1.15;
  const flat=number(sec,/Usage Rate:\s*\$([\d.]+)\s*\+ GST\/kWh/i)*1.15;
  plans.push(label+': '+money(daily)+'/day, '+money(flat)+'/kWh incl. GST');
  energy.push({Name:label,Daily:Number(daily.toFixed(6)),Flat:Number(flat.toFixed(6))});
 }
 const broadband=[];
 for(const label of ['Fibre 100','Fibre 500','Fibre 920']){
  const sec=t.split(label)[1]?.slice(0,300);if(!sec)throw Error('Missing broadband tier '+label);
  const intro=number(sec,/First 3 months:\s*\$([\d.]+)\/month/i);
  const monthly=number(sec,/Thereafter:\s*\$([\d.]+)\/month/i);
  const standalone=number(sec,/Broadband-only price:\s*\$([\d.]+)\/month/i);
  if(Math.abs(intro*2-monthly)>0.01)throw Error('Broadband promotion changed');
  broadband.push({Name:label,IntroMonths:3,Intro: intro,Monthly:monthly,Standalone:standalone});
 }
 const cat=catalogue('Hanergy','Conditional Vector broadband bundle only; '+plans.join('; ')+'. Broadband first-year advertised charges: '+broadband.map(b=>b.Name+' $'+(b.Intro*b.IntroMonths+b.Monthly*(12-b.IntroMonths)).toFixed(2)).join(', ')+'. 12-month fixed term; broadband GST basis, levy, other fees and ICP eligibility unverified.');
 cat.ConditionalRates=energy.flatMap(e=>broadband.map(b=>({Name:e.Name+' + '+b.Name,Daily:e.Daily,Peak:e.Flat,OffPeak:e.Flat,PeakSchedule:'Anytime',BroadbandFirstYear:b.Intro*b.IntroMonths+b.Monthly*(12-b.IntroMonths),Note:'Electricity GST-inclusive; broadband advertised amount, GST basis unconfirmed; levy/other fees and property eligibility unverified.'})));
 return result(cat);
}
export function parseAdonis(text){
 const t=tidy(text);need(t,/Contact us for location specific pricing/i);need(t,/Daily rates may vary depend on location/i);need(t,/Prices include GST/i);
 const res=t.split('Residential Plans')[1]?.split('Small Office')[0];if(!res)throw Error('Residential section missing');
 const offers=[],conditional=[];
 need(t,/General all areas except Aurora Energy and Network Tasman/i);
 need(t,/Peak:\s*Weekdays\s*\(including public holidays\)\s*:\s*0700 to 1100 and 1700 to 2100/i);
 need(t,/Off Peak:\s*Weekdays\s*\(including public holidays\)\s*:\s*1100 to 1700 and 2100 to 0700/i);
 need(t,/Weekends:\s*All Times/i);
 for(const [name,end] of [['Standard Everyday','Time of Use'],['Time of Use','Go Green']]){
  const sec=res.split(name)[1]?.split(end)[0];if(!sec)throw Error('Missing residential offer');
  const peak=number(sec,/\$([\d.]+)\s*\/Peak variable \/kWh/i);
  const off=number(sec,/\$([\d.]+)\s*\/Off Peak variable \/kWh/i);
  const day=number(sec,/\$([\d.]+)\s*\/day/i);
  const levy=number(sec,/EA regulatory fee\s*\$([\d.]+)\s*\/kwh/i);
  offers.push(name+': '+money(day)+'/day, '+money(peak+levy)+' peak / '+money(off+levy)+' off-peak per kWh');
  conditional.push({Name:name,Daily:day,Peak:Number((peak+levy).toFixed(6)),OffPeak:Number((off+levy).toFixed(6)),PeakSchedule:'Weekdays 07:00–11:00 and 17:00–21:00 (including public holidays); weekends off-peak',Note:'GST and published levy included; location-specific daily charge, actual quote and additional service fees unverified.'});
 }
 const solar=res.split('Go Green')[1];
 if(solar&&/coming Soon/i.test(solar)){
  const day=number(solar,/\$([\d.]+)\s*\/day/i);
  const usage=number(solar,/\$([\d.]+)\s*\/all day variable \/kWh/i);
  const levy=number(solar,/EA regulatory fee\s*\$([\d.]+)\s*\/kwh/i);
  conditional.push({Name:'Go Green (solar)',Daily:day,Peak:Number((usage+levy).toFixed(6)),OffPeak:Number((usage+levy).toFixed(6)),PeakSchedule:'Anytime',Note:'GST and levy included; solar eligibility and location-specific daily rate unverified. Export is advertised as coming soon and excluded.'});
 }
 const cat=catalogue('Gallagher & Co Consultants','Indicative GST-inclusive Adonis Energy rates: '+offers.join('; ')+'. Published weekday peak 07:00–11:00 and 17:00–21:00 (including public holidays); weekends off-peak. Location-specific daily rate requires quote; no fixed term/break fee, additional service fees may apply.');
 cat.ConditionalRates=conditional;
 return result(cat);
}
export function parsePowerHub(text){
 const t=tidy(text);need(t,/wholesale spot price/i);need(t,/network, metering and Electricity Authority levy charges/i);need(t,/include GST/i);
 const service=number(t,/flat service fee of ([\d.]+) cents per kWh/i);
 const bill=number(t,/\$([\d.]+) a month for billing/i);
 const membership=number(t,/Cat 1, it is \$([\d,.]+) for three years/i);
 const dd=number(t,/\$([\d.]+) for a direct debit/i);
 const card=number(t,/([\d.]+)% \(minimum \$[\d.]+\) on a card/i);
 const check=number(t,/credit check, \$([\d.]+) residential/i);
 const switchIn=number(t,/and a \$([\d.]+) switch-in/i);
 return result(catalogue('PowerHub','Wholesale pass-through; '+service+'c/kWh service, $'+bill+'/month billing, $'+membership+' three-year Cat 1 membership, $'+dd+' direct debit or '+card+'% card fee, $'+check+' credit check and $'+switchIn+' switch-in (GST included). Refundable prudential separate. Actual half-hours, network/meter/levy costs and property acceptance needed; not a fixed-rate offer.'));
}
export function parseSimply(supplyText,spotText,vectorNetworkText){
 const supply=tidy(supplyText),spot=tidy(spotText);
 need(supply,/commercial and industrial sectors/i);
 need(supply,/range of supply options/i);
 need(supply,/Leave us your details and we.ll be in touch/i);
 need(spot,/real-time, fluctuating market costs of electricity/i);
 need(spot,/\(Energy Charges \+ Spot Fee\)\s*x\s*Load/i);
 need(spot,/final price at the relevant Grid Exit Point \(GXP\)/i);
 need(spot,/\$\/MWh divided by 10/i);
 const fee=number(spot,/set at ([\d.]+) c\/kWh/i);
 const network=tidy(vectorNetworkText??'');
 need(network,/Vector Networks/i);
 need(network,/Transmission charges/i);
 const transmission=number(network,/from 1 April 2026 this rate will change to \$([\d.]+)\/kWh from the current \$[\d.]+\/kWh/i);
 need(network,/forecasted electricity consumption for our customers from 1 April 2026 to 31 March 2027/i);
 need(network,/wash up before September 2027/i);
 const cat=catalogue('Simply Energy',`Public supply options are described for commercial and industrial customers and require a contact enquiry. Spot offer formula is final GXP price in $/MWh divided by 10, plus ${fee}c/kWh, multiplied by actual half-hour load. Vector publishes a $${transmission.toFixed(4)}/kWh transmission pass-through effective 1 April 2026, allocated on forecast consumption and subject to a later wash-up. Retail daily supply, metering/administration and tax bases remain unpublished; Vector distribution charges are available separately by exact ICP category. This is not a complete household tariff. No form submitted.`);
 cat.Components=[
  {Label:'Spot fee',Amount:Math.round(fee/100*1e6)/1e6,Unit:'kWh',Currency:'NZD',TaxBasis:'unverified',Source:simplySpotPricing},
  {Label:'Vector transmission pass-through',Amount:transmission,Unit:'kWh',Currency:'NZD',TaxBasis:'unverified',EffectiveFrom:'2026-04-01',Basis:'Forecast consumption; annual wash-up applies',Source:simplyTransmissionPricing},
 ];
 return result(cat);
}
export function parsePlusDonation(text){
 const t=tidy(text);
 need(t,/For residential consumers,\s*1 cent per kilowatt hour \(kWh\)/i);
 need(t,/your donation amount of 1 cent per kWh is included within your per kWh electricity charge/i);
 return {Label:'Residential donation component',Amount:0.01,Unit:'kWh',Currency:'NZD',TaxBasis:'included in underlying electricity tariff; tariff tax basis not separately specified',IncludedInPerKWhRate:true,AdditionalBillCharge:false,Source:plusTerms};
}
export function parseStatus(name,text,extra={}){
 const t=tidy(text);
 switch(name){
 case 'Switch':{
  need(t,/Power is only available when bundled with a 2degrees Broadband plan/i);
  const discount=switchPowerDiscount(t);
  return result(catalogue(name,'2degrees broadband required; '+(discount>0?(discount*100)+'% advertised power-bill discount.':'No electricity discount assumed; current offer advertises broadband discount.')+' Address qualification and checkout tariff required; electricity-only offer unavailable.'));
 }
 case 'For Our Good':
  need(t,/For Our Good Ltd/i);need(t,/Contact/i);
  return result(catalogue(name,'Official site offers contact only; no published tariff or ICP qualification found. New-customer eligibility unknown.'));
 case 'Simply Energy':
  need(t,/commercial and industrial/i);need(t,/Leave us your details/i);
  return result(catalogue(name,'Commercial/custom supply is described; contact form only. Residential signup and property eligibility are unconfirmed.'));
 case 'Stack Energy':
  need(t,/One invoice is all it takes for a quick, easy quote/i);need(t,/Sign up\s*with an address/i);
  return result(catalogue(name,'C+nergy (Stack Power STAK); invoice-based quote and app signup; no public all-in tariff or verified ICP offer.'));
 case 'Plus Energy': {
  need(t,/Plus Energy Limited/i);need(t,/(?:JOIN NOW|REQUEST A QUOTE)/i);need(t,/pay no more than you pay today/i);
  const cat=catalogue(name,'Community Power price-match or bespoke quote based on existing bill; no standard unit/daily rate or property acceptance. Residential donation is 1c/kWh included in the electricity charge, not an additional bill charge.');
  if(extra.terms)cat.Components=[parsePlusDonation(extra.terms)];
  return result(cat);
 }
 default:throw Error('Unknown evidence adapter');
 }
}
export async function runAssigned(page,name){
 const source=sources[name];
 try{
  await page.goto(source,{waitUntil:'domcontentloaded',timeout:12000});
  let err;
  for(let attempt=0;attempt<5;attempt++){
   try{
    if(name==='Wise Prepay Energy'){
     const c=await page.evaluate(captureWise);
     c.Status='Quote required by address or ICP; prepaid, low-user eligibility and fees require confirmation.';
     try{await wiseFollowup(page,c)}catch{c.Status+=' Live ICP and fee lookup failed.'}
     return result(c);
    }
    // Some sites use scroll animations which hide the primary text from innerText.
    const text=await page.evaluate(name=>name==='Stack Energy' ? document.body?.textContent.replace(/\s+/g,' ')??'' : name==='Gallagher & Co Consultants' ? (document.body?.innerText??'')+'\n'+(document.body?.textContent??'').replace(/\s+/g,' ') : document.body?.innerText??'',name);
    if(name==='Deep Energy'){
     const r=parseDeep(text);
     await page.goto(deepJoinURL,{waitUntil:'domcontentloaded',timeout:12000});
     const evidence=await page.evaluate(()=>{const f=[...document.forms].find(x=>[...x.elements].some(e=>e.name==='supply_address'));return {text:[...document.querySelectorAll('p,h1,h2,h3,li')].map(x=>x.textContent.trim()).filter(Boolean).join('\n'),form:f?{action:f.action,method:f.method,fields:[...f.elements].map(x=>x.name)}:null}});
     r.Catalogues[0].Status+=' '+parseDeepJoin(evidence.text,evidence.form);
     return r;
    }
    if(name==='Hanergy')return enhanceSeven(page,name,parseHanergy(text));
    if(name==='Gallagher & Co Consultants')return enhanceSeven(page,name,parseAdonis(text));
    if(name==='PowerHub')return parsePowerHub(text);
    if(name==='Simply Energy'){
     const extract=()=>page.evaluate(()=>[...document.querySelectorAll('p,h1,h2,h3,li')].map(x=>x.textContent.trim()).filter(Boolean).join('\n'));
     const supply=await extract();
     await page.goto(simplySpotPricing,{waitUntil:'domcontentloaded',timeout:12000});
     const spot=await extract();
     await page.goto(simplyTransmissionPricing,{waitUntil:'domcontentloaded',timeout:12000});
     const vectorNetwork=await page.locator('tr').filter({hasText:/Vector Networks/}).innerText();
     const captured=await enhanceSeven(page,name,parseSimply(supply,spot,vectorNetwork));
     const household=JSON.parse(await readFile(new URL('../data/household.json',import.meta.url),'utf8'));
     const asOf=new Intl.DateTimeFormat('en-CA',{timeZone:'Pacific/Auckland',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
     try{
      const distribution=await liveVectorDistributionForICP(page,household.ICP,asOf);
      const components=captured.Catalogues[0].Components;
      components.push(
       {Label:'Vector distribution daily charge',Amount:distribution.Daily,Unit:'day',Currency:'NZD',TaxBasis:'ex-GST',EffectiveFrom:distribution.Effective,Source:distribution.Source},
       {Label:'Vector distribution peak',Amount:distribution.Peak,Unit:'kWh',Currency:'NZD',TaxBasis:'ex-GST',EffectiveFrom:distribution.Effective,Source:distribution.Source},
       {Label:'Vector distribution off-peak',Amount:distribution.OffPeak,Unit:'kWh',Currency:'NZD',TaxBasis:'ex-GST',EffectiveFrom:distribution.Effective,Source:distribution.Source}
      );
      captured.Catalogues[0].VectorDistribution=distribution;
      captured.Catalogues[0].Status+=' Exact public EA ICP lookup confirms Vector category '+distribution.Category+', loss factor '+distribution.LossFactor+', and distribution charges $'+distribution.Daily.toFixed(4)+'/day plus $'+distribution.Peak.toFixed(4)+'/kWh peak, $'+distribution.OffPeak.toFixed(4)+'/kWh off-peak (ex GST).';
     }catch(e){captured.Catalogues[0].Status+=' Exact Vector network category refresh unavailable: '+String(e.message).split('\n')[0]+'.'}
     return captured;
    }
    if(name==='Plus Energy'){
     await page.goto(plusTerms,{waitUntil:'domcontentloaded',timeout:12000});
     const terms=await page.evaluate(()=>{const heading=[...document.querySelectorAll('dl.accordionJs dt')].find(x=>/5\. Donations And Donation Amounts/i.test(x.innerText));const section=heading?.nextElementSibling;return section?.tagName==='DD'?section.textContent??'':''});
     return enhanceSeven(page,name,parseStatus(name,text,{terms}));
    }
    return enhanceSeven(page,name,parseStatus(name,text));
   }catch(e){err=e;if(attempt<4)await new Promise(r=>setTimeout(r,750))}
  }
  throw err;
 }catch(e){
  const message=String(e.message).split('\n')[0];
  console.error(name+' assigned adapter: '+message);
  return result(catalogue(name,name==='Stack Energy'&&/ERR_CONNECTION_REFUSED|ERR_NAME_NOT_RESOLVED/.test(message)?'Official site unreachable; no automated tariff or ICP eligibility verified.':'Refresh failed; no new prices or eligibility asserted.'));
 }
}
export async function refreshAssigned(page,direct){
 for(const name of [...Object.keys(sources).filter(x=>x!=='Stack Energy'),'Stack Energy']){
  const r=await runAssigned(page,name);
  // Replace just this workstream's entries, preserving every other retailer.
  direct.Catalogues=direct.Catalogues.filter(x=>x.Retailer!==name).concat(r.Catalogues);
  direct.Rates=direct.Rates.filter(x=>x.Retailer!==name).concat(r.Rates);
 }
}
