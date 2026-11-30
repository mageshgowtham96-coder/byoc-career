import {describe,expect,it} from 'vitest';
import {getCitySuggestions} from './citySuggestions';

describe('city autocomplete',()=>{
 it('returns prefix-matching city names only and never echoes the query',()=>{
  const suggestions=getCitySuggestions('Che',['Che, Andhra Pradesh','Chennai, Tamil Nadu','Amadalavalasa, Andhra Pradesh','Ranni, Kerala','Kollam, Kerala'],[
   {display_name:'Amadalavalasa, Andhra Pradesh, India',address:{city:'Amadalavalasa',state:'Andhra Pradesh'},importance:0.8},
   {display_name:'Chennai, Tamil Nadu, India',address:{city:'Chennai',state:'Tamil Nadu'},importance:0.6,extratags:{population:'7000000'}},
   {display_name:'Ranni, Kerala, India',address:{town:'Ranni',state:'Kerala'},importance:0.9}
  ]);
  expect(suggestions[0]).toBe('Chennai, Tamil Nadu');
  expect(suggestions).not.toContain('Che, Andhra Pradesh');
  expect(suggestions).not.toContain('Amadalavalasa, Andhra Pradesh');
  expect(suggestions).not.toContain('Ranni, Kerala');
 });
 it('sorts exact city prefixes by population then importance and formats state',()=>{
  const suggestions=getCitySuggestions('Ch',[],[
   {address:{city:'Chittoor',state:'Andhra Pradesh'},importance:0.9,extratags:{population:'200000'}},
   {address:{city:'Chennai',state:'Tamil Nadu'},importance:0.4,extratags:{population:'7000000'}},
   {address:{city:'Chandigarh',state:'Chandigarh'},importance:0.6,extratags:{population:'1000000'}}
  ]);
  expect(suggestions).toEqual(['Chennai, Tamil Nadu','Chandigarh, Chandigarh','Chittoor, Andhra Pradesh']);
 });
 it('filters saved cities by prefix and deduplicates with geocoded results',()=>{
  expect(getCitySuggestions('Chen',['Chennai, Tamil Nadu','Chennai, Tamil Nadu','Che, Andhra Pradesh'],[
   {address:{city:'Chennai',state:'Tamil Nadu'},importance:0.4}
  ])).toEqual(['Chennai, Tamil Nadu']);
 });
 it('merges saved city entries without a state with richer geocoded city names',()=>{
  expect(getCitySuggestions('Chen',['Chennai, India'],[
   {address:{city:'Chennai',state:'Tamil Nadu'},importance:0.6,extratags:{population:'7000000'}}
  ])).toEqual(['Chennai, Tamil Nadu']);
 });
 it('returns no suggestions for short queries or raw query echoes',()=>{
  expect(getCitySuggestions('C',['Coimbatore, Tamil Nadu'],[])).toEqual([]);
  expect(getCitySuggestions('Che',['Che'],[])).toEqual([]);
 });
});
