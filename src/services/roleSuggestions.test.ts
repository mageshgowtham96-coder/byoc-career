import {describe,expect,it} from 'vitest';
import {expandOccupationSearchTermsLocally,getOccupationSuggestions} from './roleSuggestions';

describe('occupation suggestions',()=>{
 it('starts after two characters and recognizes short forms',()=>{
  expect(getOccupationSuggestions('h')).toEqual([]);
  expect(getOccupationSuggestions('HR')).toContain('Recruiter');
  expect(getOccupationSuggestions('Ops')).toContain('Operations Analyst');
 });
 it('expands occupation synonyms locally without AI',()=>{
  expect(expandOccupationSearchTermsLocally('Fraud Risk Analyst')).toContain('fraud analyst');
  expect(expandOccupationSearchTermsLocally('Fraud Analyst')).toContain('fraud risk analyst');
  expect(expandOccupationSearchTermsLocally('HR')).toContain('human resources');
  expect(expandOccupationSearchTermsLocally('Customer Support')).toContain('customer service');
 });
 it('tolerates one-character title typos and uses concise indexed job titles',()=>{
  expect(getOccupationSuggestions('Nurse')).toContain('Registered Nurse');
  expect(getOccupationSuggestions('Dat Analyst', [], ['Data Analyst']).some(x=>x==='Data Analyst')).toBe(true);
 });
 it('never indexes resume summary, skills, or experience bullets as job titles',()=>{
  const savedTitle='Financial Performance & Retention: Maintained exceptional due-collection rates through proactive follow-ups.';
  const suggestions=getOccupationSuggestions('Fi', ['Financial Analyst'], [savedTitle]);
  expect(suggestions).toContain('Financial Analyst');
  expect(suggestions).not.toContain(savedTitle);
  expect(suggestions.every(title=>title.length>=2&&title.length<=55&&!/[.:;!?]/.test(title)&&!title.includes('\\n')&&!title.includes('\\r'))).toBe(true);
 });
 it('rejects sentence-like and multiline role candidates',()=>{
  const suggestions=getOccupationSuggestions('Maint', ['Maintained exceptional due-collection rates.\\nManaged follow-ups'], []);
  expect(suggestions).not.toContain('Maintained exceptional due-collection rates.');
  expect(suggestions.every(title=>!/[.:;!?]/.test(title)&&!title.includes('\\n')&&!title.includes('\\r'))).toBe(true);
 });
 it('covers major sectors beyond software roles',()=>{
  for(const query of ['Nurs','Bank','Mechan','Legal','Educ','Hotel','Supply','Mark','Recruit','Account']) {
   expect(getOccupationSuggestions(query).length, query).toBeGreaterThan(0);
  }
 });
});
