import React from 'react';
import {parseUsageCSV} from './model.js';
export function UsageProfile({profile,setProfile,includeSampled,setIncludeSampled,onReset,network,setAnnual}){
 const [error,setError]=React.useState('');
 const uploadVersion=React.useRef(0),fileInput=React.useRef(null);
 const [loading,setLoading]=React.useState(false);
 async function upload(e){
  setError('');const file=e.target.files?.[0];if(!file)return;
  const version=++uploadVersion.current;setLoading(true);
  try{if(file.size>4000000)throw Error('CSV must be smaller than 4 MB');const contents=await file.text();if(version!==uploadVersion.current)return;const next=parseUsageCSV(contents);setProfile(next);setAnnual(String(next.kwh.toFixed(4)));onReset();}
  catch(e){if(version===uploadVersion.current){setError(e.message);setProfile(null);setAnnual('');onReset();}}
  finally{if(version===uploadVersion.current){setLoading(false);if(fileInput.current)fileInput.current.value='';}}
 }
 return <div className="usage-profile"><label htmlFor="usage-csv">Half-hour usage CSV (optional)</label><input ref={fileInput} id="usage-csv" type="file" accept=".csv,text/csv" aria-label="Upload half-hour usage CSV" onChange={upload}/><small>Up to one year, timestamp,kwh; incomplete local days are excluded; ISO timestamps with a time zone. The file stays in this browser. Required for time-of-use estimates.</small>{loading&&<p role="status">Reading usage file…</p>}{profile&&<div><strong>{profile.readings.length.toLocaleString('en-NZ')} readings loaded · {profile.days} complete {profile.days===1?"day":"days"}</strong>{profile.discarded>0&&<small> · {profile.discarded} readings from incomplete days excluded</small>} <button type="button" onClick={()=>{++uploadVersion.current;setLoading(false);setProfile(null);setAnnual('');onReset()}}>Remove</button></div>}{error&&<p role="alert">{error}</p>}{network==='UNET'&&<label className="sample-opt"><input type="checkbox" checked={includeSampled} onChange={e=>{setIncludeSampled(e.target.checked);onReset()}}/> Include sampled North Shore prices (not confirmed for your address)</label>}</div>;
}
