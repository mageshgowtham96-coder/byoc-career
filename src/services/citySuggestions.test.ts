import { describe, expect, it } from 'vitest';
import { City } from 'country-state-city';
import { getCitySuggestions, isIndiaLocation } from './citySuggestions';

describe('offline city autocomplete', () => {
  it('suggests from the bundled India city data on first launch without online results', () => {
    const bundled = City.getCitiesOfCountry('IN') || [];
    const sample = bundled.find(city => city.name.length >= 3);
    expect(sample).toBeTruthy();
    const suggestions = getCitySuggestions(sample!.name.slice(0, 3), [], []);
    expect(suggestions.some(label => label.startsWith(sample!.name + ', '))).toBe(true);
  });

  it('uses a case-insensitive strict prefix and formats city/state labels', () => {
    const sample = (City.getCitiesOfCountry('IN') || []).find(city => city.name.length >= 4)!;
    const results = getCitySuggestions(sample.name.slice(0, 2).toUpperCase(), [], []);
    expect(results.length).toBeGreaterThan(0);
    expect(results.every(label => label.includes(', '))).toBe(true);
    expect(results.every(label => label.toLocaleLowerCase().startsWith(sample.name.slice(0, 2).toLocaleLowerCase()))).toBe(true);
  });

  it('does not echo the active query when it is persisted as a preferred location', () => {
    expect(getCitySuggestions('Che', ['Che'], [])).not.toContain('Che');
  });

  it('prioritizes names matching state names and shorter primary city names', () => {
    const suggestions = getCitySuggestions('Ch', [], [
      { address: { city: 'Chandigarh', state: 'Chandigarh' }, importance: 0.4 },
      { address: { city: 'Chennai Sub-locality Long Name', state: 'Tamil Nadu' }, importance: 0.9 }
    ]);
    expect(suggestions[0]).toBe('Chandigarh, Chandigarh');
  });

  it('merges saved and online suggestions without duplicate city-state entries', () => {
    const suggestions = getCitySuggestions('Chennai', ['Chennai, Tamil Nadu'], [
      { address: { city: 'Chennai', state: 'Tamil Nadu' }, importance: 0.5 }
    ]);
    expect(suggestions.filter(label => label === 'Chennai, Tamil Nadu')).toHaveLength(1);
  });

  it('splits semicolon-delimited saved locations into separate deduplicated suggestions', () => {
    const suggestions = getCitySuggestions('Ch', ['Chennai, Tamil Nadu; Chandigarh, Chandigarh; Chennai, Tamil Nadu'], []);
    expect(suggestions.filter(label => label === 'Chennai, Tamil Nadu')).toHaveLength(1);
    expect(suggestions).toContain('Chandigarh, Chandigarh');
  });

  it('accepts India cities, states and India-eligible remote roles but rejects overseas roles', () => {
    expect(isIndiaLocation('Chennai, Tamil Nadu')).toBe(true);
    expect(isIndiaLocation('Remote - India')).toBe(true);
    expect(isIndiaLocation('Remote', 'Open to candidates located in India')).toBe(true);
    expect(isIndiaLocation('Remote', 'Global remote opportunity')).toBe(false);
    expect(isIndiaLocation('New York, NY, USA')).toBe(false);
  });

  it('rejects overseas work authorization unless the posting location explicitly identifies India', () => {
    expect(isIndiaLocation('Remote', 'Applicants must be authorized to work in the United States')).toBe(false);
    expect(isIndiaLocation('Remote', 'Must be a US citizen or authorized to work in Canada')).toBe(false);
    expect(isIndiaLocation('Chennai, Tamil Nadu', 'Must be authorized to work in the United States')).toBe(true);
    expect(isIndiaLocation('Remote - India', 'Global remote opportunity')).toBe(true);
  });

  it('falls back to the bundled global city data when India has no matching prefix', () => {
    const indiaNames = (City.getCitiesOfCountry('IN') || []).map(city => city.name.toLocaleLowerCase());
    const globalSample = City.getAllCities().find(city => city.name.length >= 3 && !indiaNames.some(name => name.startsWith(city.name.slice(0, 3).toLocaleLowerCase())));
    if (!globalSample) return;
    const results = getCitySuggestions(globalSample.name.slice(0, 3), [], []);
    expect(results.length).toBeGreaterThan(0);
    expect(results.some(label => label.includes(', '))).toBe(true);
  });
});
