import React from 'react';
import {money} from './model.js';
import {perch,ticks,shortBrand,ordinal,quip,piePrice} from './market.js';
import {connectionsPeriod,connectionsSource} from './connections.js';

const count=n=>n.toLocaleString('en-NZ');
const homesText=n=>count(n)+(n===1?' home':' homes');
const periodText=options=>new Intl.DateTimeFormat('en-NZ',{timeZone:'UTC',...options}).format(new Date(connectionsPeriod));
const month=periodText({month:'long'}),monthText=periodText({month:'long',year:'numeric'});

function useWidth(){
 const ref=React.useRef(null),[width,setWidth]=React.useState(0);
 React.useLayoutEffect(()=>{
  const measure=()=>setWidth(ref.current?.clientWidth??0);
  measure();
  const observer=new ResizeObserver(measure);observer.observe(ref.current);
  return()=>observer.disconnect();
 },[]);
 return [ref,width];
}

// A snipe, facing the cheap end. Its feet are at the bottom of the box.
function Snipe(){
 return <svg viewBox="0 0 64 48" aria-hidden="true"><path className="leg" d="M35 35v12M41 35v12"/><path className="body" d="M1 19.2 18 14c1.5-5 5.5-8 10.5-8 5.5 0 9 3.5 10 8 7 1 13 5 17 11l8 8-13-1c-4 4-9 6-14.5 6C26 38 20 32 20 24.500c0-1.8.2-3.5.6-5L1 20.500Z"/><path className="wing" d="M33 21c8-1 15 3 20 9-8 2-17 0-20-9Z"/><circle className="eye" cx="25.5" cy="13" r="1.9"/></svg>;
}

function Tip({x,per,className=''}){
 return <span className={'tip '+className} aria-hidden="true"><strong>{money(x.cost)} {per}</strong><span>{x.label}{x.homes>0&&' · '+homesText(x.homes)}</span><span>{x.plan}</span>{x.ranged&&<span>Middle of {money(x.low)} to {money(x.high)}</span>}</span>;
}

const labelRoom=document.createElement('canvas').getContext('2d');
function textWidth(text){labelRoom.font='600 13px system-ui, sans-serif';return labelRoom.measureText(text).width}

export function BirdWire({view,spot,setSpot,per}){
 const [ref,width]=useWidth();
 const small=width<700;
 const well=new Set(view?[view.cheapest.name,view.dearest.name,spot,...view.popular.slice(0,small?5:9).map(x=>x.name)]:[]);
 const birds=view?view.fixed.filter(x=>!small||well.has(x.name)):[];
 const pad=small?42:74,costs=birds.map(x=>x.cost);
 const min=Math.min(...costs),max=Math.max(...costs),span=max-min||1;
 const at=v=>pad+(v-min)/span*(width-pad*2);
 const most=view?.biggest?.homes||1;
 // Area follows homes, with a floor so that a retailer with 30 is still a bird.
 const placed=birds.map(x=>{
  const size=Math.max(small?20:24,(small?56:84)*Math.sqrt(x.homes/most)),labelled=well.has(x.name);
  const tag=small?shortBrand(x.name):x.label;
  return {...x,size,labelled,tag,x:at(x.cost),width:Math.max(size,labelled?textWidth(tag)+6:0)};
 });
 // Big birds choose first, so they get the top wire and headroom.
 const order=[...placed].sort((a,b)=>b.size-a.size),lanes=perch(order);
 order.forEach((x,i)=>{x.lane=lanes[i]});
 const wires=Math.max(4,...lanes.map(x=>x+1));
 const tops=[];let y=10;
 for(let i=0;i<wires;i++){
  const tallest=Math.max(24,...order.filter(x=>x.lane===i).map(x=>x.size*.75));
  y+=tallest;tops.push(y);y+=26;
 }
 const sag=small?6:12,height=y+sag+34;
 const drop=px=>{const t=px/(width||1);return sag*4*t*(1-t)};
 return <div className="wire" ref={ref} style={view?{height,minHeight:0}:undefined}>
  {view&&width>0&&<><svg className="wire-art" width={width} height={height} aria-hidden="true">
   {[7,width-7].map(px=><g key={px} className="pole"><path d={`M${px} 0V${height-28}`}/>{tops.map(t=><path key={t} d={`M${px-7} ${t}h14`}/>)}</g>)}
   {tops.map(t=><path key={t} className="line" d={`M7 ${t}Q${width/2} ${t+sag*2} ${width-7} ${t}`}/>)}
   <path className="axis" d={`M0 ${height-28}H${width}`}/>
   {ticks(min,max,small?3:6).filter(v=>at(v)>24&&at(v)<width-24).map(v=><g key={v}><path className="axis" d={`M${at(v)} ${height-28}v5`}/><text x={at(v)} y={height-7} textAnchor="middle">{money(v)}</text></g>)}
  </svg>
  <ul>{placed.map(x=><li key={x.name} className={'bird'+(x.name===spot?' spot':x.name===view.dearest.name?' hot':'')} style={{transform:`translate(${x.x}px,${tops[x.lane]+drop(x.x)}px)`}}>
   <button type="button" aria-pressed={x.name===spot} aria-label={`${x.label}: ${money(x.cost)} ${per}, ${homesText(x.homes)}. Highlight`} onClick={()=>setSpot(x.name)} style={{width:Math.max(24,x.size),height:Math.max(24,x.size*.75)}}><span style={{width:x.size}}><Snipe/></span></button>
   {x.labelled&&<span className="bird-name" aria-hidden="true">{x.tag}</span>}
   <Tip x={x} per={per} className={x.x<150?'from-left':x.x>width-150?'from-right':''}/>
  </li>)}</ul></>}
 </div>;
}

