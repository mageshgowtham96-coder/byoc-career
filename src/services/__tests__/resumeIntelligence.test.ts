import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MasterResume } from '../../types';
import {
  analyzeResumeIntelligence,
  calculateNonOverlappingExperienceYears,
  classifyOwnership,
  clearResumeIntelligenceCache,
  createResumeContentHash,
  createResumeId,
  getCachedResumeIntelligence,
  RESUME_INTELLIGENCE_DB_NAME,
  RESUME_INTELLIGENCE_STORE_NAME
} from '../resumeIntelligence';

function makeResume(): MasterResume {
  return {
    rawText: 'Product Manager\nBuilt customer workflows with SQL and reduced processing by 30%.',
    contactInfo: { name: 'Test Candidate', email: '', phone: '', location: '', linkedin: '', github: '', portfolio: '' },
    headline: 'Product Manager',
    summary: '',
    skills: { technical: ['SQL', 'Kubernetes'], soft: [], tools: [], domains: [] },
    experiences: [
      { id: 'one', company: 'A', role: 'Product Manager', startDate: 'Jan 2020', endDate: 'Dec 2022', location: '', bullets: ['Built customer workflows with SQL and reduced processing by 30%.'] },
      { id: 'two', company: 'B', role: 'Analyst', startDate: 'Jan 2022', endDate: 'Dec 2024', location: '', bullets: ['Assisted analysts using Excel.'] }
    ],
    education: [], projects: [], certifications: [],
    stats: { wordCount: 20, pageCount: 1, charCount: 80, lastParsedDate: '', sourceFileName: 'resume.txt' }
  };
}

function stubIndexedDbStore(records: Map<string, unknown>, onOpen?: () => void): void {
  const store = {
    get: (key: string) => {
      const request: Record<string, unknown> = {};
      queueMicrotask(() => { request.result = records.get(key); (request.onsuccess as (() => void) | undefined)?.(); });
      return request;
    },
    put: (value: { key: string }) => {
      const request: Record<string, unknown> = {};
      queueMicrotask(() => { records.set(value.key, value); (request.onsuccess as (() => void) | undefined)?.(); });
      return request;
    },
    clear: () => {
      const request: Record<string, unknown> = {};
      queueMicrotask(() => { records.clear(); (request.onsuccess as (() => void) | undefined)?.(); });
      return request;
    }
  };
  const db = {
    objectStoreNames: { contains: () => true },
    transaction: () => ({ objectStore: () => store }),
    close: () => undefined
  };
  const factory = { open: () => {
    onOpen?.();
    const request: Record<string, unknown> = { result: db };
    queueMicrotask(() => (request.onsuccess as (() => void) | undefined)?.());
    return request;
  } };
  vi.stubGlobal('indexedDB', factory as unknown as IDBFactory);
}

describe('resume intelligence deterministic rules', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('merges overlapping employment intervals before calculating years', () => {
    expect(calculateNonOverlappingExperienceYears(makeResume())).toBe(5);
  });

  it('classifies ownership before passive framing', () => {
    expect(classifyOwnership('Built and assisted the team')).toBe('owner_builder');
    expect(classifyOwnership('Helped maintain reports')).toBe('passive_participant');
    expect(classifyOwnership('Analyzed monthly reports')).toBe('contributor_executor');
  });

  it('proves skills mentioned in bullets and scores standalone claims at 25', async () => {
    const profile = await analyzeResumeIntelligence('resume-test', makeResume(), undefined, { force: true });
    expect(profile.layer4_skills.find(skill => skill.skill === 'SQL')).toMatchObject({ status: 'proven', evidenceScore: 65 });
    expect(profile.layer4_skills.find(skill => skill.skill === 'Kubernetes')).toMatchObject({ status: 'claimed_only', evidenceScore: 25 });
  });

  it('uses the deterministic fallback without a Gemini key', async () => {
    const profile = await analyzeResumeIntelligence('offline-test', makeResume(), undefined, { force: true });
    expect(profile.analysisSource).toBe('deterministic_fallback');
    expect(profile.layer1_structural.verifiedExperienceYears).toBe(5);
  });

  it('derives distinct resume IDs when structured fields change even with identical rawText', () => {
    const base = makeResume();
    const edited = { ...base, headline: 'Principal Product Manager' };
    expect(createResumeId(base)).toBe(createResumeId(makeResume()));
    expect(createResumeId(edited)).not.toBe(createResumeId(base));
  });

  it('persists, retrieves, and clears profiles from the resume_intelligence_profiles IndexedDB store', async () => {
    expect(RESUME_INTELLIGENCE_DB_NAME).toBe('byoc_resume_intelligence_db');
    expect(RESUME_INTELLIGENCE_STORE_NAME).toBe('resume_intelligence_profiles');
    const records = new Map<string, unknown>();
    stubIndexedDbStore(records);
    const profile = await analyzeResumeIntelligence('cache-test', makeResume(), undefined, { force: true });
    const cached = await getCachedResumeIntelligence('cache-test', createResumeContentHash(makeResume()));
    expect(cached).toEqual(profile);
    expect(records.has('dim24_v1:cache-test:' + createResumeContentHash(makeResume()))).toBe(true);
    await clearResumeIntelligenceCache();
    expect(records.size).toBe(0);
    expect(await getCachedResumeIntelligence('cache-test', createResumeContentHash(makeResume()))).toBeNull();
  });

  it('aborts an in-flight analysis write when cache teardown occurs before the transaction writes', async () => {
    const records = new Map<string, unknown>();
    let triggered = false;
    stubIndexedDbStore(records, () => {
      if (!triggered) {
        triggered = true;
        void clearResumeIntelligenceCache();
      }
    });
    await analyzeResumeIntelligence('race-test', makeResume(), undefined, { force: true });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(records.size).toBe(0);
  });
});
