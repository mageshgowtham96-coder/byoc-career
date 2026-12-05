import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MasterResume } from '../../types';
import {
  analyzeResumeIntelligence,
  calculateNonOverlappingExperienceYears,
  classifyOwnership,
  createResumeContentHash,
  getCachedResumeIntelligence,
  RESUME_INTELLIGENCE_DB_NAME,
  RESUME_INTELLIGENCE_STORE_NAME
} from '../resumeIntelligence';

function makeResume(): MasterResume {
  return {
    rawText: 'Product Manager\\nBuilt customer workflows with SQL and reduced processing by 30%.',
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

describe('resume intelligence deterministic rules', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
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
    expect(profile.layer4_skills.find(skill => skill.skill === 'SQL')).toMatchObject({ status: 'proven', evidenceScore: 85 });
    expect(profile.layer4_skills.find(skill => skill.skill === 'Kubernetes')).toMatchObject({ status: 'claimed_only', evidenceScore: 25 });
  });

  it('uses the deterministic fallback without a Gemini key', async () => {
    const profile = await analyzeResumeIntelligence('offline-test', makeResume(), undefined, { force: true });
    expect(profile.analysisSource).toBe('deterministic_fallback');
    expect(profile.layer1_structural.verifiedExperienceYears).toBe(5);
  });

  it('stores records in the requested IndexedDB store when IndexedDB is available', async () => {
    expect(RESUME_INTELLIGENCE_DB_NAME).toBe('byoc_resume_intelligence_db');
    expect(RESUME_INTELLIGENCE_STORE_NAME).toBe('resume_intelligence_profiles');
    const profile = await analyzeResumeIntelligence('cache-test', makeResume(), undefined, { force: true });
    const cached = await getCachedResumeIntelligence('cache-test', createResumeContentHash(makeResume()));
    if (typeof indexedDB !== 'undefined') {
      expect(cached).toEqual(profile);
    } else {
      expect(cached).toBeNull();
    }
  });
});