export function Spotlight({view,spot,per}){
 const x=view.fixed.find(x=>x.name===spot)??view.floating.find(x=>x.name===spot);
 if(!x)return <p className="spotlight">No price for this one yet.</p>;
 const size=x.homes>0?homesText(x.homes)+' in Auckland':'';
 if(x.floating)return <p className="spotlight"><strong>{x.label}</strong> follows the wholesale market. Last year’s prices would have cost {money(x.cost)} {per}. {size&&size+'.'}</p>;
 return <p className="spotlight"><strong>{x.label}</strong> costs {money(x.cost)} {per}, {x.rank===1?'the cheapest':ordinal(x.rank)+' cheapest'} of {view.fixed.length}{x.extra>0&&<> and <b>{money(x.extra)} more</b> than {view.cheapest.label}</>}. {x.homesRank&&<>It’s {x.homesRank===1?'the biggest':ordinal(x.homesRank)+' biggest'} here with {homesText(x.homes)}{x.change!==0&&<>, {x.change>0?'up':'down'} {count(Math.abs(x.change))} in {month}</>}. </>}{x.rank>view.fixed.length/2&&!x.ranged&&<em>{quip(x.name)}</em>}</p>;
}

export function PriceBars({view,spot,per,href}){
 const top=Math.max(...view.fixed.map(x=>x.cost),...view.floating.map(x=>x.cost));
 const row=x=>{
  const base=Math.min(x.cost,view.cheapest.cost);
  return <li key={x.name} className={x.name===spot?'spot':''}><a href={href(x.name)} aria-label={`${x.label}: ${money(x.cost)} ${per}. ${x.note?x.note+'. ':''}View pricing evidence`}>
   <span className="bar-name">{x.label}{x.note&&<small>{x.note}</small>}</span>
   <span className="bar-track"><i className="base" style={{width:base/top*100+'%'}}/>{!x.floating&&x.extra>=1&&<i className="extra" style={{width:x.extra/top*100+'%'}}/>}</span>
   <span className="bar-cost">{money(x.cost)}</span><Tip x={x} per={per}/>
  </a></li>;
 };
 return <div className="bars">
  <div className="key"><span><i className="base"/>What {view.cheapest.label} charges</span><span><i className="extra"/>Extra on top</span></div>
  <ol>{view.fixed.map(row)}</ol>
  {view.floating.length>0&&<><h3>Prices that move with the market</h3><p>Estimated from last year’s wholesale prices. A dry winter could cost you more.</p><ol>{view.floating.map(row)}</ol></>}
  {view.unpriced.length>0&&<p className="unpriced">No usable household price: {view.unpriced.join(', ')}.</p>}
 </div>;
}

