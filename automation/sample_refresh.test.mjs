import test from "node:test";
import assert from "node:assert/strict";
import { projectSample } from "./sample_refresh.mjs";

const fact=(component,unit,amount)=>({plan:"Standard User",component,unit,amount,gst:"inclusive",start:null,end:null,days:""});
const baseline=[{id:"snapshot-nova",facts:[fact("Daily charge","day",2),fact("Anytime usage","kWh",.2)]}];
const rate={Name:"Standard User",Daily:3,Peak:.3,OffPeak:.3,ExactICP:true,PublishedComplete:true,Note:"Private note should not be copied"};
test("projection publishes reviewed numeric facts only",()=>{
 const r=projectSample("snapshot-nova",[rate],baseline);
 assert.deepEqual(r.facts,[fact("Daily charge","day",3),fact("Anytime usage","kWh",.3)]);
 assert.ok(!JSON.stringify(r).includes("Private"));
});
test("unqualified rates, unexpected labels, charges and missing rows are rejected",()=>{
 for(const r of [{...rate,ExactICP:false},{...rate,PublishedComplete:false},{...rate,Name:"Unknown"},{...rate,WeeklyInvoiceFee:1},{...rate,OffPeak:.4},{...rate,Daily:NaN}])assert.throws(()=>projectSample("snapshot-nova",[r],baseline));
 assert.throws(()=>projectSample("snapshot-nova",[],baseline));
});
