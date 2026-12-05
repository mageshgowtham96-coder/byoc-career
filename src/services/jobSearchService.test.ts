import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobPosting, MasterResume } from '../types';
import {
  LiveJobSearchEngine,
  buildPortalShortcutUrl,
  calculateHonestMatch,
  extractWorkAuthorizationEligibility,
  deduplicateJobs,
  mergePortalShortcuts,
  sanitizeExternalHttpUrl
} from './jobSearchService';

const makeJob = (overrides: Partial<JobPosting> = {}): JobPosting => ({
  id: 'job-1',
  title: 'Frontend Engineer',
  company: 'Example Co',
  location: 'Bengaluru, India',
  workplaceType: 'Hybrid',
  salary: 'Undisclosed',
  postedDate: '2026-11-28',
  jobDescriptionRaw: 'Responsibilities include building accessible React interfaces, implementing TypeScript components, collaborating with product and design teams, reviewing code, writing unit tests, maintaining quality and documenting software. Required qualifications include React, TypeScript, frontend development, testing, accessibility, communication and problem solving. Experience with component architecture and modern web development is preferred.',
  url: 'https://example.com/jobs/1',
  source: 'User Import',
  skillsRequired: ['React', 'TypeScript'],
  fitScore: null,
  matchedKeywords: [],
  missingKeywords: [],
  experienceLevel: 'Unspecified',
  ...overrides
});

