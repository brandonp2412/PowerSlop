import test from 'node:test';
import assert from 'node:assert/strict';
import {marketView,perch,ticks,ordinal,planText,brand,brandSearch} from './market.js';
const row=(name,cost,extra={})=>({name,estimate:{cost,annual:cost,plan:'Plan',asOf:'2026-12-01',sourceId:'email',...extra}});
const homes={Mercury:[200000,5],'Contact Energy':[100000,1],'Genesis Energy':[90000,1],Switch:[20000,500],Tiny:[30,0],'Glo-Bug':[8000,-1],Vague:[50,0]};
const rows=[row('Glo-Bug',900),row('Tiny',1000),row('Mercury',1200),row('Genesis Energy',1250),row('Contact Energy',1400),row('Switch',1700),row('Vague',2000,{annual:1000,maximum:3000}),row('Spot',500,{sourceId:'wholesale'}),{name:'None',estimate:null}];
test('cheapest can be joined, and excludes market prices and wide ranges',()=>{
 const m=marketView(rows,homes);
 assert.equal(m.cheapest.name,'Tiny');
 assert.deepEqual(m.floating.map(x=>x.name),['Spot']);
 assert.deepEqual(m.unpriced,['None']);
 assert.equal(m.fixed.find(x=>x.name==='Glo-Bug').extra,0);
});
test('only firm prices are roasted, dearest first, with whole pies',()=>{
 const m=marketView(rows,homes);
 assert.deepEqual(m.roast.map(x=>[x.name,x.pies]),[['Switch',100],['Contact Energy',57],['Genesis Energy',35]]);
 assert.equal(m.dearest.name,'Switch');
});
test('popularity callouts follow the data',()=>{
 const m=marketView(rows,homes);
 assert.equal(m.biggest.name,'Mercury');
 assert.equal(m.bigThreeDearest.name,'Contact Energy');
 assert.deepEqual(m.bigThree.map(x=>x.name),['Mercury','Contact Energy','Genesis Energy']);
 assert.equal(m.bigThreeShare,390000/418080);
 assert.equal(m.gainer.name,'Switch');assert.equal(m.loser.name,'Glo-Bug');
 assert.equal(Math.round(m.averageExtra),Math.round((200000*200+100000*400+90000*250+20000*700+50*1000)/418080));
 const contact=m.popular.find(x=>x.name==='Contact Energy');
 assert.deepEqual([contact.from,contact.to],[1,4]);
});
test('no firm price means no view',()=>assert.equal(marketView([{name:'None',estimate:null}],homes),null));
test('birds sharing a wire never overlap',()=>{
 const items=[{x:50,width:40},{x:60,width:40},{x:120,width:40},{x:125,width:10}];
 assert.deepEqual(perch(items),[0,1,0,1]);
});
test('a price that needs a battery first says so',()=>{
 const m=marketView([...rows,row('Aotea Energy',400,{sourceId:'wholesale',plan:'Price not fixed; estimate, plus a battery from $12,500 first'})],homes);
 assert.equal(m.floating[0].note,'Plus a battery from $12,500');
 assert.equal(m.fixed[0].note,'Existing customers only');
});
test('labels',()=>{
 assert.deepEqual([1,2,3,4,11,12,13,21,22].map(ordinal),['1st','2nd','3rd','4th','11th','12th','13th','21st','22nd']);
 assert.equal(planText('Good Weekends_EB94E6F34F3D079C_S'),'Good Weekends');
 assert.equal(brand('Switch'),'2degrees');assert.ok(brandSearch('Switch').includes('slingshot'));
 assert.deepEqual(ticks(2800,4200),[3000,3500,4000]);
});
