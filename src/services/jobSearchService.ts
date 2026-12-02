import type { JobPosting, MasterResume, JobSourcePortal, PortalShortcut } from '../types';
import { importJobFromUrl } from './jobUrlImporter';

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
 * Returns null if master resume is missing or profile data is insufficient.
 */
const MATCH_STOP_WORDS = new Set(['the','and','for','with','from','that','this','you','your','our','are','will','have','has','been','being','into','about','their','they','them','who','what','when','where','while','which','must','should','can','able','ability','years','year','work','working','role','team','job','position','experience','responsibilities','requirements','preferred','required','including','such','across','using','use','all','any','more','other','also','not','but','per','etc']);
function matchTokens(value: string): string[] {
  return value.toLocaleLowerCase().match(/[\\p{L}\\p{N}][\\p{L}\\p{N}+#.-]{1,}/gu)?.filter(token => token.length > 1 && !MATCH_STOP_WORDS.has(token)) || [];
}
function normalizeMatchText(value: string): string {
  return value.toLocaleLowerCase().replace(/[()\\[\\]{}]/g, ' ').replace(/[\\/|]/g, ' ').replace(/[^\\p{L}\\p{N}+#.-]+/gu, ' ').replace(/\\s+/g, ' ').trim();
}
export function calculateHonestMatch(
  job: JobPosting,
  masterResume: MasterResume | null
): {
  score: number | null;
  statusText: string;
  matchedKeywords: string[];
  missingKeywords: string[];
} {
  if (!masterResume || (!masterResume.rawText && !(masterResume.experiences || []).length && !masterResume.summary && !masterResume.headline)) {
    return { score: null, statusText: 'Insufficient profile data', matchedKeywords: [], missingKeywords: job.skillsRequired || [] };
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
  const fullJobText = [job.title, ...(job.skillsRequired || []), job.jobDescriptionRaw || ''].join(' ');
  const jobTokens = [...new Set(matchTokens(normalizeMatchText(fullJobText)))];
  const evidenceOverlap = jobTokens.length ? jobTokens.filter(token => profileTokens.has(token)).length / jobTokens.length : 0;

  const titleTokens = [...new Set(matchTokens(normalizeMatchText(job.title)))];
  const roleEvidence = normalizeMatchText([masterResume.headline, masterResume.summary, experienceEvidence, ...(masterResume.skills?.domains || [])].join(' '));
  const roleEvidenceTokens = new Set(matchTokens(roleEvidence));
  const roleAlignment = titleTokens.length ? titleTokens.filter(token => roleEvidenceTokens.has(token)).length / titleTokens.length : 0;

  const qualifications = [...new Set((job.skillsRequired || []).map(skill => skill.trim()).filter(Boolean))];
  const matchedQualifications = qualifications.filter(skill => {
    const phrase = normalizeMatchText(skill);
    if (!phrase) return false;
    const atoms = matchTokens(phrase);
    return profileText.includes(phrase) || (atoms.length > 0 && atoms.every(atom => profileTokens.has(atom)));
  });
  const missingQualifications = qualifications.filter(skill => !matchedQualifications.includes(skill));
  const qualificationOverlap = qualifications.length ? matchedQualifications.length / qualifications.length : null;

  const scoreRatio = qualificationOverlap === null
    ? evidenceOverlap * (2 / 3) + roleAlignment * (1 / 3)
    : evidenceOverlap * 0.5 + roleAlignment * 0.25 + qualificationOverlap * 0.25;
  const score = Math.max(0, Math.min(100, Math.round(scoreRatio * 100)));
  const matchedKeywords = [...new Set([...matchedQualifications, ...jobTokens.filter(token => profileTokens.has(token))])].slice(0, 40);
  const missingKeywords = [...new Set([...missingQualifications, ...jobTokens.filter(token => !profileTokens.has(token))])].slice(0, 40);
  return { score, statusText: score + '% Full-profile Match', matchedKeywords, missingKeywords };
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


export interface ExtractedJobDetails { title:string;company:string;location:string;workplaceType:JobPosting['workplaceType'];skillsRequired:string[];jobDescriptionRaw:string; }
const urlImportCache=new Map<string,JobPosting>();
const SKILL_KEYWORDS=['JavaScript','TypeScript','Python','Java','SQL','Excel','Communication','Sales','Customer Service','Accounting','Nursing','Project Management','Logistics','Marketing','Leadership','React','Node.js','AWS','Healthcare','Teaching','Risk Management','Fraud Detection','Compliance','Human Resources','Recruiting','Operations','Customer Support','Quality Assurance','Data Analysis','Power BI','Tableau','SAP','CRM','Microsoft Office','Financial Analysis','Audit','Documentation','Research','Scheduling','Inventory','Procurement','Cybersecurity','Cloud','Linux','Git'];
export function parseJobPageMarkdown(markdown:string):ExtractedJobDetails|null {
 const cleanLine=(s:string)=>s.replace(/^[-*>]+\s*/,'').replace(/\*\*/g,'').trim();
 const lines=markdown.split(/\r?\n/).map(cleanLine).filter(Boolean);
 const normalized=lines.join(' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
 if(normalized.length<250||(/sign in|login required|captcha|access denied|verify you are human/i.test(normalized)&&normalized.length<1800))return null;
 const labeled=(patterns:RegExp[])=>lines.find(line=>patterns.some(pattern=>pattern.test(line)));
 const titleMetadata=labeled([/^title\s*:/i,/^job title\s*:/i,/^position title\s*:/i]);
 const heading=markdown.split(/\r?\n/).find(line=>/^\s{0,3}#{1,3}\s+/.test(line));
 const titleLine=titleMetadata||heading;
 const title=titleLine?.replace(/^\s{0,3}#{1,3}\s*/,'').replace(/^(title|job title|position title)\s*[:|-]\s*/i,'').trim()||'Job Listing';
 const companyLine=labeled([/^company\s*:/i,/^employer\s*:/i,/^company name\s*:/i]);
 const company=companyLine?.replace(/^[^:]+:/,'').trim()||'Company not listed';
 const locationLine=labeled([/^location\s*:/i,/^job location\s*:/i,/^based in\s*:/i]);
 const location=locationLine?.replace(/^[^:]+:/,'').trim()||'Location unspecified';
 const workplaceType=/\bremote\b/i.test(normalized)?'Remote':/\bhybrid\b/i.test(normalized)?'Hybrid':/\bon.site|in.office|onsite\b/i.test(normalized)?'On-site':'Unspecified';
 const skills=SKILL_KEYWORDS.filter(k=>normalized.toLowerCase().includes(k.toLowerCase()));
 const description=markdown.replace(/\n{3,}/g,'\n\n').trim();
 return {title,company,location,workplaceType,skillsRequired:skills,jobDescriptionRaw:description};
}

export async function fetchAndExtractJobFromUrl(jobUrl:string,_geminiApiKey?:string):Promise<JobPosting> {
 const clean=sanitizeExternalHttpUrl(jobUrl);
 if(!clean)throw new Error('Please enter a valid HTTP(S) job listing URL.');
 const cached=urlImportCache.get(clean);if(cached)return {...cached};
 const job=await importJobFromUrl(clean);
 urlImportCache.set(clean,job);return job;
}

export const jobSearchEngine = new LiveJobSearchEngine();
