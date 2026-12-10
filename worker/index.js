// Looks up ICPs by street address through the Electricity Authority's ICP
// connection data API, so the site never holds the subscription key.
import {registryQuery,matchICPs} from '../site/src/address.js';

const origins=new Set(['https://brandonp2412.github.io','http://localhost:5173','http://localhost:4173']);
const api='https://emi.azure-api.net/ICPConnectionData/v2/search/';

export default {
 async fetch(request,env,ctx){
  const origin=request.headers.get('Origin')??'';
  const cors={'Access-Control-Allow-Origin':origins.has(origin)?origin:'https://brandonp2412.github.io','Vary':'Origin'};
  const reply=(status,body,extra={})=>Response.json(body,{status,headers:{...cors,...extra}});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...cors,'Access-Control-Allow-Methods':'GET','Access-Control-Max-Age':'86400'}});
  const url=new URL(request.url);
  if(request.method!=='GET'||url.pathname!=='/search')return reply(404,{error:'Not found'});
  if(!origins.has(origin))return reply(403,{error:'Lookups are only served to the WattSnipe site'});
  const address=(url.searchParams.get('address')??'').trim().slice(0,180);
  const query=registryQuery(address);
  if(!query)return reply(400,{error:'Enter a street number and street name'});
  const {success}=await env.LOOKUPS.limit({key:request.headers.get('CF-Connecting-IP')??'unknown'});
  if(!success)return reply(429,{error:'Too many lookups. Try again in a minute.'});

  const params=new URLSearchParams(query);
  const cacheKey=new Request('https://icp-cache.invalid/?'+params);
  let records=await caches.default.match(cacheKey).then(r=>r?.json());
  if(!records){
   const res=await fetch(api+'?'+params,{headers:{'Ocp-Apim-Subscription-Key':env.EMI_KEY}});
   if(res.status===404)records=[];
   else if(!res.ok)return reply(502,{error:'The ICP registry did not answer. Try the Electricity Authority link instead.'});
   else records=await res.json();
   ctx.waitUntil(caches.default.put(cacheKey,Response.json(records,{headers:{'Cache-Control':'max-age=86400'}})));
  }
  const matches=matchICPs(address,Array.isArray(records)?records:[]).slice(0,8).map(({icp,address,status})=>({icp,address,status}));
  return reply(200,{matches},{'Cache-Control':'no-store'});
 },
};
