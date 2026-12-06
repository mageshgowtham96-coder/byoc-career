import React, { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MasterResume } from '../../types';
import type { ResumeIntelligenceProfile } from '../../types/resumeIntelligence';
import { analyzeResumeIntelligence, assertAll24DimensionsPresent, cacheResumeIntelligence, calculateNonOverlappingExperienceYears, clampScore, createResumeContentHash, getCachedResumeIntelligence, matchesSkillBoundary } from '../resumeIntelligence';
import { MasterResumeIntelligenceInspector } from '../../components/intake/IntakeTab';

function makeResume(): MasterResume {
  return {
    rawText: 'Senior Product Manager. Banking domain. Built SQL and R reporting workflows, delivered 30% faster reconciliation.',
    contactInfo: { name: 'Test Candidate', email: 'candidate@example.com', phone: '+91 9876543210', location: 'Chennai', linkedin: '', github: '', portfolio: '' },
    headline: 'Senior Product Manager',
    summary: 'Product leader with experience in banking operations and measurable workflow improvements.',
    skills: { technical: ['SQL', 'R', 'C++'], soft: ['Stakeholder Management'], tools: ['Excel'], domains: ['Banking'] },
    experiences: [
      { id: 'role-one', company: 'Example Bank', role: 'Product Analyst', startDate: 'Jan 2019', endDate: 'Dec 2021', location: 'Chennai', bullets: ['Built SQL reporting workflows and reduced reconciliation time by 30%.', 'Used R to analyze 12,000 transaction records.'] },
      { id: 'role-two', company: 'Example Fintech', role: 'Senior Product Manager', startDate: 'Jan 2022', endDate: 'Present', location: 'Chennai', bullets: ['Led cross-functional teams to improve payment operations.', 'Built C++ service integration with SQL data pipelines.'] }
    ],
    education: [], projects: [], certifications: [],
    stats: { wordCount: 45, pageCount: 1, charCount: 280, lastParsedDate: '', sourceFileName: 'resume.txt' }
  };
}

