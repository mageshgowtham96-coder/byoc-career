import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MasterResume } from '../../types';
import {
  analyzeResumeIntelligence,
  assertAll24DimensionsPresent,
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
    const effectiveCacheId = 'cache-test@' + new Date().toISOString().slice(0, 7);
    const cached = await getCachedResumeIntelligence(effectiveCacheId, createResumeContentHash(makeResume()));
    expect(cached).toMatchObject({ ...profile, resumeId: effectiveCacheId });
    expect(records.has('dim24_v1:' + effectiveCacheId + ':' + createResumeContentHash(makeResume())).toBe(true);
    await clearResumeIntelligenceCache();
    expect(records.size).toBe(0);
    expect(await getCachedResumeIntelligence(effectiveCacheId, createResumeContentHash(makeResume()))).toBeNull();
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
  it('does not verify single-letter R from React or SQL from NoSQL', async () => {
    const resume = makeResume();
    resume.skills.technical = ['R', 'SQL'];
    resume.experiences = [
      { id: 'recent', company: 'A', role: 'Analyst', startDate: 'Jan 2023', endDate: 'Dec 2024', location: '', bullets: ['Built dashboards in React and queried a NoSQL database.'] }
    ];
    const profile = await analyzeResumeIntelligence('skill-boundary-test', resume, undefined, { force: true });
    expect(profile.layer4_skills.find(skill => skill.skill === 'R')?.status).toBe('claimed_only');
    expect(profile.layer4_skills.find(skill => skill.skill === 'SQL')?.status).toBe('claimed_only');
  });

  it('uses the final experience entry for ten-second clarity quantified-bullet warnings', async () => {
    const resume = makeResume();
    resume.experiences = [
      { id: 'older', company: 'A', role: 'Analyst', startDate: 'Jan 2020', endDate: 'Dec 2022', location: '', bullets: ['Built reports for 20 clients.', 'Reduced errors by 30%.'] },
      { id: 'latest', company: 'B', role: 'Manager', startDate: 'Jan 2023', endDate: 'Dec 2024', location: '', bullets: ['Managed daily operations.', 'Helped coordinate schedules.'] }
    ];
    const profile = await analyzeResumeIntelligence('latest-role-clarity-test', resume, undefined, { force: true });
    expect(profile.layer8_readability.structuralWarnings).toContain('Fewer than two quantified bullets in the most recent role.');
  });

  it('reports no employment gap for concurrent roles contained within a spanning role', async () => {
    const resume = makeResume();
    resume.experiences = [
      { id: 'spanning', company: 'A', role: 'Consultant', startDate: 'Jan 2020', endDate: 'Dec 2024', location: '', bullets: ['Led a programme.'] },
      { id: 'nested', company: 'B', role: 'Analyst', startDate: 'Jan 2021', endDate: 'Dec 2022', location: '', bullets: ['Analyzed data.'] }
    ];
    const profile = await analyzeResumeIntelligence('concurrent-role-gap-test', resume, undefined, { force: true });
    expect(profile.dimensions.d03_tenureAndGapDiagnostics.gapCountOver3Months).toBe(0);
  });

  it('extracts structured project URLs into portfolio artifacts', async () => {
    const resume = makeResume();
    resume.projects = [{ id: 'project-1', title: 'Research Portal', description: 'Built a public research portal', technologies: ['TypeScript'], link: 'https://github.com/example/research-portal' }];
    const profile = await analyzeResumeIntelligence('project-url-test', resume, undefined, { force: true });
    expect(profile.dimensions.d08_portfolioAndExternalArtifacts.items).toContainEqual(expect.objectContaining({
      urlOrReference: 'https://github.com/example/research-portal',
      type: 'github'
    }));
  });

  it('returns the deterministic profile when IndexedDB open rejects', async () => {
    vi.stubGlobal('indexedDB', { open: () => {
      const request: Record<string, unknown> = {};
      queueMicrotask(() => (request.onerror as (() => void) | undefined)?.());
      return request;
    } } as unknown as IDBFactory);
    const profile = await analyzeResumeIntelligence('indexeddb-open-failure-test', makeResume(), undefined, { force: true });
    expect(profile.analysisSource).toBe('deterministic_fallback');
    expect(profile.verifiedDimensionCount).toBe(24);
  });

  it('returns the deterministic profile when IndexedDB put rejects', async () => {
    const db = {
      objectStoreNames: { contains: () => true },
      transaction: () => ({ objectStore: () => ({ put: () => {
        const request: Record<string, unknown> = {};
        queueMicrotask(() => (request.onerror as (() => void) | undefined)?.());
        return request;
      } }) }),
      close: () => undefined
    };
    vi.stubGlobal('indexedDB', { open: () => {
      const request: Record<string, unknown> = { result: db };
      queueMicrotask(() => (request.onsuccess as (() => void) | undefined)?.());
      return request;
    } } as unknown as IDBFactory);
    const profile = await analyzeResumeIntelligence('indexeddb-put-failure-test', makeResume(), undefined, { force: true });
    expect(profile.analysisSource).toBe('deterministic_fallback');
    expect(profile.verifiedDimensionCount).toBe(24);
  });

  it('rejects a profile missing a required nested dimension array', async () => {
    const profile = await analyzeResumeIntelligence('missing-dimension-array-test', makeResume(), undefined, { force: true });
    delete (profile.dimensions.d05_educationAndAcademicDepth as unknown as { items?: unknown }).items;
    expect(() => assertAll24DimensionsPresent(profile)).toThrow('Missing or invalid array field "items" in d05_educationAndAcademicDepth');
  });

  it('suggests evidence-safe rewrites without inventing numbers', async () => {
    const resume = makeResume();
    resume.experiences = [
      { id: 'rewrite', company: 'A', role: 'Analyst', startDate: 'Jan 2023', endDate: 'Dec 2024', location: '', bullets: ['Helped maintain daily reports.'] }
    ];
    const profile = await analyzeResumeIntelligence('evidence-safe-rewrite-test', resume, undefined, { force: true });
    const impact = profile.dimensions.d09_bulletImpactCalibration.items[0];
    expect(impact.suggestedRewrite).not.toBe(impact.bulletText);
    expect(impact.suggestedRewrite).toContain('Add measurable scale/metric and business outcome');
    expect(impact.suggestedRewrite).not.toMatch(/\b\d+%|\b\d+\s+(?:users|clients|hours|days)\b/);
  });

});
