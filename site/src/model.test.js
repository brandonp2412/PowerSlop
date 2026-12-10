import test from 'node:test';
import assert from 'node:assert/strict';
import {retailers,estimates,additionalExamples,comparisonRows,parseUsageCSV,sourceFreshness,parseRetailerImport,networkFromICP,addressSearch,matchICPs,registryQuery} from './model.js';
const data={registry:{traders:['A','B'],aliases:{}},manifest:[{id:'x',retailer:'A',scope:'regional-example'}],sources:[],emailRates:[],websiteRates:[{source_id:'x',plan:'Flat',unit:'day',component:'Daily charge',amount:2,gst:'exclusive'},{source_id:'x',plan:'Flat',unit:'kWh',component:'Anytime usage',amount:.2,gst:'exclusive',start:null}]};
test('GST and missing provider',()=>{const r=retailers(data);assert.equal(r[1].level,'missing');assert.ok(Math.abs(estimates(r,8000,'VECT')[0].annual-(2*365.25+.2*8000)*1.15)<.00001);assert.deepEqual(estimates(r,8000,'other'),[]);});
test('does not rank ambiguous tariffs',()=>{const r=retailers(data);r[0].web[0].gst='unknown';assert.equal(estimates(r,8000,'VECT').length,0)});

test('complete half-hour profile is local and rejects duplicate readings',()=>{
 const start=Date.UTC(2024,11,31,11);
 const csv='timestamp,kwh\n'+Array.from({length:17520},(_,i)=>new Date(start+i*1800000).toISOString()+',0.5').join('\n');
 const profile=parseUsageCSV(csv);
 assert.equal(profile.kwh,8760);assert.equal(profile.days,365);
 assert.throws(()=>parseUsageCSV(csv.replace('2024-12-31T11:30','2024-12-31T11:00')));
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

test('invalid consumption and non-finite prices never rank',()=>{
 const rs=retailers(structuredClone(data));
 for(const usage of [NaN,Infinity,-1,0,365001,'8000'])assert.deepEqual(estimates(rs,usage,'VECT'),[]);
 rs[0].web[1].amount=Infinity;assert.deepEqual(estimates(rs,8000,'VECT'),[]);
});
test('last valid rates are stale whenever the current source lacks verified components',()=>{
 const now=new Date('2026-12-04T00:00:00Z');
 for(const status of ['no-numeric-components','source-unavailable-or-changed','not-attempted'])
  assert.equal(sourceFreshness({last_verified:'2026-12-03',status},now).stale,true);
 assert.equal(sourceFreshness({last_verified:'2026-12-03',status:'verified-components'},now).stale,false);
 assert.equal(sourceFreshness({last_verified:'2026-12-05',status:'verified-components'},now).stale,true);
});
test('monthly rates must be complete, unique and have no unmodeled charges',()=>{
 const common={source_id:'snapshot-powershop',plan:'standard power rates',gst:'inclusive'};
 const rows=[{...common,component:'Daily charge',unit:'day',amount:2},...Array.from({length:12},(_,i)=>({...common,component:'Anytime month '+String(i+1).padStart(2,'0'),unit:'kWh',amount:.2}))];
 const rs=[{name:'Powershop',sources:[{id:'snapshot-powershop',scope:'regional-monthly-ratecard'}],web:rows}];
 const options={profile:{days:365,readings:[{month:1,kwh:1000}]}};
 assert.equal(estimates(rs,1000,'UNET','standard',options)[0].annual,930);
 rows.push({...common,component:'Meter rental',unit:'day',amount:1});
 assert.equal(estimates(rs,1000,'UNET','standard',options).length,0);
 rows.pop();rows.push(rows[1]);
 assert.equal(estimates(rs,1000,'UNET','standard',options).length,0);
});

test('monthly ratecard alternative meter columns are not additive charges',()=>{
 const common={source_id:'snapshot-powershop',plan:'Standard User, Standard Power Rates',gst:'inclusive'};
 const rows=[{...common,component:'Daily charge',unit:'day',amount:2},...['Anytime','Peak','Off Peak'].flatMap((kind)=>Array.from({length:12},(_,i)=>({...common,component:kind+' month '+String(i+1).padStart(2,'0'),unit:'kWh',amount:kind==='Anytime'?.3:.1})))];
 const rs=[{name:'Powershop',sources:[{id:'snapshot-powershop',scope:'regional-monthly-ratecard'}],web:rows}];
 const opts={profile:{days:365,readings:[{month:1,kwh:1000}]}};
 assert.equal(estimates(rs,1000,'UNET','standard',opts)[0].annual,1030);
 rows[1].unit='day';
 assert.equal(estimates(rs,1000,'UNET','standard',opts).length,0);
});

test('fresh evidence beats retained duplicates and stale examples sort last',()=>{
 const fresh=new Date().toLocaleDateString('en-CA',{timeZone:'Pacific/Auckland'});
 const make=(name,id,status,amount)=>({name,sources:[{id,scope:'regional-example',last_verified:fresh,status}],web:[{source_id:id,plan:'Flat',component:'Daily charge',unit:'day',amount:1,gst:'inclusive'},{source_id:id,plan:'Flat',component:'Anytime usage',unit:'kWh',amount,gst:'inclusive'}]});
 const a=make('A','snapshot-fresh','verified-components',.3);
 const duplicate=make('A','old','source-unavailable-or-changed',.01);
 a.sources.push(...duplicate.sources);a.web.push(...duplicate.web);
 const rows=estimates([a,make('B','retained','source-unavailable-or-changed',.01)],1000,'VECT');
 assert.deepEqual(rows.map(x=>x.sourceId),['snapshot-fresh','retained']);
 assert.equal(sourceFreshness({last_verified:'2026-02-30',status:'verified-components'}).stale,true);
});

test('published monthly ratecards are regional evidence, not comparison-site evidence',()=>{
 const d=structuredClone(data);
 d.manifest[0].scope='regional-monthly-ratecard';
 assert.equal(retailers(d)[0].level,'regional');
});

test('retailer import uses complete observed days and never extrapolates missing days',()=>{
 const start=Date.parse('2026-11-01T00:00:00+13:00');
 const readings=Array.from({length:96},(_,i)=>({timestamp:new Date(start+i*1800000).toISOString(),kwh:0.5}));
 readings.splice(51,1);
 const next=parseRetailerImport({version:1,retailer:'Powershop',icp:'0000000000XX001',network:'UNET',readings});
 assert.equal(next.profile.days,1);assert.equal(next.profile.kwh,24);assert.equal(next.profile.discarded,47);assert.equal(next.profile.completeYear,false);
 const flat={name:'A',sources:[{id:'x',scope:'regional-example'}],web:[{source_id:'x',plan:'Flat',unit:'day',component:'Daily charge',amount:2,gst:'exclusive'},{source_id:'x',plan:'Flat',unit:'kWh',component:'Anytime usage',amount:.2,gst:'exclusive'}]};
 assert.ok(Math.abs(estimates([flat],24,'VECT','standard',{profile:next.profile})[0].annual-(2+24*.2)*1.15)<1e-8);
 assert.throws(()=>parseRetailerImport({version:1,retailer:'Powershop',icp:'invalid',network:'UNET',readings}));
});
test('DST spring forward day has 46 actual intervals',()=>{
 const start=Date.parse('2026-09-27T00:00:00+12:00');
 const rows=Array.from({length:46},(_,i)=>new Date(start+i*1800000).toISOString()+',1');
 const profile=parseUsageCSV('timestamp,kwh\n'+rows.join('\n'));
 assert.equal(profile.days,1);assert.equal(profile.kwh,46);
});

test('different network samples stay outside the comparison and preserve explicit assumptions',()=>{
 const common={source_id:'snapshot-mercury',plan:'Flat Rates — Standard User',gst:'inclusive'};
 const rs=[{name:'Mercury',sources:[{id:'snapshot-mercury',scope:'sampled-connection-rate'}],web:[{...common,component:'Daily charge',unit:'day',amount:2},{...common,component:'Anytime usage',unit:'kWh',amount:.2}]}];
 assert.equal(estimates(rs,11332.20,'VECT').length,0);
 const examples=additionalExamples(rs,11332.20,'VECT','standard');
 assert.equal(examples.length,1);assert.equal(examples[0].exampleNetwork,'UNET');
 assert.ok(Math.abs(examples[0].annual-(365.25*2+11332.20*.2))<1e-8);
});

test('single comparison table includes every provider exactly once, sorted by cost',()=>{
 const rs=['A','B','C','D'].map(name=>({name}));
 const rows=[{name:'A',annual:2000,asOf:'2026-12-04'},{name:'A',annual:3000}];
 const examples=[{name:'A',annual:1000},{name:'B',annual:1000,maximum:2000,asOf:'2026-12-03'},{name:'C',annual:800}];
 const result=comparisonRows(rs,{rows,examples});
 assert.deepEqual(result.map(x=>x.name),['C','B','A','D']);
 assert.deepEqual(result.map(x=>x.estimate?.cost),[800,1500,2000,undefined]);
 assert.equal(result[1].estimate.asOf,'2026-12-03');
});

test('an ICP selects its Vector network and nothing else',()=>{
 assert.equal(networkFromICP('0000000000LC001'),'VECT');
 assert.equal(networkFromICP(' 0000000000un0Af '),'UNET');
 for(const icp of ['0000000000WE001','0000000000LC00','LC','',null])assert.equal(networkFromICP(icp),'');
});
test('addresses use the Electricity Authority unit form',()=>{
 const f=(a,b,c='')=>({streetNumber:a,streetName:b,suburbOrTown:c});
 assert.deepEqual(addressSearch('3/41 Example Road'),f('41-3','Example Road'));
 assert.deepEqual(addressSearch(' 3 / 41a Example Road, Sampleville, Auckland 1010'),f('41A-3','Example Road','Sampleville'));
 assert.deepEqual(addressSearch('Unit 3, 41 Example Road'),f('41-3','Example Road'));
 assert.deepEqual(addressSearch('Flat 3B 41 Example Road, Auckland'),f('41-3B','Example Road','Auckland'));
 assert.deepEqual(addressSearch('10 Example Street, Auckland'),f('10','Example Street','Auckland'));
 for(const a of ['Example Road','','41',null])assert.equal(addressSearch(a),null);
});
test('registry matches keep the typed number, unit and street',()=>{
 const rec=(icp,unit,num,road,suburb,town='AUCKLAND',region='Auckland')=>({ICPIdentifier:icp,ICPStatus:2,Address:{PhysicalAddressUnit:unit,PhysicalAddressNumber:num,PhysicalAddressStreet:road,PhysicalAddressSuburb:suburb,PhysicalAddressTown:town,PhysicalAddressRegion:region}});
 const records=[rec('A','', '414','EXAMPLE ROAD','FARAWAY EAST','FARAWAY','Nelson & Bays'),rec('B','','41','EXAMPLE ROAD','OTHERTON'),rec('C','','41 A','EXAMPLE ROAD','SAMPLEVILLE'),rec('D','3','41','EXAMPLE ROAD','SAMPLEVILLE'),rec('E','','41','EXAMPLE RIDGE','FARAWAY EAST','FARAWAY','Nelson & Bays')];
 const icps=a=>matchICPs(a,records).map(m=>m.icp);
 assert.equal(icps('3/41 Example Road')[0],'D');
 assert.equal(matchICPs('3/41 Example Rd',records)[0].address,'3/41 Example Road, Sampleville, Auckland');
 assert.deepEqual(icps('41 Example Road').slice(0,1),['B']);
 assert.ok(!icps('41 Example Road').includes('A'));
 assert.ok(!icps('41 Example Road').includes('E'));
 assert.equal(icps('41A Example Road')[0],'C');
 assert.deepEqual(icps('nowhere'),[]);
 assert.deepEqual(icps('9/41 Example Road'),[]);
 assert.equal(matchICPs('10/150 Example Road',[rec('F','','150-10','EXAMPLE ROAD','SAMPLEVILLE')])[0].icp,'F');
});
test('registry query spells out the street and stays in Auckland',()=>{
 assert.deepEqual(registryQuery('3/41A Example Rd, Sampleville'),{streetNumber:'41',streetName:'example road',region:'Auckland',suburbOrTown:'Sampleville'});
 assert.deepEqual(registryQuery('41 Example St, Auckland'),{streetNumber:'41',streetName:'example street',region:'Auckland'});
 assert.equal(registryQuery('Example Road'),null);
});
