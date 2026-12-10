// Everything the charts and jokes say is worked out here from the comparison
// rows, so a retailer that changes its price changes its punchline too.
import {connections} from './connections.js';

// The name on the bill, where the Electricity Authority lists a parent company.
const brands={'Switch':'2degrees','Gallagher & Co Consultants':'Adonis Energy','For Our Good':'Nau Mai Rā','Pulse Energy Alliance':'Pulse Energy'};
export const brand=name=>brands[name]??name;
export const shortBrand=name=>brand(name).replace(/ (Prepay )?Energy$/,'');
export const brandSearch=name=>(name+' '+brand(name)+(name==='Switch'?' Slingshot Orcon':'')).toLowerCase();
// Some tariff files end a plan's name with an internal key.
export const planText=plan=>plan.replace(/_[0-9A-F]{16}_[A-Z]+$/,'');
export const ordinal=n=>n+(n%100>10&&n%100<14?'th':['th','st','nd','rd'][n%10]??'th');
export const piePrice=7;
const closed=new Set(['Glo-Bug']);
// Strings attached that change whether the price is worth having.
function strings(name,plan){
 const battery=/battery from \$[\d,]+/.exec(plan);
 if(battery)return 'Plus a '+battery[0];
 if(closed.has(name))return 'Existing customers only';
 if(name==='Switch')return 'Broadband required';
 if(/needs broadband or mobile/i.test(plan))return 'Needs its broadband or mobile';
 return /conditional discount/i.test(plan)?'With a conditional discount':'';
}

// Shown only beside a retailer that is dearer than most.
const quips={
 'Switch':'Two degrees of separation from a cheaper bill.',
 'Wise Prepay Energy':'You pay first. You also pay more.',
 'Deep Energy':'Deep pockets recommended.',
 'Nova Energy':'A nova is a star that suddenly gets much bigger. See also: this bill.',
 'Contact Energy':'Making contact with another retailer is free.',
 'Mercury':'It rises when things heat up.',
 'Genesis Energy':'In the beginning, there was a cheaper plan.',
 'Meridian Energy':'Well past the midpoint.',
 'Pulse Energy Alliance':'Check yours before opening the bill.',
 'Ecotricity':'Green power. Takes a fair bit of green.',
 'Octopus Energy':'Eight arms, one wallet.',
 'Electric Kiwi':'This kiwi has a big bill.',
 'Powershop':'You may want to shop around.',
 'Hanergy':'Hang on to your wallet.',
 'Telnet Energy':'Connection closed by foreign wallet.',
};
export const quip=name=>quips[name]??'The lights are no brighter for it.';

export function marketView(rows,homes=connections){
 const allHomes=Object.values(homes).reduce((n,[count])=>n+count,0);
 const named=rows.filter(x=>x.estimate).map(x=>({
  name:x.name,label:brand(x.name),note:strings(x.name,x.estimate.plan),cost:x.estimate.cost,plan:planText(x.estimate.plan),asOf:x.estimate.asOf,
  ranged:x.estimate.maximum-x.estimate.annual>1,low:x.estimate.annual,high:x.estimate.maximum,
  floating:x.estimate.sourceId==='wholesale',homes:homes[x.name]?.[0]??0,change:homes[x.name]?.[1]??0,
 }));
 const fixed=named.filter(x=>!x.floating).sort((a,b)=>a.cost-b.cost);
 const cheapest=fixed.find(x=>!closed.has(x.name)&&!x.ranged);
 if(!cheapest)return null;
 const byHomes=fixed.filter(x=>x.homes>0).sort((a,b)=>b.homes-a.homes);
 fixed.forEach((x,i)=>{x.rank=i+1;x.extra=Math.max(0,x.cost-cheapest.cost)});
 byHomes.forEach((x,i)=>{x.homesRank=i+1});
 // A midpoint of a wide range is too shaky to make fun of.
 const sure=fixed.filter(x=>!x.ranged&&!closed.has(x.name));
 const dearestOf=list=>list.reduce((a,b)=>!a||b.cost>a.cost?b:a,null);
 const roast=sure.filter(x=>x.extra>=piePrice).slice(-3).reverse().map(x=>({...x,pies:Math.floor(x.extra/piePrice)}));
 const popular=byHomes.slice(0,10);
 const byPrice=[...popular].sort((a,b)=>a.cost-b.cost);
 const bigThree=byHomes.slice(0,3),cheapFive=fixed.slice(0,5);
 const share=list=>allHomes?list.reduce((n,x)=>n+x.homes,0)/allHomes:0;
 const pricedHomes=fixed.reduce((n,x)=>n+x.homes,0);
 const moved=[...fixed].filter(x=>x.change).sort((a,b)=>b.change-a.change);
 return {
  fixed,floating:named.filter(x=>x.floating).sort((a,b)=>a.cost-b.cost),unpriced:rows.filter(x=>!x.estimate).map(x=>brand(x.name)),
  cheapest,dearest:dearestOf(sure),roast,
  popular:popular.map((x,i)=>({...x,from:i,to:byPrice.indexOf(x)})),
  biggest:byHomes[0]??null,
  bigThree,bigThreeShare:share(bigThree),bigThreeDearest:dearestOf(bigThree.filter(x=>!x.ranged)),
  cheapFive,cheapFiveShare:share(cheapFive),
  // What the average home's retailer charges over the cheapest, weighted by homes.
  averageExtra:pricedHomes?fixed.reduce((n,x)=>n+x.extra*x.homes,0)/pricedHomes:0,
  gainer:moved[0]?.change>0?moved[0]:null,loser:moved.at(-1)?.change<0?moved.at(-1):null,
 };
}

// Puts each bird on the first wire with room for it, adding wires as needed.
// Items need a centre x and a width; returns the wire number of each.
export function perch(items,gap=6){
 const wires=[];
 return items.map(({x,width})=>{
  const left=x-width/2,right=x+width/2;
  let i=wires.findIndex(w=>w.every(([a,b])=>right+gap<=a||left>=b+gap));
  if(i<0){i=wires.length;wires.push([])}
  wires[i].push([left,right]);
  return i;
 });
}

// Round axis steps covering a range.
export function ticks(min,max,count=5){
 const rough=(max-min)/count||1,power=10**Math.floor(Math.log10(rough));
 const step=[1,2,5,10].map(n=>n*power).find(n=>n>=rough);
 const out=[];
 for(let v=Math.ceil(min/step)*step;v<=max+1e-9;v+=step)out.push(v);
 return out;
}