const makeResume = (): MasterResume => ({
  rawText: 'Experienced React and TypeScript developer',
  contactInfo: { name: '', email: '', phone: '', location: '', linkedin: '', github: '', portfolio: '' },
  headline: '',
  summary: '',
  skills: { technical: ['React', 'TypeScript'], soft: [], tools: [], domains: [] },
  experiences: [],
  education: [],
  projects: [],
  certifications: [],
  stats: { wordCount: 0, pageCount: 1, charCount: 0, lastParsedDate: '', sourceFileName: '' }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('local job search', () => {
  it('searches only stored/imported positions and never calls a remote provider', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const engine = new LiveJobSearchEngine();
    const result = await engine.executeLiveSearch({}, makeResume(), [
      makeJob(),
      makeJob({ id: 'job-2', title: 'Backend Engineer', company: 'Other Co', location: 'Chennai, India' })
    ]);

    expect(result.jobs).toHaveLength(2);
    expect(result.sourcesQueried).toEqual(['Local Stored Positions (User Import)']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('filters stored positions by keyword, location, and workplace type', async () => {
    const engine = new LiveJobSearchEngine();
    const result = await engine.executeLiveSearch(
      { query: 'React', location: 'bengaluru', workplaceType: 'Hybrid' },
      makeResume(),
      [
        makeJob(),
        makeJob({ id: 'job-2', title: 'Backend Engineer', company: 'Other Co', location: 'Chennai, India', workplaceType: 'On-site' })
      ]
    );

    expect(result.jobs.map((job) => job.id)).toEqual(['job-1']);
    expect(result.jobs[0].fitScore).toBeGreaterThan(0);
    expect(result.jobs[0].fitScore).toBeLessThan(100);
    expect(result.totalFound).toBe(1);
  });

  it('keeps matching evidence honest when the resume is unavailable', () => {
    const result = calculateHonestMatch(makeJob(), null);
    expect(result.score).toBeNull();
    expect(result.statusText).toBe('Insufficient profile data');
    expect(result.missingKeywords).toEqual(['React', 'TypeScript']);
  });

  it('calculates a verified skill overlap from the master resume', () => {
    const result = calculateHonestMatch(makeJob(), makeResume());
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeLessThan(100);
    expect(result.matchedKeywords).toEqual(expect.arrayContaining(['React', 'TypeScript']));
    expect(result.missingKeywords).toEqual([]);
  });

  it('scores experience, summary, certifications, tools, and full-description evidence together', () => {
    const resume: MasterResume = {
      ...makeResume(),
      headline: 'Fraud Operations Analyst',
      summary: 'Experienced in financial crime investigation and transaction monitoring.',
      skills: { technical: ['SQL'], domains: ['Fraud Investigation'], tools: ['Excel'], soft: ['Attention to detail'] },
      experiences: [{
        id: 'exp-1', role: 'Fraud Analyst', company: 'Example Bank', startDate: '2020', endDate: '2024',
        location: 'Chennai', isCurrent: false,
        bullets: ['Investigated suspicious transactions and reduced fraud losses using SQL and Excel.']
      }],
      certifications: [{ id: 'cert-1', name: 'Certified Anti-Money Laundering Specialist', issuer: 'ACAMS', issueDate: '2023' }]
    };
    const role = makeJob({
      title: 'Fraud Analyst',
      skillsRequired: ['SQL', 'Excel', 'Fraud Investigation'],
      jobDescriptionRaw: 'Investigate suspicious transactions, financial crime, fraud losses, and transaction monitoring using SQL and Excel.'
    });
    const result = calculateHonestMatch(role, resume);
    expect(result.score).not.toBeNull();
    expect(result.score).toBeGreaterThan(70);
    expect(result.matchedKeywords).toEqual(expect.arrayContaining(['SQL', 'Excel', 'Fraud Investigation']));
  });

  it('returns neutral No JD when extracted requirements are absent', () => {
    const result = calculateHonestMatch(makeJob({ skillsRequired: [] }), makeResume());
    expect(result.score).toBeNull();
    expect(result.statusText).toBe('No JD');
  });

  it('returns neutral No JD when the description is missing or too short', () => {
    const result = calculateHonestMatch(makeJob({ jobDescriptionRaw: '' }), makeResume());
    expect(result.score).toBeNull();
    expect(result.statusText).toBe('No JD');
  });

  it('matches atomic tokens from compound skills without changing their displayed phrase', () => {
    const resume = {
      ...makeResume(),
      skills: { technical: ['React/TypeScript (Next.js)'], soft: [], tools: [], domains: [] }
    };
    const result = calculateHonestMatch(makeJob({
      skillsRequired: ['React', 'TypeScript', 'Next.js'],
      jobDescriptionRaw: 'Build React and TypeScript applications with Next.js.'
    }), resume);
    expect(result.matchedKeywords).toEqual(expect.arrayContaining(['React', 'TypeScript', 'Next.js']));
    expect(resume.skills.technical).toEqual(['React/TypeScript (Next.js)']);
  });


  it('flags explicit country-restricted work authorization as structured eligibility metadata', () => {
    expect(extractWorkAuthorizationEligibility('Applicants must be authorized to work in the United States.')).toMatchObject({
      countryRestricted: true,
      countries: ['United States']
    });
    expect(extractWorkAuthorizationEligibility('Applicants must be authorized to work in India.')).toMatchObject({ countryRestricted: true, countries: ['India'] });
    expect(extractWorkAuthorizationEligibility('Open to applicants worldwide.')).toBeUndefined();
  });

  it('does not expose company narrative or form boilerplate as missing qualification keywords', () => {
    const result = calculateHonestMatch(makeJob({
      skillsRequired: ['React', 'TypeScript'],
      jobDescriptionRaw: 'About the Company\\nWe are a global team that believes in innovation and collaboration.\\nApplication Form\\nEnter your name and email to apply.'
    }), makeResume());
    expect(result.matchedKeywords).toEqual(['React', 'TypeScript']);
    expect(result.missingKeywords).toEqual([]);
  });

  it('deduplicates by normalized company and title while preserving the first record', () => {
    const first = makeJob();
    const duplicate = makeJob({ id: 'duplicate', title: ' FRONTEND ENGINEER ', company: ' example co ' });
    expect(deduplicateJobs([first, duplicate])).toEqual([first]);
  });

  it('merges saved shortcuts without allowing a custom duplicate to replace a built-in', () => {
    const shortcuts = mergePortalShortcuts([
      { id: 'portal-linkedin', name: 'Replacement', searchUrlTemplate: 'https://example.com/?q={query}', isBuiltIn: false },
      { id: 'custom-board', name: 'Custom Board', searchUrlTemplate: 'https://jobs.example.com/?q={query}', isBuiltIn: false }
    ]);

    expect(shortcuts.find((item) => item.id === 'portal-linkedin')?.name).toBe('LinkedIn');
    expect(shortcuts.some((item) => item.id === 'custom-board')).toBe(true);
  });

  it('builds encoded portal search URLs and rejects unsafe templates', () => {
    expect(buildPortalShortcutUrl('https://example.com/jobs?q={query}', 'React Developer'))
      .toBe('https://example.com/jobs?q=React%20Developer');
    expect(buildPortalShortcutUrl('https://naukri.example/{query}-jobs', 'Senior React Engineer'))
      .toBe('https://naukri.example/senior-react-engineer-jobs');
    expect(buildPortalShortcutUrl('javascript:alert(1)', 'Engineer')).toBeNull();
  });

  it('accepts only HTTP and HTTPS external URLs', () => {
    expect(sanitizeExternalHttpUrl('https://example.com/job')).toBe('https://example.com/job');
    expect(sanitizeExternalHttpUrl('http://example.com/job')).toBe('http://example.com/job');
    expect(sanitizeExternalHttpUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalHttpUrl('ftp://example.com/job')).toBeNull();
    expect(sanitizeExternalHttpUrl('')).toBeNull();
  });
});
