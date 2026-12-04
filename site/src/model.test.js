import test from 'node:test';
import assert from 'node:assert/strict';
import {retailers,estimates,parseUsageCSV} from './model.js';
const data={registry:{traders:['A','B'],aliases:{}},manifest:[{id:'x',retailer:'A',scope:'regional-example'}],sources:[],emailRates:[],websiteRates:[{source_id:'x',plan:'Flat',unit:'day',component:'Daily charge',amount:2,gst:'exclusive'},{source_id:'x',plan:'Flat',unit:'kWh',component:'Anytime usage',amount:.2,gst:'exclusive',start:null}]};
test('GST and missing provider',()=>{const r=retailers(data);assert.equal(r[1].level,'missing');assert.ok(Math.abs(estimates(r,8000,'VECT')[0].annual-(2*365.25+.2*8000)*1.15)<.00001);assert.deepEqual(estimates(r,8000,'other'),[]);});
test('does not rank ambiguous tariffs',()=>{const r=retailers(data);r[0].web[0].gst='unknown';assert.equal(estimates(r,8000,'VECT').length,0)});

test('complete half-hour profile is local and rejects duplicate readings',()=>{
 const start=Date.UTC(2025,0,1);
 const csv='timestamp,kwh\n'+Array.from({length:17520},(_,i)=>new Date(start+i*1800000).toISOString()+',0.5').join('\n');
 const profile=parseUsageCSV(csv);
 assert.equal(profile.kwh,8760);assert.equal(profile.days,365);
 assert.throws(()=>parseUsageCSV(csv.replace('2025-01-01T00:30','2025-01-01T00:00')));
});
test('sampled prices only on matching network and explicit opt-in; TOU needs complete usage',()=>{
 const common={source_id:'snapshot-mercury',plan:'Flex Rates — Standard User',gst:'inclusive'};
 const rows=[{...common,component:'Daily charge',unit:'day',amount:2,start:null,end:null,days:''},{...common,component:'Scheduled usage',unit:'kWh',amount:.2,start:0,end:720,days:'0123456'},{...common,component:'Scheduled usage',unit:'kWh',amount:.4,start:720,end:1440,days:'0123456'}];
 const rs=[{name:'Mercury',sources:[{id:'snapshot-mercury',scope:'sampled-connection-rate'}],web:rows}];
 const profile={days:365,readings:[{day:1,minute:0,kwh:1000},{day:2,minute:720,kwh:2000}]};
 assert.equal(estimates(rs,3000,'UNET','standard',{profile}).length,0);
 assert.equal(estimates(rs,3000,'VECT','standard',{profile,includeSampled:true}).length,0);
 assert.equal(estimates(rs,3000,'UNET','standard',{includeSampled:true}).length,0);
 assert.equal(estimates(rs,3000,'UNET','standard',{profile,includeSampled:true})[0].annual,1730);
 rows.pop();assert.equal(estimates(rs,3000,'UNET','standard',{profile,includeSampled:true}).length,0);
});
