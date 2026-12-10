// Address handling shared by the site and the ICP lookup worker.

const streetTypes={rd:'road',st:'street',ave:'avenue',av:'avenue',dr:'drive',pl:'place',cres:'crescent',cr:'crescent',tce:'terrace',ln:'lane',hwy:'highway',cl:'close',ct:'court',gr:'grove',pde:'parade',esp:'esplanade',sq:'square',blvd:'boulevard'};
const words=s=>String(s??'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(/\s+/).filter(Boolean);
const street=s=>words(s).map(w=>streetTypes[w]??w).join(' ');
const number=s=>String(s??'').toUpperCase().replace(/\s+/g,'');

// Reads "3/41 Example Road", "Unit 3, 41 Example Road" or "41 Example Road,
// Sampleville, Auckland 1010" into unit, number, street and place.
export function parseAddress(address){
 let text=String(address??'').trim().replace(/\s+/g,' ').replace(/\s*\b\d{4}$/,'').replace(/,\s*$/,'');
 text=text.replace(/^(?:unit|flat|apartment|apt)\.?\s*([0-9]+[a-z]?)\s*,?\s*(\d+[a-z]?)\b/i,'$1/$2');
 const match=/^([0-9]+\s?[a-z]?)(?:\s*\/\s*([0-9]+\s?[a-z]?))?\s+([^,]+?)(?:\s*,\s*(.*?))?$/i.exec(text);
 if(!match)return null;
 const [,first,second,road,place]=match;
 return {unit:second?number(first):'',number:number(second??first),street:road,place:place?.split(',')[0].trim()??''};
}

// The Electricity Authority's meter page writes unit 10 of 150 as "150-10".
export function addressSearch(address){
 const a=parseAddress(address);
 return a&&{streetNumber:a.unit?a.number+'-'+a.unit:a.number,streetName:a.street,suburbOrTown:a.place};
}

// The registry search returns at most 200 records and treats each field as a
// wildcard, so it is asked for the bare number in Auckland, where WattSnipe
// prices plans, with the street type spelled out as the registry stores it.
export function registryQuery(address){
 const a=parseAddress(address);
 if(!a)return null;
 const q={streetNumber:a.number.replace(/[A-Z]+$/,''),streetName:street(a.street),region:'Auckland'};
 if(a.place&&!/^auckland$/i.test(a.place))q.suburbOrTown=a.place;
 return q;
}

// Keeps registry records at the typed number and street, closest first. The
// registry search is a wildcard, so "4" also returns 40, 41 and other regions.
export function matchICPs(address,records){
 const a=parseAddress(address);
 if(!a)return [];
 const want=street(a.street),place=words(a.place).join(' ');
 return records.map(r=>{
  const at=r.Address??{};
  // Some units sit in the number field, written "150-10".
  const [num,inline]=number(at.PhysicalAddressNumber).split('-'),unit=number(at.PhysicalAddressUnit)||inline||'';
  if(!num.startsWith(a.number.replace(/[A-Z]+$/,'')))return null;
  const road=street(at.PhysicalAddressStreet);
  if(!(road===want||road.startsWith(want+' ')||want.startsWith(road+' ')||road.split(' ')[0]===want.split(' ')[0]&&!want.includes(' ')))return null;
  if(num!==a.number&&num.replace(/[A-Z]+$/,'')!==a.number)return null;
  // A typed unit must match; another flat's ICP would price the wrong meter.
  if(a.unit&&unit!==a.unit)return null;
  let score=0;
  if(num===a.number)score+=4;
  if(!a.unit&&!unit)score+=8;
  if(road===want)score+=2;
  if(place&&[at.PhysicalAddressSuburb,at.PhysicalAddressTown].some(p=>words(p).join(' ')===place))score+=2;
  if(at.PhysicalAddressRegion==='Auckland')score+=1;
  if(r.ICPStatus===2)score+=1;
  const label=[[unit&&unit+'/',num].join('')+' '+titleCase(at.PhysicalAddressStreet),titleCase(at.PhysicalAddressSuburb),titleCase(at.PhysicalAddressTown)].filter(s=>s.trim()).join(', ');
  return {icp:r.ICPIdentifier,status:r.ICPStatus,address:label,score};
 }).filter(Boolean).sort((x,y)=>y.score-x.score||x.address.localeCompare(y.address));
}
const titleCase=s=>String(s??'').toLowerCase().replace(/\b[a-z]/g,c=>c.toUpperCase());