export function PopularityChart({view,spot,setSpot,per}){
 const [ref,width]=useWidth();
 const small=width<520,gapY=small?38:40,head=34;
 const left=small?112:205,right=width-(small?112:190),y=i=>head+14+i*gapY;
 const hot=view.bigThreeDearest?.name;
 const tone=x=>x.name===spot?'spot':x.name===hot?'hot':'';
 const items=[...view.popular].sort((a,b)=>Number(!!tone(a))-Number(!!tone(b)));
 return <div className="slope" ref={ref}>{width>0&&<svg width={width} height={y(items.length-1)+24} role="group" aria-label="The ten biggest retailers by Auckland homes, joined to their place by price">
  <text className="slope-head" x={left-14} y="14" textAnchor="end">Most homes</text><text className="slope-head" x={right+14} y="14">Cheapest</text>
  {items.map(x=><g key={x.name} className={'slope-row '+tone(x)} role="button" tabIndex={0} aria-pressed={x.name===spot} aria-label={`${x.label}: ${ordinal(x.from+1)} by homes with ${count(x.homes)}, ${ordinal(x.to+1)} cheapest of ten at ${money(x.cost)} ${per}. Highlight`} onClick={()=>setSpot(x.name)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSpot(x.name)}}}>
   <path className="hit" d={`M${left} ${y(x.from)}L${right} ${y(x.to)}`}/><path className="link-line" d={`M${left} ${y(x.from)}L${right} ${y(x.to)}`}/>
   <circle cx={left} cy={y(x.from)} r="5"/><circle cx={right} cy={y(x.to)} r="5"/>
   <text x={left-14} y={y(x.from)+(small?-2:5)} textAnchor="end">{small?shortBrand(x.name):x.label}{!small&&<tspan className="dim" dx="7">{count(x.homes)}</tspan>}</text>{small&&<text className="dim" x={left-14} y={y(x.from)+13} textAnchor="end">{count(x.homes)}</text>}
   <text x={right+14} y={y(x.to)+(small?-2:5)}>{small?shortBrand(x.name):<><tspan className="dim">{money(x.cost)}</tspan><tspan dx="7">{x.label}</tspan></>}</text>{small&&<text className="dim" x={right+14} y={y(x.to)+13}>{money(x.cost)}</text>}
  </g>)}
 </svg>}</div>;
}

const percent=n=>Math.round(n*100)+'%';
const list=xs=>xs.length>1?xs.slice(0,-1).join(', ')+' or '+xs.at(-1):xs[0];
const place=x=>x.rank===1?'cheapest':ordinal(x.rank)+' cheapest';
export function Callouts({view}){
 const {bigThree,bigThreeShare,cheapest,cheapFive,cheapFiveShare,gainer,loser}=view;
 const extras=bigThree.map(x=>x.extra).sort((a,b)=>a-b);
 return <dl className="callouts">
  {bigThree.length===3&&<div className="lead"><dt>{percent(bigThreeShare)} of homes are with {list(bigThree.map(x=>x.label))}</dt><dd>They come {bigThree.map(x=>ordinal(x.rank)).join(', ').replace(/, (?=[^,]*$)/,' and ')} on price, at {extras[0]===extras[2]?money(extras[0]):money(extras[0])+' to '+money(extras[2])} more than {cheapest.label}.</dd></div>}
  <div><dt>The five cheapest have {percent(cheapFiveShare)} of homes</dt><dd>{cheapest.label} is the cheapest, with {homesText(cheapest.homes)}.{cheapFive.some(x=>x.homes>cheapest.homes*100)&&<> Most of the rest are with {[...cheapFive].sort((a,b)=>b.homes-a.homes)[0].label}.</>}</dd></div>
  {gainer&&loser&&<div><dt>Who moved in {month}</dt><dd>{gainer.label} ({place(gainer)}) gained the most, {count(gainer.change)} homes. {loser.label} ({place(loser)}) lost the most, {count(-loser.change)}.{gainer.rank>loser.rank&&' The dearer one is winning.'}</dd></div>}
 </dl>;
}

