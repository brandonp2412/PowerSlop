export const labels={email:'Email tariff data',regional:'Regional example',sampled:'Sampled connection rates',comparison:'Comparison source rates',partial:'Partial evidence',missing:'No pricing data'};
export function retailers(d){
 return d.registry.traders.map(name=>{
  const sources=d.manifest.filter(s=>(d.registry.aliases[s.retailer]??s.retailer)===name).map(s=>({...s,...d.sources.find(r=>r.source_id===s.id)}));
  const web=d.websiteRates.filter(r=>sources.some(s=>s.id===r.source_id));
  const email=d.emailRates.filter(r=>(d.registry.aliases[r.retailer]??r.retailer)===name);
  const level=email.length?'email':web.some(r=>['regional-example','regional-list-rate'].includes(sources.find(s=>s.id===r.source_id)?.scope))?'regional':web.some(r=>sources.find(s=>s.id===r.source_id)?.scope==='sampled-connection-rate')?'sampled':web.some(r=>sources.find(s=>s.id===r.source_id)?.scope==='comparison-source-sample')?'comparison':web.length?'partial':'missing';
  return {name,sources,web,email,level,count:web.length+email.length};
 });
}
export function estimates(rs,kwh,network,userClass="standard"){
 if(network!=='VECT')return [];
 const out=[];
 for(const r of rs){
  const groups=Map.groupBy(r.web,x=>x.source_id+'|'+x.plan);
  for(const rows of groups.values()){
   const source=r.sources.find(s=>s.id===rows[0].source_id);
   const plan=rows[0].plan.toLowerCase();
   if((userClass==='standard'&&/low[_ -]?user/.test(plan))||(userClass==='low'&&!/low[_ -]?user/.test(plan)))continue;
   if(!['regional-example','regional-list-rate'].includes(source?.scope)||rows.length!==2||rows.some(x=>x.amount==null||x.amount<0||!['inclusive','exclusive'].includes(x.gst)))continue;
   const daily=rows.find(x=>x.unit==='day'&&/daily/i.test(x.component));
   const use=rows.find(x=>x.unit==='kWh'&&x.start==null&&/^(anytime usage|usage|usage including levy|anytime including levy)$/i.test(x.component));
   if(!daily||!use)continue;
   const gross=x=>x.amount*(x.gst==='exclusive'?1.15:1);
   out.push({name:r.name,plan:daily.plan,annual:gross(daily)*365.25+gross(use)*kwh,daily:gross(daily),unit:gross(use),url:source.url});
  }
 }
 return out.filter((r,i)=>out.findIndex(x=>x.name===r.name&&Math.abs(x.annual-r.annual)<0.01)===i).sort((a,b)=>a.annual-b.annual);
}
export const money=n=>new Intl.NumberFormat('en-NZ',{style:'currency',currency:'NZD',maximumFractionDigits:0}).format(n);
export function rateText(r){return r.amount==null?'Variable':r.unit==='kWh'?(r.amount*100).toFixed(2)+'¢':r.unit==='fraction'?(r.amount*100).toFixed(1)+'%':r.unit==='multiplier'?r.amount+'×':r.unit==='boolean'?(r.amount?'Yes':'No'):['months','kWh/year'].includes(r.unit)?String(r.amount):'$'+r.amount.toFixed(2)}
