import test from 'node:test';
import assert from 'node:assert/strict';
import {retailers,estimates} from './model.js';
const data={registry:{traders:['A','B'],aliases:{}},manifest:[{id:'x',retailer:'A',scope:'regional-example'}],sources:[],emailRates:[],websiteRates:[{source_id:'x',plan:'Flat',unit:'day',component:'Daily charge',amount:2,gst:'exclusive'},{source_id:'x',plan:'Flat',unit:'kWh',component:'Anytime usage',amount:.2,gst:'exclusive',start:null}]};
test('GST and missing provider',()=>{const r=retailers(data);assert.equal(r[1].level,'missing');assert.ok(Math.abs(estimates(r,8000,'VECT')[0].annual-(2*365.25+.2*8000)*1.15)<.00001);assert.deepEqual(estimates(r,8000,'other'),[]);});
test('does not rank ambiguous tariffs',()=>{const r=retailers(data);r[0].web[0].gst='unknown';assert.equal(estimates(r,8000,'VECT').length,0)});
