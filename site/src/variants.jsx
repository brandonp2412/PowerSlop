import React,{useState,useEffect,useMemo} from 'react';
import {retailers,estimates,labels,money} from './model.js';
import './variants.css';
import {UsageProfile} from './usage-profile.jsx';

const repo='https://github.com/brandonp2412/PowerSlop';
const official='https://www.ea.govt.nz/your-power/your-meter/icp/';
const options=[
 {id:'1',name:'Utility',description:'Direct, single-column public service form'},
 {id:'2',name:'Workbench',description:'Compact dark inputs beside results'},
 {id:'3',name:'Consumer guide',description:'Editorial layout with plain-language guidance'},
 {id:'4',name:'Step by step',description:'One focused decision at a time'},
 {id:'5',name:'Rate desk',description:'Dense, sortable comparison workspace'}
];

function Arrow(){return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="17" height="17"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>}
function dateString(value){return value?new Date(value+'T12:00:00').toLocaleDateString('en-NZ',{day:'numeric',month:'short',year:'numeric'}):'Not yet updated'}
export function VariantApp({initial}){
 const [variant,setVariant]=useState(options.some(o=>o.id===initial)?initial:'1');
 const [data,setData]=useState(null),[failed,setFailed]=useState(false),[reload,setReload]=useState(0);
 const [mode,setMode]=useState('address'),[property,setProperty]=useState(''),[network,setNetwork]=useState(''),[annual,setAnnual]=useState(''),[profile,setProfile]=useState(null),[includeSampled,setIncludeSampled]=useState(false),[userClass,setUserClass]=useState('standard');
 const [result,setResult]=useState(null),[step,setStep]=useState(1),[showAll,setShowAll]=useState(false),[sort,setSort]=useState('cost'),[filter,setFilter]=useState('');
 useEffect(()=>{let active=true;setFailed(false);fetch(import.meta.env.BASE_URL+'catalogue.json',{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(d=>{if(active)setData(d)}).catch(()=>{if(active)setFailed(true)});return()=>{active=false}},[reload]);
 const rs=useMemo(()=>data?retailers(data):[],[data]);
 const coverage=rs.filter(r=>r.count).length;
 const updated=data?.sources?.map(x=>x.checked_on).filter(Boolean).sort().at(-1);
 const lookupValid=mode==='icp'?/^[0-9]{10}[A-Z0-9]{5}$/i.test(property.trim()):/^\S+\s+[^,]+/.test(property.trim());
 const parts=property.trim().match(/^(\S+)\s+([^,]+)(?:,\s*(.*))?$/);
 const lookup=mode==='icp'?official+'?icp='+encodeURIComponent(property.trim().toUpperCase()):parts?'https://www.ea.govt.nz/your-power/your-meter/address/?'+new URLSearchParams({streetNumber:parts[1],streetName:parts[2],suburbOrTown:parts[3]||''}):'https://www.ea.govt.nz/your-power/my-meter/';
 const validUsage=Number(annual)>0&&Number(annual)<=365000;
 const ready=network&&validUsage&&data;
 function selectVariant(id){setVariant(id);setStep(1);const u=new URL(location.href);u.searchParams.set('preview',id);history.replaceState(null,'',u);window.scrollTo(0,0)}
 function changeNetwork(v){setNetwork(v);setResult(null)}
 function changeAnnual(v){setAnnual(v);setProfile(null);setResult(null)}
 function compare(e){e?.preventDefault();if(!ready)return;setResult({network,kwh:profile?.kwh??Number(annual),rows:estimates(rs,profile?.kwh??Number(annual),network,userClass,{profile,includeSampled})});if(variant==='4')setStep(3)}
 const ranked=result?.rows??[];
 const unranked=rs.filter(r=>!ranked.some(x=>x.name===r.name));
 function Property(){return <div className="v-fields"><fieldset><legend>Search by</legend><div className="v-toggle">{['address','icp'].map(m=><button type="button" key={m} aria-pressed={mode===m} onClick={()=>{setMode(m);setProperty('')}}>{m==='address'?'Address':'ICP number'}</button>)}</div></fieldset><label htmlFor="v-property">{mode==='address'?'Street address':'ICP number'}</label><div className="v-lookup"><input id="v-property" autoComplete="off" placeholder={mode==='address'?'Street address':'15-character ICP'} value={property} maxLength={mode==='icp'?15:180} onChange={e=>setProperty(e.target.value)}/><a className="v-btn secondary" href={lookupValid?lookup:undefined} aria-disabled={!lookupValid} target="_blank" rel="noreferrer">Look up <Arrow/></a></div><p className="v-help">Lookup opens the Electricity Authority. Select the network from your connection details.</p><label htmlFor="v-network">Electricity network</label><select id="v-network" value={network} onChange={e=>changeNetwork(e.target.value)} required><option value="">Select network</option><option value="VECT">Vector — Auckland / VECT</option><option value="UNET">Vector — North Shore / UNET</option><option value="other">Other NZ network</option></select></div>}
 function Usage(){return <div className="v-fields"><label htmlFor="v-annual">Annual usage (kWh)</label><input id="v-annual" value={annual} type="number" min="1" max="365000" step="any" placeholder="e.g. 8000" onChange={e=>changeAnnual(e.target.value)} required/><p className="v-help">Use the total from your last 12 months of bills.</p><label htmlFor="v-class">User category</label><select id="v-class" value={userClass} onChange={e=>{setUserClass(e.target.value);setResult(null)}}><option value="standard">Standard user</option><option value="low">Low user (if eligible)</option></select><UsageProfile profile={profile} setProfile={setProfile} includeSampled={includeSampled} setIncludeSampled={setIncludeSampled} network={network} setAnnual={setAnnual} onReset={()=>setResult(null)}/></div>}
 function Action(){return <button className="v-btn main" disabled={!ready} type="submit">Compare plans <Arrow/></button>}
 function Coverage(){return <div className="v-coverage"><strong>{data?coverage+' of '+rs.length:'—'} Auckland retailers</strong><p>have tariff evidence. Complete prices may still be unavailable.</p><a href="./" onClick={e=>{e.preventDefault();const u=new URL(location.href);u.searchParams.delete('preview');u.searchParams.set('page','catalogue');location.href=u.href}}>Full tariff catalogue <Arrow/></a>{data?.quality&&<p>{data.quality.withImportPricePairs} of {data.quality.retailerCount} have daily and usage price evidence.</p>}<small>Data checked {dateString(updated)}</small></div>}
 function Results({always=false,table=false}){
  if(!result&&!always)return null;
  const rows=[...ranked].sort((a,b)=>sort==='name'?a.name.localeCompare(b.name):a.annual-b.annual);
  const list=unranked.filter(r=>r.name.toLowerCase().includes(filter.toLowerCase()));
  return <section className="v-results" aria-live="polite"><div className="v-result-heading"><h2>{result?'Estimated annual costs':'Comparison results'}</h2>{result&&<span>{result.kwh.toLocaleString('en-NZ')} kWh/year</span>}</div>
   {!result?<div className="v-empty"><p>Enter your connection and usage to calculate available estimates.</p><p>Missing prices are never treated as free.</p></div>:<><p className="v-help">Estimates include GST and modeled recurring charges. Sampled rates are not address-qualified; conditional discounts and event fees are excluded.</p>{rows.length?(table?<table className="v-table"><thead><tr><th><button onClick={()=>setSort('name')}>Retailer</button></th><th>Plan</th><th><button onClick={()=>setSort('cost')}>Annual cost</button></th></tr></thead><tbody>{rows.map((r,i)=><tr key={i}><td><a href={r.url}>{r.name}</a></td><td>{r.plan}<small>{r.method}{r.sampled?' · sampled':''}</small></td><td>{money(r.annual)}</td></tr>)}</tbody></table>:<div className="v-rates">{rows.map((r,i)=><article key={i}><div><strong>{r.name}</strong><small>{r.plan} · {r.method}{r.sampled?' · sampled':''} · <a href={r.url}>Source</a>{r.asOf?' · '+r.asOf:''}{r.freshness?.stale?' · older or retained data':''}</small></div><strong>{money(r.annual)}<small>per year</small></strong></article>)}</div>):<p className="v-empty">No comparable rate examples for this network yet.</p>}</>}
   <div className="v-unranked"><button type="button" onClick={()=>setShowAll(!showAll)} aria-expanded={showAll}>{result?'Not ranked':'Retailers in catalogue'} ({unranked.length}) <span>{showAll?'−':'+'}</span></button>{showAll&&<><input aria-label="Filter retailers" placeholder="Search retailer" value={filter} onChange={e=>setFilter(e.target.value)}/>{list.map(r=><div className="v-list-row" key={r.name}><span>{r.name}</span><small>{labels[r.level]}</small></div>)}</>}</div></section>
 }
 const propertyFields=Property(),usageFields=Usage(),action=Action();
 return <div className={'variant v'+variant}><div className="v-preview"><strong>Design previews</strong><div role="group" aria-label="Choose design">{options.map(o=><button key={o.id} aria-pressed={variant===o.id} onClick={()=>selectVariant(o.id)}><span>{o.id}.</span> {o.name}</button>)}</div><a href="./">Current site</a></div>
 <header className="v-header"><div className="v-header-inner"><a className="v-brand" href="./">PowerSlop<span>.</span></a><nav><a href={'?preview='+variant}>Compare</a><a href="?page=catalogue">Tariff data</a><a href={repo}>GitHub</a></nav></div></header>
 <main className="v-main">
 {variant==='1'&&<div className="v-utility"><h1>Compare electricity plans</h1><p className="v-intro">Find prices for your home using your electricity connection and usage.</p><form onSubmit={compare}><section><h2>Connection details</h2>{propertyFields}</section><section><h2>Electricity usage</h2>{usageFields}</section>{action}<p className="v-help">Regional and sampled-connection estimates, not address-qualified quotes.</p></form>{Results({})}<Coverage/></div>}
 {variant==='2'&&<><div className="v-page-title"><h1>Electricity comparison</h1><p>New Zealand · Auckland catalogue</p></div><div className="v-workbench"><form onSubmit={compare}><h2>Connection</h2>{propertyFields}<hr/><h2>Usage</h2>{usageFields}{action}<p className="v-help">Regional and sampled-connection estimates only.</p></form><div>{Results({always:true})}<Coverage/></div></div></>}
 {variant==='3'&&<div className="v-guide"><div className="v-guide-title"><h1>What could you pay for power?</h1><p>Compare annual costs against the public tariff data for your connection. No sign-up. Compare in your browser.</p></div><div className="v-guide-body"><form onSubmit={compare}><h2>Start with your address</h2>{propertyFields}<h2>Your annual electricity use</h2>{usageFields}{action}</form><aside><h2>Before you compare</h2><p>Check your last electricity bill for the ICP and annual consumption. Your network and user category affect which plans apply.</p><p>We show estimates only where rates are comparable. A missing price is not a zero price.</p><Coverage/></aside></div>{Results({})}</div>}
 {variant==='4'&&<div className="v-wizard"><h1>Compare power plans</h1><ol className="v-steps">{['Your property','Your usage','Comparison'].map((x,i)=><li key={x} aria-current={step===i+1?'step':undefined}><button disabled={i===1&&!network||i===2&&!result} onClick={()=>setStep(i+1)}>{i+1}. {x}</button></li>)}</ol>{step<3?<form onSubmit={step===1?e=>{e.preventDefault();if(network)setStep(2)}:compare}><h2>{step===1?'Where do you use electricity?':'How much electricity do you use?'}</h2>{step===1?propertyFields:usageFields}<div className="v-wizard-actions">{step===2&&<button className="v-btn secondary" type="button" onClick={()=>setStep(1)}>Back</button>}{step===1?<button className="v-btn main" disabled={!network}>Continue <Arrow/></button>:action}</div></form>:<>{Results({})}<button className="v-btn secondary" onClick={()=>setStep(2)}>Edit usage</button></>}<Coverage/></div>}
 {variant==='5'&&<div className="v-desk"><div className="v-desk-title"><h1>Compare electricity tariffs</h1><small>Catalogue: Auckland · checked {dateString(updated)}</small></div><form onSubmit={compare}><section><h2>Connection</h2>{propertyFields}</section><section><h2>Usage</h2>{usageFields}{action}</section></form>{Results({always:true,table:true})}<Coverage/></div>}
 {failed&&<div role="alert" className="v-empty">Could not load public tariff data. <button onClick={()=>setReload(n=>n+1)}>Retry</button></div>}
 </main><footer className="v-footer"><span>PowerSlop · Open-source electricity comparison</span><a href={repo+'/blob/main/LICENSE'}>MIT licence</a></footer></div>
}
