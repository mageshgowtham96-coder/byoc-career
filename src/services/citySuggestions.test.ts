import { describe, expect, it } from 'vitest';
import { City } from 'country-state-city';
import { getCitySuggestions } from './citySuggestions';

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

  it('does not echo the active query when it is persisted as a preferred location', () => {\n    expect(getCitySuggestions('Che', ['Che'], [])).not.toContain('Che');\n  });\n\n  it('prioritizes names matching state names and shorter primary city names', () => {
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

  it('falls back to the bundled global city data when India has no matching prefix', () => {
    const indiaNames = (City.getCitiesOfCountry('IN') || []).map(city => city.name.toLocaleLowerCase());
    const globalSample = City.getAllCities().find(city => city.name.length >= 3 && !indiaNames.some(name => name.startsWith(city.name.slice(0, 3).toLocaleLowerCase())));
    if (!globalSample) return;
    const results = getCitySuggestions(globalSample.name.slice(0, 3), [], []);
    expect(results.length).toBeGreaterThan(0);
    expect(results.some(label => label.includes(', '))).toBe(true);
  });
});