export function HomesNote(){return <p className="chart-note">Homes are <a href={connectionsSource}>Electricity Authority counts</a> for Auckland, {monthText}. Prices are each retailer’s cheapest plan we could price, so existing customers may pay something else, and the average assumes every home uses the same amount.</p>}

function Pies({n}){
 const id=React.useId(),per=10,rows=Math.ceil(n/per),w=24,h=19;
 return <svg className="pies" viewBox={`0 0 ${per*w} ${rows*h}`} role="img" aria-label={`${n} pies`}><defs><g id={id}><path className="pie-tin" d="M4 9.500h16l-2.2 6.500H6.200Z"/><path className="pie-lid" d="M2.5 9.500C3 5.5 7 3.5 12 3.500s9 2 9.5 6Z"/><path className="pie-cut" d="m9 6.5 1 1.500M12 6v2M15 6.5 14 8"/></g></defs>{Array.from({length:n},(_,i)=><use key={i} href={'#'+id} x={i%per*w} y={Math.floor(i/per)*h}/>)}</svg>;
}

export function Receipts({view,kwh}){
 return <div className="receipts">{view.roast.map(x=><article className="receipt" key={x.name}>
  <h3>{x.label}</h3><p>{Math.round(kwh).toLocaleString('en-NZ')} kWh, Auckland</p>
  <dl><div><dt>Power, at {view.cheapest.label}’s price</dt><dd>{money(x.cost-x.extra)}</dd></div><div><dt>The privilege of buying it from {x.label}</dt><dd>{money(x.extra)}</dd></div><div className="total"><dt>Total</dt><dd>{money(x.cost)}</dd></div></dl>
  <p className="pie-line">The privilege, in pies: {x.pies}</p><Pies n={Math.min(x.pies,400)}/>{x.pies>400&&<p>The till ran out of paper at 400.</p>}
  <p className="quip">{quip(x.name)}</p>
 </article>)}</div>;
}
export const pieNote=`One pie is ${money(piePrice)}, which is our guess at a servo pie.`;

const steps=[
 ['Find your ICP','It’s the 15-character code on your power bill. Your address works too.',<><rect x="20" y="14" width="40" height="52" rx="6"/><circle cx="40" cy="34" r="12"/><path className="lit" d="m40 34 6-7"/><path d="M29 55h22"/></>],
 ['Compare prices','If you’re on a fixed term, ask your retailer what the break fee is first.',<><path d="M16 64V46h11v18M34 64V34h11v30M52 64V20h11v44"/><path className="lit" d="M16 64V46h11v18Z"/></>],
 ['Join the new one','They tell your old retailer for you. You can skip the awkward phone call.',<><path d="M18 14h34l10 10v42H18Z"/><path d="M28 30h20M28 40h24"/><path className="lit" d="M28 55c5-8 7 4 12-2s6 3 11 0"/></>],
 ['Notice nothing','Same wires, same meter, and the lights stay on. Only the bill changes.',<><path className="lit" d="M40 12c-11 0-18 8-18 17 0 8 6 12 9 19h18c3-7 9-11 9-19 0-9-7-17-18-17Z"/><path d="M32 55h16M34 62h12M35 34l5 5 5-5"/></>],
];
export function Journey(){
 return <ol className="journey">{steps.map(([title,text,art],i)=><li key={title}>
  <div className="journey-art" aria-hidden="true"><svg className="journey-wire" viewBox="0 0 100 40" preserveAspectRatio="none"><path d="M0 4Q50 44 100 4"/></svg><svg className="journey-icon" viewBox="0 0 80 80">{art}</svg>{i===steps.length-1&&<span className="journey-bird"><Snipe/></span>}</div>
  <h3>{i+1}. {title}</h3><p>{text}</p></li>)}</ol>;
}
