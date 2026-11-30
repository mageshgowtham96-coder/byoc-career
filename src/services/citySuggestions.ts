export interface CitySuggestionAddress {
  city?: string;
  town?: string;
  municipality?: string;
  state?: string;
  state_district?: string;
  region?: string;
  country?: string;
}
export interface NominatimCityResult {
  display_name?: string;
  address?: CitySuggestionAddress;
  importance?: number;
  population?: number | string;
  extratags?: { population?: string };
}
type RankedCity = { label:string; name:string; population:number; importance:number };
const normalize = (value:string) => value.trim().toLowerCase();
const parsePopulation = (value:number|string|undefined):number => {
  if(typeof value==='number') return Number.isFinite(value)&&value>0?value:0;
  const parsed=Number(value?.replace(/[^0-9]/g,''));
  return Number.isFinite(parsed)&&parsed>0?parsed:0;
};
function cleanCountrySuffix(value:string):string {
  return /^(india|in|remote|worldwide)$/i.test(value.trim())?'':value.trim();
}
function formatCity(name:string,state:string):string {
  const city=name.trim();
  const region=cleanCountrySuffix(state);
  return city&&region?city+', '+region:city;
}
function savedCity(value:string):RankedCity|null {
  const parts=value.split(',').map(x=>x.trim()).filter(Boolean);
  const name=parts[0]||'';
  const state=cleanCountrySuffix(parts[1]||'');
  const label=formatCity(name,state);
  if(!name||!label)return null;
  return {label,name,population:0,importance:0};
}
function geocodedCity(item:NominatimCityResult):RankedCity|null {
  const address=item.address||{};
  const name=address.city||address.town||address.municipality||'';
  const state=address.state||address.state_district||address.region||'';
  const label=formatCity(name,state);
  if(!name||!label)return null;
  return {label,name,population:parsePopulation(item.population??item.extratags?.population),importance:Number(item.importance)||0};
}
export function getCitySuggestions(query:string,savedLocations:string[]=[],geocodedResults:NominatimCityResult[]=[]):string[] {
  const q=normalize(query);
  if(q.length<2)return [];
  const candidates=[...savedLocations.map(savedCity).filter((x):x is RankedCity=>Boolean(x)),...geocodedResults.map(geocodedCity).filter((x):x is RankedCity=>Boolean(x))];
  const filtered=candidates.filter(city=>normalize(city.name).startsWith(q)&&normalize(city.name)!==q);
  const unique=new Map<string,RankedCity>();
  for(const city of filtered){
    const key=normalize(city.label);
    const previous=unique.get(key);
    if(!previous||city.population>previous.population||city.importance>previous.importance)unique.set(key,city);
  }
  return [...unique.values()].sort((a,b)=>{
    if(a.population&&b.population&&a.population!==b.population)return b.population-a.population;
    if(a.importance!==b.importance)return b.importance-a.importance;
    if(a.population!==b.population)return b.population-a.population;
    return a.name.localeCompare(b.name);
  }).slice(0,6).map(city=>city.label);
}
