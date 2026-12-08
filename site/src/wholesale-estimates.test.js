import test from 'node:test';
import assert from 'node:assert/strict';
import {wholesaleEstimates} from './wholesale-estimates.js';
import {comparisonRows} from './model.js';

const reference={checked:'2026-12-09',validUntil:'2027-04-01',energy:{from:'a',to:'b',peak:0.1,offPeak:0.1},lossFactor:{VECT:1},network:{standard:{daily:1,peak:0,offPeak:0}},transmission:0,meterDaily:0};
const fee=(component,unit,amount,gst='inclusive')=>({source_id:'s',plan:'standard',component,unit,amount,gst});
const paua={name:'Paua to the People',sources:[{id:'s',url:'u'}],web:[fee('Metering and administration daily','day',1,'unknown'),fee('Retailer components including levy','kWh',0.01)]};
const now=new Date('2026-12-09T00:00:00Z');

test('replays wholesale, lines and fees, adding GST where it is unstated',()=>{
 const [x]=wholesaleEstimates([paua],1000,'VECT','standard',{now,reference});
 assert.ok(Math.abs(x.annual-(1000*0.115+1.15*365.25+1.15*365.25+10))<1e-6);
 assert.equal(wholesaleEstimates([{...paua,web:paua.web.slice(1)}],1000,'VECT','standard',{now,reference}).length,0);
 assert.equal(wholesaleEstimates([paua],1000,'VECT','standard',{now:new Date('2027-04-02'),reference}).length,0);
});

test('lists wholesale estimates after the rest and drops a caveat once a file works',()=>{
 const rows=comparisonRows([{name:'A',caveat:'c'},{name:'B'},{name:'C',caveat:'c'}],{examples:[],rows:[{name:'A',annual:1,sourceId:'wholesale'},{name:'B',annual:2},{name:'C',annual:3,sourceId:'email'}]});
 assert.deepEqual(rows.map(x=>[x.name,x.caveat]),[['B',undefined],['C',undefined],['A','c']]);
});
