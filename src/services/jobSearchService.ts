import type { JobPosting, MasterResume, JobSourcePortal, PortalShortcut } from '../types';

export interface JobSearchQueryParams {
  query?: string;
  profession?: string;
  targetRole?: string;
  skills?: string[];
  seniority?: string;
  location?: string;
  workplaceType?: 'All' | 'Remote' | 'Hybrid' | 'On-site';
  salary?: string;
  portal?: JobSourcePortal;
  page?: number;
  limit?: number;
}

export interface JobSearchResult {
  jobs: JobPosting[];
  totalFound: number;
  sourcesQueried: string[];
  locationNotice: string;
  lastUpdated: string;
}

export function sanitizeExternalHttpUrl(rawUrl?: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || trimmed === '#') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export const DEFAULT_PORTAL_SHORTCUTS: PortalShortcut[] = [
  {
    id: 'portal-glassdoor',
    name: 'Glassdoor',
    searchUrlTemplate: 'https://www.glassdoor.com/Job/jobs.htm?sc.keyword={query}',
    note: 'Shortcut only — BYOC does not fetch live Glassdoor results without an authorized API. Browse externally & paste JD below.',
    isBuiltIn: true
  },
  {
    id: 'portal-linkedin',
    name: 'LinkedIn',
    searchUrlTemplate: 'https://www.linkedin.com/jobs/search/?keywords={query}',
    note: 'External search shortcut — paste copied JD & URL into BYOC.',
    isBuiltIn: true
  },
  {
    id: 'portal-indeed',
    name: 'Indeed',
    searchUrlTemplate: 'https://www.indeed.com/jobs?q={query}',
    note: 'External search shortcut — paste copied JD & URL into BYOC.',
    isBuiltIn: true
  },
  {
    id: 'portal-naukri',
    name: 'Naukri',
    searchUrlTemplate: 'https://www.naukri.com/{query}-jobs',
    note: 'India market external shortcut — paste copied JD & URL into BYOC.',
    isBuiltIn: true
  },
  {
    id: 'portal-foundit',
    name: 'Foundit',
    searchUrlTemplate: 'https://www.foundit.in/srp/results?query={query}',
    note: 'External search shortcut — paste copied JD & URL into BYOC.',
    isBuiltIn: true
  },
  {
    id: 'portal-instahyre',
    name: 'Instahyre',
    searchUrlTemplate: 'https://www.instahyre.com/candidate/opportunities/',
    note: 'External curated board shortcut — paste copied JD & URL into BYOC.',
    isBuiltIn: true
  }
];

export function mergePortalShortcuts(saved?: PortalShortcut[]): PortalShortcut[] {
  const byId = new Map<string, PortalShortcut>();
  for (const item of DEFAULT_PORTAL_SHORTCUTS) {
    byId.set(item.id, item);
  }
  if (Array.isArray(saved)) {
    for (const item of saved) {
      if (item && item.id && item.name && sanitizeExternalHttpUrl(item.searchUrlTemplate.replace('{query}', 'engineer'))) {
        const existing = byId.get(item.id);
        if (!existing || !existing.isBuiltIn || item.isBuiltIn) {
          byId.set(item.id, item);
        }
      }
    }
  }
  return Array.from(byId.values());
}

export function buildPortalShortcutUrl(template: string, query?: string): string | null {
  const cleanQuery = (query || '').trim() || 'software engineer';
  const usesSlug = /\/\{query\}-jobs/i.test(template);
  const replacement = usesSlug
    ? encodeURIComponent(cleanQuery.toLowerCase().replace(/\s+/g, '-'))
    : encodeURIComponent(cleanQuery);
  const hydrated = template.includes('{query}')
    ? template.replace(/\{query\}/g, replacement)
    : template;
  return sanitizeExternalHttpUrl(hydrated);
}

/**
 * Deduplicates job postings based on composite signature (normalized company + title)
 */
export function deduplicateJobs(jobs: JobPosting[]): JobPosting[] {
  const seenSignatures = new Set<string>();
  const uniqueList: JobPosting[] = [];

  for (const job of jobs) {
    const signature = `${(job.company || '').trim().toLowerCase()}::${(job.title || '').trim().toLowerCase()}`;
    if (!seenSignatures.has(signature)) {
      seenSignatures.add(signature);
      uniqueList.push(job);
    }
  }

  return uniqueList;
}

