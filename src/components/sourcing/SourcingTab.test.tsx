import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SourcingTab } from './SourcingTab';

const { job, hydrateMultiAtsJobDescription, setJobs } = vi.hoisted(() => ({
  job: {
    id: 'job-1',
    title: 'Frontend Engineer',
    company: 'Example Co',
    location: 'Chennai, India',
    workplaceType: 'Remote' as const,
    salary: 'Not disclosed',
    postedDate: 'Today',
    jobDescriptionRaw: 'Requirements:\n- TypeScript\nResponsibilities:\n- Build accessible interfaces',
    url: 'https://careers.example.com/jobs/frontend-engineer',
    source: 'Manual',
    skillsRequired: ['TypeScript'],
    fitScore: null,
    matchedKeywords: [],
    missingKeywords: [],
    experienceLevel: 'Mid' as const
  },
  hydrateMultiAtsJobDescription: vi.fn(),
  setJobs: vi.fn()
}));

vi.mock('../../i18n/indianLanguages', () => ({
  useIndianLanguage: () => ({ t: (value: string) => value })
}));

vi.mock('../../store/useWizardStore', () => ({
  useWizardStore: Object.assign(
    vi.fn(() => ({
      jobs: [job],
      isAuthenticated: true,
      applications: [],
      applyForJob: vi.fn(),
      updateApplicationStatus: vi.fn(),
      setJobs,
      selectedJobId: null,
      setSelectedJobId: vi.fn(),
      masterResume: null,
      savedResumeProfiles: [],
      activeResumeId: 'resume-1',
      geminiApiKey: '',
      hasMasterResume: () => false,
      setActiveTab: vi.fn(),
      addJob: vi.fn(),
      checkRejectionCollision: () => ({ isCollision: false, pastRecord: null }),
      isJobPreviouslyTracked: () => false,
      candidatePreferences: { preferredLocations: [], portalShortcuts: [], customCareerBoardUrls: [] },
      setCandidatePreferences: vi.fn(),
      addPortalShortcut: vi.fn(),
      removePortalShortcut: vi.fn(),
      updateJobUrl: vi.fn(),
      setTailoringJob: vi.fn(),
      addToast: vi.fn()
    })),
    { getState: () => ({ jobs: [job], activeResumeId: 'resume-1', isAuthenticated: true }) }
  )
}));

vi.mock('../../services/jobSearchService', () => ({
  calculateHonestMatch: () => ({
    score: null,
    statusText: 'No JD',
    matchedKeywords: [],
    missingKeywords: [],
    matchedSkills: [],
    missingSkills: [],
    eligibility: null,
    fitSummary: ''
  }),
  prepareSemanticMatch: vi.fn(),
  sanitizeExternalHttpUrl: (value: string) => /^https:\/\//.test(value) ? value : null,
  mergePortalShortcuts: () => [],
  buildPortalShortcutUrl: vi.fn()
}));

vi.mock('../../services/roleSuggestions', () => ({ getOccupationSuggestions: () => [] }));
vi.mock('../../services/citySuggestions', () => ({ getCitySuggestions: () => [] }));
vi.mock('../../services/jobUrlImporter', () => ({
  importJobFromUrl: vi.fn(),
  parsePastedJobDescription: vi.fn(),
  cleanJobDescriptionHtml: (value: string) => value,
  structureJobDescription: vi.fn()
}));
vi.mock('../../services/multiAtsJobService', () => ({
  searchMultiAtsJobs: vi.fn(),
  rankAtsJobs: (jobs: unknown[]) => jobs,
  hydrateMultiAtsJobDescription,
  expandOccupationSearchTermsLocally: () => [],
  parseCustomAtsBoardUrl: vi.fn(),
  MULTI_ATS_BOARD_COUNT: 0
}));
vi.mock('../../utils/matchWarning', () => ({ getMatchWarningMessage: () => null }));

describe('SourcingTab structured job details', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let releaseHydration!: (value: typeof job) => void;

  beforeEach(() => {
    vi.clearAllMocks();
    hydrateMultiAtsJobDescription.mockImplementation(() => new Promise(resolve => {
      releaseHydration = resolve as (value: typeof job) => void;
    }));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<SourcingTab />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('expands immediately while hydration is pending and shows structured sections and source links', async () => {
    const button = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find(element => element.textContent?.includes('See Details'));
    expect(button).toBeDefined();

    await act(async () => {
      button!.click();
    });

    expect(container.textContent).toContain('Must-Have Requirements');
    expect(container.textContent).toContain('Core Responsibilities');
    expect(Array.from(container.querySelectorAll('a')).some(link => link.textContent?.includes('Verify on Original Site'))).toBe(true);
    expect(Array.from(container.querySelectorAll('a')).some(link => link.textContent?.includes('Apply on Company Site'))).toBe(true);
    expect(hydrateMultiAtsJobDescription).toHaveBeenCalledTimes(1);

    await act(async () => {
      releaseHydration({ ...job, jobDescriptionRaw: 'A fully hydrated job description that is longer than one hundred and eighty characters. '.repeat(3) });
    });
  });
});
