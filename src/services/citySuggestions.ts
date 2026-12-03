import { City, State } from 'country-state-city';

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
type RankedCity = { label: string; name: string; state: string; population: number; importance: number; isStateName: boolean; isPrimary: boolean; isSaved: boolean };
const normalize = (value: string) => value.trim().toLocaleLowerCase();
const cleanCountrySuffix = (value: string): string => /^(india|in|remote|worldwide)$/i.test(value.trim()) ? '' : value.trim();
const formatCity = (name: string, state: string): string => {
  const city = name.trim();
  const region = cleanCountrySuffix(state);
  return city && region ? `${city}, ${region}` : city;
};
const parsePopulation = (value: number | string | undefined): number => {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : 0;
  const parsed = Number(value?.replace(/[^0-9]/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};
function savedCity(value: string): RankedCity | null {
  const parts = value.split(',').map(part => part.trim()).filter(Boolean);
  const name = parts[0] || '';
  if (/^(remote|worldwide|india|in)$/i.test(name)) return null;
  const state = cleanCountrySuffix(parts[1] || '');
  const label = formatCity(name, state);
  return name && label ? { label, name, state, population: 0, importance: 0, isStateName: false, isPrimary: true, isSaved: true } : null;
}
function geocodedCity(item: NominatimCityResult): RankedCity | null {
  const address = item.address || {};
  const name = address.city || address.town || address.municipality || '';
  const state = cleanCountrySuffix(address.state || address.state_district || address.region || '');
  const label = formatCity(name, state);
  if (!name || !label) return null;
  return { label, name, state, population: parsePopulation(item.population ?? item.extratags?.population), importance: Number(item.importance) || 0, isStateName: normalize(name) === normalize(state), isPrimary: !/[()]/.test(name) && name.length <= 35, isSaved: false };
}
function localCities(): RankedCity[] {
  const indianStates = State.getStatesOfCountry('IN');
  const statesByCode = new Map(indianStates.map(state => [state.isoCode, state.name]));
  const stateNames = new Set(indianStates.map(state => normalize(state.name)));
  const indianCities = City.getCitiesOfCountry('IN') || [];
  const globalCities = City.getAllCities();
  const records = indianCities.length ? indianCities : globalCities;
  return records.map(city => {
    const state = statesByCode.get(city.stateCode) || '';
    const name = city.name;
    return { label: formatCity(name, state), name, state, population: 0, importance: 0, isStateName: stateNames.has(normalize(name)), isPrimary: !/[()]/.test(name) && name.length <= 35, isSaved: false };
  }).filter(city => city.label && city.name);
}
const offlineCityIndex = localCities();
const allStates = State.getAllStates();
const allStatesByCode = new Map(allStates.map(state => [`${state.countryCode}:${state.isoCode}`, state.name]));
const allStateNames = new Set(allStates.map(state => normalize(state.name)));
const globalCityIndex = City.getAllCities().map(city => {
  const state = allStatesByCode.get(`${city.countryCode}:${city.stateCode}`) || city.stateCode;
  return { label: formatCity(city.name, state), name: city.name, state, population: 0, importance: 0, isStateName: allStateNames.has(normalize(city.name)), isPrimary: !/[()]/.test(city.name) && city.name.length <= 35, isSaved: false };
});
const indianCityNames = new Set(offlineCityIndex.map(city => normalize(city.name)));
const indianStateNames = new Set(State.getStatesOfCountry('IN').map(state => normalize(state.name)));

/** Strictly accepts India-tagged roles or locations matching the offline Indian city/state index. */
export function isIndiaLocation(location: string, description = ''): boolean {
  const cleanLocation = normalize(location);
  const cleanDescription = normalize(description);
  if (/\b(india|bharat)\b/i.test(cleanLocation)) return true;
  const parts = cleanLocation.split(/[,/|;()–—-]+/).map(normalize).filter(Boolean);
  if (parts.some(part => indianCityNames.has(part) || indianStateNames.has(part))) return true;
  const posting = cleanLocation + ' ' + cleanDescription;
  const overseasEligibility = /\b(?:authorized\s+to\s+work\s+in\s+the\s+united\s+states|authori[sz]ed\s+to\s+work\s+in\s+the\s+u\.?s\.?|us\s+citizen(?:ship)?|usa|united\s+states|united\s+kingdom|uk|canada|germany|italy|philippines|singapore)\b/i;
  if (overseasEligibility.test(posting)) return false;
  return /\b(remote|anywhere)\b/i.test(cleanLocation) && /\bindia\b/i.test(cleanDescription);
}

export function getCitySuggestions(query: string, savedLocations: string[] = [], geocodedResults: NominatimCityResult[] = []): string[] {
  const q = normalize(query);
  if (q.length < 1) return [];
  const localMatches = offlineCityIndex.filter(city => normalize(city.name).startsWith(q));
  const fallbackMatches = localMatches.length ? [] : globalCityIndex.filter(city => normalize(city.name).startsWith(q));
  const savedMatches = savedLocations.flatMap(value => value.split(';').map(part => part.trim()).filter(Boolean)).map(savedCity).filter((city): city is RankedCity => city !== null && normalize(city.name) !== q);
  const candidates = [...localMatches, ...fallbackMatches, ...savedMatches, ...geocodedResults.map(geocodedCity).filter((city): city is RankedCity => Boolean(city))];
  const filtered = candidates.filter(city => normalize(city.name).startsWith(q));
  const unique = new Map<string, RankedCity>();
  for (const city of filtered) {
    const key = `${normalize(city.name)}|${normalize(city.state)}`;
    const previous = unique.get(key);
    unique.set(key, { ...previous, ...city, isSaved: Boolean(previous?.isSaved || city.isSaved), isStateName: Boolean(previous?.isStateName || city.isStateName), isPrimary: Boolean(previous?.isPrimary || city.isPrimary), population: Math.max(previous?.population || 0, city.population), importance: Math.max(previous?.importance || 0, city.importance) });
  }
  return [...unique.values()].sort((a, b) =>
    Number(b.isStateName) - Number(a.isStateName) ||
    Number(b.isSaved) - Number(a.isSaved) ||
    Number(b.isPrimary) - Number(a.isPrimary) ||
    a.name.length - b.name.length ||
    b.population - a.population ||
    b.importance - a.importance ||
    a.name.localeCompare(b.name)
  ).slice(0, 8).map(city => city.label);
}