describe('24-dimension deterministic resume intelligence', () => {
  beforeEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('populates all 24 dimensions deterministically from a realistic MasterResume', async () => {
    const profile = await analyzeResumeIntelligence('realistic-resume', makeResume(), 'ignored-test-key', { force: true });
    expect(profile.analysisSource).toBe('deterministic_fallback');
    expect(profile.verifiedDimensionCount).toBe(24);
    expect(Object.keys(profile.dimensions)).toHaveLength(24);
    expect(assertAll24DimensionsPresent(profile)).toBe(24);
    expect(profile.dimensions.d21_atsParseabilityAndStructure).toMatchObject({ hasContactEmail: true, hasPhone: true, hasExperienceSection: true, hasSkillsSection: true });
  });

  it('matches R, C++ and SQL on token boundaries without matching React or NoSQL', () => {
    expect(matchesSkillBoundary('Built reports in R for analysis.', 'R')).toBe(true);
    expect(matchesSkillBoundary('Built interfaces with React.', 'R')).toBe(false);
    expect(matchesSkillBoundary('Maintained C++ services.', 'C++')).toBe(true);
    expect(matchesSkillBoundary('Queried NoSQL collections.', 'SQL')).toBe(false);
    expect(matchesSkillBoundary('Optimized SQL queries.', 'SQL')).toBe(true);
  });

  it('ignores legacy and incomplete cache entries and writes the dim24_v1 key', async () => {
    const resume = makeResume(), profile = await analyzeResumeIntelligence('cache-contract', resume, undefined, { force: true });
    const hash = createResumeContentHash(resume), legacyKey = 'cache-contract:' + hash, currentKey = 'dim24_v1:cache-contract:' + hash;
    const records = new Map<string, { key: string; profile: ResumeIntelligenceProfile }>();
    const store = {
      get: (key: string) => { const request: Record<string, any> = {}; queueMicrotask(() => { request.result = records.get(key); request.onsuccess?.(); }); return request; },
      put: (value: { key: string; profile: ResumeIntelligenceProfile }) => { const request: Record<string, any> = {}; queueMicrotask(() => { records.set(value.key, value); request.onsuccess?.(); }); return request; }
    };
    const db = { objectStoreNames: { contains: () => true }, transaction: () => ({ objectStore: () => store }), close: () => undefined };
    const factory = { open: () => { const request: Record<string, any> = { result: db }; queueMicrotask(() => request.onsuccess?.()); return request; } };
    vi.stubGlobal('indexedDB', factory as unknown as IDBFactory);
    records.set(legacyKey, { key: legacyKey, profile });
    expect(await getCachedResumeIntelligence('cache-contract', hash)).toBeNull();
    records.set(currentKey, { key: currentKey, profile: { ...profile, dimensions: undefined } as unknown as ResumeIntelligenceProfile });
    expect(await getCachedResumeIntelligence('cache-contract', hash)).toBeNull();
    await cacheResumeIntelligence(profile);
    expect(records.has(currentKey)).toBe(true);
    expect(await getCachedResumeIntelligence('cache-contract', hash)).toEqual(profile);
  });

  it('renders six collapsible pillars with four dimension cards each', async () => {
    const profile = await analyzeResumeIntelligence('inspector-test', makeResume(), undefined, { force: true });
    const host = document.createElement('div'); document.body.appendChild(host);
    const root: Root = createRoot(host);
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(createElement(MasterResumeIntelligenceInspector, { profile })); });
      const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]'));
      expect(buttons).toHaveLength(6);
      expect(buttons[0].getAttribute('aria-expanded')).toBe('true');
      expect(host.querySelectorAll('[data-dimension-card]')).toHaveLength(4);
      await act(async () => { buttons[0].click(); });
      expect(buttons[0].getAttribute('aria-expanded')).toBe('false');
      expect(host.querySelectorAll('[data-dimension-card]')).toHaveLength(0);
      await act(async () => { buttons[0].click(); });
      expect(buttons[0].getAttribute('aria-expanded')).toBe('true');
      expect(host.querySelectorAll('[data-dimension-card]')).toHaveLength(4);
      for (let index = 1; index < buttons.length; index += 1) {
        await act(async () => { buttons[index].click(); });
        expect(buttons[index].getAttribute('aria-expanded')).toBe('true');
        expect(buttons.filter((_, j) => j !== index).every(button => button.getAttribute('aria-expanded') === 'false')).toBe(true);
        expect(host.querySelectorAll('[data-dimension-card]')).toHaveLength(4);
        await act(async () => { buttons[index].click(); });
        expect(buttons[index].getAttribute('aria-expanded')).toBe('false');
        expect(host.querySelectorAll('[data-dimension-card]')).toHaveLength(0);
      }
    } finally { await act(async () => { root.unmount(); }); host.remove(); }
  });

  it('clamps NaN and Infinity to zero', () => {
    expect(clampScore(Number.NaN)).toBe(0);
    expect(clampScore(Number.POSITIVE_INFINITY)).toBe(0);
  });
  it('handles empty experience and skills without fabricated seniority or verification', async () => {
    const resume={...makeResume(),experiences:[],skills:{technical:[],soft:[],tools:[],domains:[]}} as MasterResume;
    const profile=await analyzeResumeIntelligence('empty-history',resume,undefined,{force:true});
    expect(profile.dimensions.d01_experienceTimeline.totalMonths).toBe(0);
    expect(profile.dimensions.d13_verifiedSkillEvidence.verificationRatio).toBe(0);
    expect(profile.dimensions.d20_roleQualityAndSeniorityFit.inferredSeniority).toContain('Insufficient');
    expect(profile.dimensions.d20_roleQualityAndSeniorityFit.inferredSeniority).not.toContain('Mid-Level');
  });
  it('does not fabricate months for missing, invalid, or reversed dates', async () => {
    const cases=[{startDate:'',endDate:'Present'},{startDate:'bad-date',endDate:'Present'},{startDate:'Jan 2022',endDate:''},{startDate:'Jan 2022',endDate:'bad-date'},{startDate:'Dec 2023',endDate:'Jan 2022'}];
    for(const dates of cases){
      const resume={...makeResume(),experiences:[{...makeResume().experiences[0],...dates,bullets:[]}]} as MasterResume;
      const profile=await analyzeResumeIntelligence('invalid-date-'+dates.startDate+dates.endDate,resume,undefined,{force:true});
      expect(profile.dimensions.d01_experienceTimeline.totalMonths).toBe(0);
      expect(profile.dimensions.d20_roleQualityAndSeniorityFit.roleBreakdowns[0].durationMonths).toBe(0);
    }
  });
  it('merges overlapping employment intervals into 24 months', async () => {
    const base=makeResume(),resume={...base,experiences:[
      {...base.experiences[0],id:'overlap-a',startDate:'2022-01',endDate:'2023-12',isCurrent:false},
      {...base.experiences[1],id:'overlap-b',startDate:'2022-06',endDate:'2023-12',isCurrent:false}
    ]} as MasterResume;
    const profile=await analyzeResumeIntelligence('overlapping-roles',resume,undefined,{force:true});
    expect(profile.dimensions.d01_experienceTimeline.totalMonths).toBe(24);
    expect(profile.dimensions.d01_experienceTimeline.totalYears).toBe(2);
  });
  it('rejects NaN cache values and recomputes the deterministic profile', async () => {
    const resume=makeResume(),hash=createResumeContentHash(resume);
    const records=new Map<string,{key:string;profile:ResumeIntelligenceProfile}>();
    const store={
      get:(key:string)=>{const request:Record<string,any>={};queueMicrotask(()=>{request.result=records.get(key);request.onsuccess?.();});return request;},
      put:(value:{key:string;profile:ResumeIntelligenceProfile})=>{const request:Record<string,any>={};queueMicrotask(()=>{records.set(value.key,value);request.onsuccess?.();});return request;}
    };
    const db={objectStoreNames:{contains:()=>true},transaction:()=>({objectStore:()=>store}),close:()=>undefined};
    vi.stubGlobal('indexedDB',{open:()=>{const request:Record<string,any>={result:db};queueMicrotask(()=>request.onsuccess?.());return request;}} as unknown as IDBFactory);
    const valid=await analyzeResumeIntelligence('nan-cache',resume,undefined,{force:true}),key='dim24_v1:nan-cache:'+hash;
    records.set(key,{key,profile:{...valid,dimensions:{...valid.dimensions,d01_experienceTimeline:{...valid.dimensions.d01_experienceTimeline,totalMonths:Number.NaN}}}});
    expect(await getCachedResumeIntelligence('nan-cache',hash)).toBeNull();
    const recomputed=await analyzeResumeIntelligence('nan-cache',resume);
    expect(Number.isFinite(recomputed.dimensions.d01_experienceTimeline.totalMonths)).toBe(true);
    expect(recomputed.dimensions.d01_experienceTimeline.totalMonths).toBe(valid.dimensions.d01_experienceTimeline.totalMonths);
  });
  it('renders mobile wrapping classes for long unbroken inspector values', async () => {
    const profile=await analyzeResumeIntelligence('mobile-wrap',makeResume(),undefined,{force:true});
    profile.dimensions.d01_experienceTimeline.careerArcSummary='UNBROKEN_'+ 'X'.repeat(180);
    const host=document.createElement('div');document.body.appendChild(host);const root:Root=createRoot(host);
    (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
    try{
      await act(async()=>{root.render(createElement(MasterResumeIntelligenceInspector,{profile}));});
      const heading = host.querySelector('h5');
      const label = host.querySelector('dt');
      const value = host.querySelector('dd');
      for (const element of [heading, label, value]) {
        expect(element).not.toBeNull();
        expect(element?.className).toContain('min-w-0');
        expect(element?.className).toContain('break-words');
        expect(element?.className).toContain('[overflow-wrap:anywhere]');
      }
    }finally{await act(async()=>{root.unmount();});host.remove();}
  });


  it('keeps all inspector text within 360px and 412px containers', async () => {
    const profile = await analyzeResumeIntelligence('mobile-width-bounds', makeResume(), undefined, { force: true });
    profile.dimensions.d01_experienceTimeline.careerArcSummary = 'https://example.invalid/' + 'X'.repeat(120);
    for (const width of [360, 412]) {
      const container = document.createElement('div');
      container.style.width = width + 'px';
      document.body.appendChild(container);
      const host = document.createElement('div');
      host.style.width = '100%';
      container.appendChild(host);
      const root: Root = createRoot(host);
      (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
      try {
        await act(async () => { root.render(createElement(MasterResumeIntelligenceInspector, { profile })); });
        const elements = Array.from(host.querySelectorAll<HTMLElement>('h5, dt, dd'));
        expect(elements.length).toBeGreaterThan(0);
        for (const element of elements) {
          expect(element.className).toContain('min-w-0');
          expect(element.className).toContain('break-words');
          expect(element.className).toContain('[overflow-wrap:anywhere]');
          expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);
        }
      } finally { await act(async () => { root.unmount(); }); container.remove(); }
    }
  });

  it('rejects an empty endDate even when isCurrent is true but accepts explicit Present', async () => {
    const base = makeResume();
    const role = { ...base.experiences[0], role: 'Engineer', company: 'Acme', startDate: '2023-01', endDate: '', isCurrent: true, bullets: ['Built API'] };
    const missingEnd = await analyzeResumeIntelligence('empty-current-end', { ...base, experiences: [role] } as MasterResume, undefined, { force: true });
    expect(missingEnd.dimensions.d01_experienceTimeline.totalMonths).toBe(0);
    const explicitPresent = await analyzeResumeIntelligence('explicit-present-end', { ...base, experiences: [{ ...role, endDate: 'Present' }] } as MasterResume, undefined, { force: true });
    expect(explicitPresent.dimensions.d01_experienceTimeline.totalMonths).toBeGreaterThan(0);
  });

  it('uses identical merged months and years for year-only dates in both experience engines', async () => {
    const base = makeResume();
    const resume = { ...base, experiences: [{ ...base.experiences[0], startDate: '2020', endDate: '2021', isCurrent: false }] } as MasterResume;
    const profile = await analyzeResumeIntelligence('year-only-consistency', resume, undefined, { force: true });
    expect(profile.dimensions.d01_experienceTimeline.totalMonths).toBe(24);
    expect(profile.dimensions.d01_experienceTimeline.totalYears).toBe(2);
    expect(profile.layer1_structural.verifiedExperienceYears).toBe(2);
    expect(calculateNonOverlappingExperienceYears(resume)).toBe(2);
  });

  it('counts only credentials with a recent explicit year in continuing learning velocity', async () => {
    const base = makeResume();
    const resume = {
      ...base,
      certifications: [
        { name: 'AWS Certification', issuer: 'Example', issueDate: '2025' },
        { name: 'Old Certification', issuer: 'Example', issueDate: '2016' },
        { name: 'Undated Certification', issuer: 'Example', issueDate: '' }
      ]
    } as MasterResume;
    const profile = await analyzeResumeIntelligence('dated-learning-velocity', resume, undefined, { force: true });
    expect(profile.dimensions.d07_continuingLearningVelocity.recentCredentialCount).toBe(1);
  });

});