/**
 * Calculates authentic match score strictly from verifiable profile facts vs job criteria.
 * Returns null only when the master resume is unavailable; sparse profiles score conservatively.
 */
const MATCH_STOP_WORDS = new Set(['the','and','for','with','from','that','this','you','your','our','are','will','have','has','been','being','into','about','their','they','them','who','what','when','where','while','which','must','should','can','able','ability','years','year','work','working','role','team','job','position','experience','responsibilities','requirements','preferred','required','including','such','across','using','use','all','any','more','other','also','not','but','per','etc']);
function matchTokens(value: string): string[] {
  return value.toLocaleLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}+#.-]{1,}/gu)?.filter(token => token.length > 1 && !MATCH_STOP_WORDS.has(token)) || [];
}
function normalizeMatchText(value: string): string {
  return value.toLocaleLowerCase().replace(/[()\[\]{}]/g, ' ').replace(/[\/|]/g, ' ').replace(/[^\p{L}\p{N}+#.-]+/gu, ' ').replace(/\s+/g, ' ').trim();
}
export function extractWorkAuthorizationEligibility(description: string): { countryRestricted: boolean; countries: string[]; clause: string } | undefined {
  const text = description || '';
  const patterns: Array<{ country: string; pattern: RegExp }> = [
    { country: 'United States', pattern: /\\b(?:authori[sz]ed|eligible|permitted)\\s+to\\s+work\\s+in\\s+(?:the\\s+)?(?:United States|U\\.?S\\.?A?)(?:\\b|$)/i },
    { country: 'Canada', pattern: /\\b(?:authori[sz]ed|eligible|permitted)\\s+to\\s+work\\s+in\\s+Canada\\b/i },
    { country: 'United Kingdom', pattern: /\\b(?:authori[sz]ed|eligible|permitted)\\s+to\\s+work\\s+in\\s+(?:the\\s+)?United Kingdom\\b/i },
    { country: 'Singapore', pattern: /\\b(?:authori[sz]ed|eligible|permitted)\\s+to\\s+work\\s+in\\s+Singapore\\b/i },
    { country: 'Germany', pattern: /\\b(?:authori[sz]ed|eligible|permitted)\\s+to\\s+work\\s+in\\s+Germany\\b/i },
    { country: 'Australia', pattern: /\\b(?:authori[sz]ed|eligible|permitted)\\s+to\\s+work\\s+in\\s+Australia\\b/i }
  ];
  const matches = patterns.flatMap(item => {
    const match = item.pattern.exec(text);
    return match ? [{ country: item.country, clause: match[0] }] : [];
  });
  if (!matches.length) return undefined;
  return { countryRestricted: true, countries: [...new Set(matches.map(item => item.country))], clause: matches.map(item => item.clause).join('; ') };
}

export function calculateHonestMatch(
  job: JobPosting,
  masterResume: MasterResume | null
): {
  score: number | null;
  statusText: string;
  matchedKeywords: string[];
  missingKeywords: string[];
  eligibility?: { countryRestricted: boolean; countries: string[]; clause: string };
} {
  const eligibility = extractWorkAuthorizationEligibility(job.jobDescriptionRaw || '');
  const qualifications = [...new Set((job.skillsRequired || [])
    .map(skill => skill.trim())
    .filter(skill => skill.length > 1 && matchTokens(normalizeMatchText(skill)).length > 0))];
  if (!masterResume) {
    return { score: null, statusText: 'Insufficient profile data', matchedKeywords: [], missingKeywords: qualifications, eligibility };
  }
  const experienceEvidence = (masterResume.experiences || []).flatMap(exp => [exp.role, exp.company, ...(exp.bullets || [])]).join(' ');
  const profileParts = [
    masterResume.headline, masterResume.summary, experienceEvidence,
    ...(masterResume.skills?.technical || []), ...(masterResume.skills?.domains || []),
    ...(masterResume.skills?.tools || []), ...(masterResume.skills?.soft || []),
    ...(masterResume.certifications || []).map(cert => cert.name), masterResume.rawText || ''
  ].filter(Boolean);
  const profileText = normalizeMatchText(profileParts.join(' '));
  const profileTokens = new Set(matchTokens(profileText));
  const titleTokens = [...new Set(matchTokens(normalizeMatchText(job.title)))];
  const roleEvidence = normalizeMatchText([masterResume.headline, masterResume.summary, experienceEvidence, ...(masterResume.skills?.domains || [])].join(' '));
  const roleEvidenceTokens = new Set(matchTokens(roleEvidence));
  const roleAlignment = titleTokens.length ? titleTokens.filter(token => roleEvidenceTokens.has(token)).length / titleTokens.length : 0;
  const matchedQualifications = qualifications.filter(skill => {
    const phrase = normalizeMatchText(skill);
    const atoms = matchTokens(phrase);
    return Boolean(phrase) && (profileText.includes(phrase) || (atoms.length > 0 && atoms.every(atom => profileTokens.has(atom))));
  });
  const missingQualifications = qualifications.filter(skill => !matchedQualifications.includes(skill));
  const qualificationOverlap = qualifications.length ? matchedQualifications.length / qualifications.length : null;
  const scoreRatio = qualificationOverlap === null ? roleAlignment : qualificationOverlap * 0.75 + roleAlignment * 0.25;
  const score = Math.max(0, Math.min(100, Math.round(scoreRatio * 100)));
  return { score, statusText: score + '% Full-profile Match', matchedKeywords: matchedQualifications.slice(0, 40), missingKeywords: missingQualifications.slice(0, 40), eligibility };
}
export function buildLocationScopeNotice(location?: string): string {
  const cleanLocation = (location || '').trim();
  return cleanLocation
    ? `Preferred location: ${cleanLocation}. Matching city roles appear first, followed by India-wide and remote opportunities.`
    : 'Showing matching employer-board opportunities across India and remote locations.';
}

/**
 * Local-only job search coordinator. It scores and filters positions already stored in the user's workspace.
 */
export class LiveJobSearchEngine {
  async executeLiveSearch(
    params: JobSearchQueryParams,
    masterResume: MasterResume | null,
    existingJobs: JobPosting[] = []
  ): Promise<JobSearchResult> {
    const normalizedParams: JobSearchQueryParams = {
      ...params,
      query: params.query?.trim() || undefined,
      location: params.location?.trim() || undefined
    };

    const scoredJobs = deduplicateJobs(existingJobs).map((job) => {
      const honestMatch = calculateHonestMatch(job, masterResume);
      return { ...job, fitScore: honestMatch.score, fitStatusText: honestMatch.statusText, matchedKeywords: honestMatch.matchedKeywords, missingKeywords: honestMatch.missingKeywords };
    });

    const query = (normalizedParams.query || '').toLowerCase();
    const location = (normalizedParams.location || '').toLowerCase();
    const filtered = scoredJobs.filter((job) => {
      if (query) {
        const matchesQuery =
          job.title.toLowerCase().includes(query) ||
          job.company.toLowerCase().includes(query) ||
          job.location.toLowerCase().includes(query) ||
          (job.skillsRequired || []).some((skill) => skill.toLowerCase().includes(query)) ||
          (job.jobDescriptionRaw || '').toLowerCase().includes(query);
        if (!matchesQuery) return false;
      }

      if (location && !job.location.toLowerCase().includes(location)) return false;

      if (normalizedParams.workplaceType && normalizedParams.workplaceType !== 'All') {
        if (job.workplaceType.toLowerCase() !== normalizedParams.workplaceType.toLowerCase()) return false;
      }

      if (normalizedParams.portal && normalizedParams.portal !== 'All' && normalizedParams.portal !== 'User Import') {
        const portal = normalizedParams.portal.toLowerCase();
        const matchesPortal =
          (job.source || '').toLowerCase().includes(portal) ||
          (job.url || '').toLowerCase().includes(portal);
        if (!matchesPortal) return false;
      }

      return true;
    });

    filtered.sort((a, b) => (b.fitScore ?? -1) - (a.fitScore ?? -1));

    return {
      jobs: filtered,
      totalFound: filtered.length,
      sourcesQueried: ['Local Stored Positions (User Import)'],
      locationNotice: buildLocationScopeNotice(normalizedParams.location),
      lastUpdated: new Date().toISOString()
    };
  }
}



export const jobSearchEngine = new LiveJobSearchEngine();
