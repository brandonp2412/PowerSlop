import test from 'node:test';
import assert from 'node:assert/strict';
import {estimates,additionalExamples} from './model.js';

const now=new Date('2026-12-08T00:00:00Z');
const base={network:'VECT',flow:'X',low_fixed_charge:'N',plan_key:'p0-0',nsp:'',price_category:'ARHSU',loss_category:'',valid_from:'2026-01-01',valid_until:'',close_date:'',source_date:'2026-12-06',register:'',schedule_key:''};
const day={...base,kind:'F',unit:'Day',rate:2};
const use=(rate,extra={})=>({...base,kind:'V',unit:'kWh',rate,...extra});
const run=(email,options={},userClass='standard')=>estimates([{name:'A',sources:[],web:[],email}],1000,'VECT',userClass,{now,...options});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' != '+b);

test('emailed flat tariff adds GST and any levy',()=>{
 near(run([day,use(.2)])[0].annual,(2*365.25+200)*1.15);
 near(run([day,use(.2,{register:'UN-24'}),use(.1,{register:'CN-8'}),use(.002)])[0].annual,(2*365.25+202)*1.15);
});
test('ambiguous, closed, controlled, business and other-category tariffs are skipped',()=>{
 assert.equal(run([day,use(.2),use(.3)]).length,0);
 assert.equal(run([day,{...day,rate:3},use(.2)]).length,0);
 for(const change of [{close_date:'2026-11-10'},{valid_from:'2027-01-01'},{valid_until:'2026-12-01'},{price_category:'ARHSC'},{price_category:'ABSH ABSN'},{network:'UNET'},{low_fixed_charge:'Y'}])
  assert.equal(run([day,use(.2)].map(x=>({...x,...change}))).length,0,JSON.stringify(change));
 assert.equal(run([day,use(.2,{flow:'I'})]).length,0);
});
test('time-of-use tariffs need every half hour priced',()=>{
 const schedules=[{schedule_key:'night',days:'ANY',months:'',start_minute:0,end_minute:720},{schedule_key:'wd',days:'MON TUE WED THU FRI',months:'',start_minute:720,end_minute:1440},{schedule_key:'we',days:'SAT SUN',months:'',start_minute:720,end_minute:1440}];
 const rows=[day,use(.1,{schedule_key:'night'}),use(.3,{schedule_key:'wd'}),use(.2,{schedule_key:'we'})];
 const profile={days:1,readings:[{month:1,day:1,minute:720,kwh:10}]};
 near(run(rows,{schedules,profile})[0].annual,(2+3)*1.15);
 assert.equal(run(rows,{schedules})[0].method,'Uniform half-hour consumption assumption');
 assert.equal(run(rows.slice(0,3),{schedules}).length,0);
});
test('emailed rates replace website samples for the same retailer',()=>{
 const common={source_id:'x',plan:'Flat',gst:'inclusive'};
 const rs=[{name:'A',sources:[{id:'x',scope:'regional-example'}],web:[{...common,component:'Daily charge',unit:'day',amount:1},{...common,component:'Anytime usage',unit:'kWh',amount:.1}],email:[day,use(.2)]}];
 const rows=estimates(rs,1000,'VECT','standard',{now});
 assert.deepEqual(rows.map(x=>x.sourceId),['email']);
 assert.equal(additionalExamples(rs,1000,'VECT','standard').filter(x=>x.name==='A').length,0);
});

test('each month is priced with the rates in force then',()=>{
 const rows=[day,use(.2,{valid_until:'2027-05-31'}),use(.4,{valid_from:'2027-06-01',valid_until:'2027-08-31'}),use(.2,{valid_from:'2027-09-01'})];
 const winter=(30+31+31)/365.25;
 near(run(rows)[0].annual,(2*365.25+1000*(.2+.2*winter))*1.15);
 assert.equal(run(rows)[0].method,'Flat usage');
 assert.match(run([day,use(.2,{valid_until:'2027-01-31'})])[0].method,/carried forward/);
 assert.equal(run([day,use(.2),use(.3,{valid_from:'2027-02-01'})]).length,0);
});
