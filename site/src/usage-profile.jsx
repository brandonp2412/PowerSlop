import React from 'react';
import {parseUsageCSV} from './model.js';
export function UsageProfile({profile,setProfile,includeSampled,setIncludeSampled,onReset,network,setAnnual}){
 const [error,setError]=React.useState('');
 async function upload(e){
  setError('');const file=e.target.files?.[0];if(!file)return;
  try{if(file.size>4000000)throw Error('CSV must be smaller than 4 MB');const next=parseUsageCSV(await file.text());setProfile(next);setAnnual(String(next.kwh.toFixed(4)));onReset();}
  catch(e){setError(e.message);setProfile(null);onReset();}
 }
 return <div className="usage-profile"><label>Half-hour usage CSV (optional)</label><input type="file" accept=".csv,text/csv" aria-label="Upload half-hour usage CSV" onChange={upload}/><small>365 or 366 days, timestamp,kwh; ISO timestamps with a time zone. The file stays in this browser. Required for time-of-use estimates.</small>{profile&&<div><strong>{profile.readings.length.toLocaleString('en-NZ')} readings loaded</strong> <button type="button" onClick={()=>{setProfile(null);onReset()}}>Remove</button></div>}{error&&<p role="alert">{error}</p>}{network==='UNET'&&<label className="sample-opt"><input type="checkbox" checked={includeSampled} onChange={e=>{setIncludeSampled(e.target.checked);onReset()}}/> Include sampled North Shore prices (not confirmed for your address)</label>}</div>;
}
