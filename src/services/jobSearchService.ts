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
  const matches = [...text.matchAll(/\b(?:authori[sz]ed|eligible|permitted|legally entitled|have the right)\s+to\s+work\s+in\s+(?:the\s+)?(U\.?S\.?A?\.?|U\.?K\.?|UAE|[A-Z][A-Za-z]+(?:[ -][A-Z][A-Za-z]+){0,2})/gi)]
    .map(match => {
      const rawCountry = match[1].replace(/\s+(?:and|or|without|with|unless|except|where|including|on|at|for)\b.*$/i, '').replace(/[.]$/,'').trim();
      const normalized = /^(?:U\.?S\.?A?)$/i.test(rawCountry) ? 'United States'
        : /^U\.?K\.?$/i.test(rawCountry) ? 'United Kingdom'
        : rawCountry.toLowerCase() === 'uae' ? 'United Arab Emirates'
        : rawCountry;
      return { country: normalized, clause: match[0].trim() };
    })
    .filter(item => item.country && !/^(?:an?|the|environment|office|role|location|region|country|jurisdiction)$/i.test(item.country));
  if (!matches.length) return undefined;
  return { countryRestricted: true, countries: [...new Set(matches.map(item => item.country))], clause: [...new Set(matches.map(item => item.clause))].join('; ') };
}
type MatchOptions = { apiKey?: string; resumeId?: string };
type CachedEmbedding = { key: string; values: number[] };
const embeddingMemory = new Map<string, number[]>();
const embeddingInFlight = new Map<string, Promise<number[] | null>>();
const semanticPairMemory = new Map<string, { resumeVector: number[]; jobVector: number[] }>();
let embeddingDbPromise: Promise<IDBDatabase | null> | null = null;
function contentHash(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(36);
}
function openEmbeddingDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!embeddingDbPromise) embeddingDbPromise = new Promise(resolve => {
    const request = indexedDB.open('byoc-match-embedding-cache', 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('embeddings')) request.result.createObjectStore('embeddings', { keyPath: 'key' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return embeddingDbPromise;
}
async function readEmbedding(key: string): Promise<number[] | null> {
  const inMemory = embeddingMemory.get(key); if (inMemory) return inMemory;
  try {
    const db = await openEmbeddingDb(); if (!db) return null;
    return await new Promise(resolve => {
      const request = db.transaction('embeddings','readonly').objectStore('embeddings').get(key);
      request.onsuccess = () => { const values = request.result?.values; if (Array.isArray(values) && values.length === 768) { embeddingMemory.set(key, values); resolve(values); } else resolve(null); };
      request.onerror = () => resolve(null);
    });
  } catch { return null; }
}
async function writeEmbedding(key: string, values: number[]): Promise<void> {
  embeddingMemory.set(key, values);
  try { const db = await openEmbeddingDb(); if (!db) return; await new Promise<void>(resolve => { const request=db.transaction('embeddings','readwrite').objectStore('embeddings').put({key,values} satisfies CachedEmbedding); request.onsuccess=()=>resolve(); request.onerror=()=>resolve(); }); } catch { /* Memory cache still supports this session. */ }
}
async function createEmbedding(text: string, apiKey: string): Promise<number[] | null> {
  if (!apiKey.trim() || !text.trim()) return null;
  try {
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({ apiKey: apiKey.trim() });
    const response = await ai.models.embedContent({ model: 'gemini-embedding-001', contents: text.slice(0, 12000), config: { outputDimensionality: 768 } });
    const values = response.embeddings?.[0]?.values;
    return Array.isArray(values) && values.length === 768 && values.every(Number.isFinite) ? values : null;
  } catch { return null; }
}
async function getOrCreateEmbedding(key: string, text: string, apiKey: string): Promise<number[] | null> {
  const cached = await readEmbedding(key); if (cached) return cached;
  const pending = embeddingInFlight.get(key); if (pending) return pending;
  const request = (async()=>{ const values=await createEmbedding(text,apiKey); if(values)await writeEmbedding(key,values); return values; })().finally(()=>embeddingInFlight.delete(key));
  embeddingInFlight.set(key,request); return request;
}
function resumeEvidenceText(resume: MasterResume): string {
  return [resume.headline,resume.summary,resume.rawText,...(resume.skills?.technical||[]),...(resume.skills?.tools||[]),...(resume.skills?.domains||[]),...(resume.skills?.soft||[]),...(resume.experiences||[]).flatMap(item=>[item.role,item.company,...item.bullets]),...(resume.education||[]).map(item=>[item.degree,item.field,item.institution].join(' ')),...(resume.certifications||[]).map(item=>item.name)].filter(Boolean).join(' ').slice(0,12000);
}
function jobRequirementText(job: JobPosting): string { return [job.title,...(job.skillsRequired||[]),job.jobDescriptionRaw].filter(Boolean).join(' ').slice(0,12000); }
export async function prepareSemanticMatch(job: JobPosting, resume: MasterResume, options: MatchOptions = {}): Promise<boolean> {
  const apiKey=options.apiKey||''; if(!apiKey.trim()||(job.jobDescriptionRaw||'').trim().length<180||!(job.skillsRequired||[]).length)return false;
  const resumeId=options.resumeId||'active-resume';
  const resumeText=resumeEvidenceText(resume),jobText=jobRequirementText(job);
  const resumeKey='resume:'+resumeId+':'+contentHash(resumeText);
  const jobKey='job:'+job.id+':'+contentHash(jobText);
  const pairKey=resumeKey+'|'+jobKey;
  if(semanticPairMemory.has(pairKey))return true;
  const [resumeVector,jobVector]=await Promise.all([getOrCreateEmbedding(resumeKey,resumeText,apiKey),getOrCreateEmbedding(jobKey,jobText,apiKey)]);
  if(!resumeVector||!jobVector)return false;
  semanticPairMemory.set(pairKey,{resumeVector,jobVector});
  return true;
}
function cosineSimilarity(left:number[],right:number[]):number {
  let dot=0,leftNorm=0,rightNorm=0;
  for(let index=0;index<Math.min(left.length,right.length);index++){dot+=left[index]*right[index];leftNorm+=left[index]*left[index];rightNorm+=right[index]*right[index];}
  return leftNorm&&rightNorm?dot/(Math.sqrt(leftNorm)*Math.sqrt(rightNorm)):0;
}
const DOMAIN_SYNONYMS: string[][] = [
  ['aml','anti money laundering','anti-money laundering'],['kyc','know your customer'],['cdd','customer due diligence'],['edd','enhanced due diligence'],
  ['transaction monitoring','transaction surveillance'],['sanctions screening','sanctions checks'],['risk assessment','risk analysis'],
  ['power bi','powerbi'],['ab testing','a/b testing','split testing'],['etl','extract transform load']
];
function requirementSupported(requirement:string,profileText:string,profileTokens:Set<string>):boolean {
  const phrase=normalizeMatchText(requirement);
  if(profileText.includes(phrase))return true;
  const atoms=matchTokens(phrase);
  if(atoms.length&&atoms.every(atom=>profileTokens.has(atom)))return true;
  const group=DOMAIN_SYNONYMS.find(items=>items.some(item=>normalizeMatchText(item)===phrase||phrase.includes(normalizeMatchText(item))));
  return Boolean(group&&group.some(alias=>profileText.includes(normalizeMatchText(alias))));
}
export function calculateHonestMatch(job: JobPosting, masterResume: MasterResume | null, options: MatchOptions = {}): {
  score: number | null; statusText: string; matchedKeywords: string[]; missingKeywords: string[]; matchedSkills:string[]; missingSkills:string[];
  eligibility?: { countryRestricted: boolean; countries: string[]; clause: string };
} {
  const description=(job.jobDescriptionRaw||'').trim();
  const eligibility=extractWorkAuthorizationEligibility(description);
  const qualifications=[...new Set((job.skillsRequired||[]).map(skill=>skill.trim()).filter(skill=>skill.length>1&&matchTokens(normalizeMatchText(skill)).length>0))];
  if(!description||qualifications.length===0)return {score:null,statusText:'No JD',matchedKeywords:[],missingKeywords:[],matchedSkills:[],missingSkills:[],eligibility};
  if(!masterResume)return {score:null,statusText:'Insufficient profile data',matchedKeywords:[],missingKeywords:qualifications,matchedSkills:[],missingSkills:qualifications,eligibility};
  const experienceEvidence=(masterResume.experiences||[]).flatMap(exp=>[exp.role,exp.company,...(exp.bullets||[])]).join(' ');
  const profileParts=[masterResume.headline,masterResume.summary,experienceEvidence,...(masterResume.skills?.technical||[]),...(masterResume.skills?.domains||[]),...(masterResume.skills?.tools||[]),...(masterResume.skills?.soft||[]),...(masterResume.certifications||[]).map(cert=>cert.name),masterResume.rawText||''].filter(Boolean);
  const profileText=normalizeMatchText(profileParts.join(' '));
  const profileTokens=new Set(matchTokens(profileText));
  const matchedQualifications=qualifications.filter(skill=>requirementSupported(skill,profileText,profileTokens));
  const missingQualifications=qualifications.filter(skill=>!matchedQualifications.includes(skill));
  const titleTokens=[...new Set(matchTokens(normalizeMatchText(job.title)))];
  const roleEvidence=normalizeMatchText([masterResume.headline,masterResume.summary,experienceEvidence,...(masterResume.skills?.domains||[])].join(' '));
  const roleTokens=new Set(matchTokens(roleEvidence));
  const roleAlignment=titleTokens.length?titleTokens.filter(token=>roleTokens.has(token)).length/titleTokens.length:0;
  const qualificationOverlap=matchedQualifications.length/qualifications.length;
  const stageOne=Math.max(0,Math.min(100,Math.round((qualificationOverlap*0.8+roleAlignment*0.2)*100)));
  const resumeId=options.resumeId||'active-resume';
  const resumeKey='resume:'+resumeId+':'+contentHash(resumeEvidenceText(masterResume));
  const jobKey='job:'+job.id+':'+contentHash(jobRequirementText(job));
  const pair=semanticPairMemory.get(resumeKey+'|'+jobKey);
  const semantic=pair?Math.max(0,Math.min(100,Math.round(cosineSimilarity(pair.resumeVector,pair.jobVector)*100))):null;
  const score=semantic===null?stageOne:Math.round(stageOne*0.4+semantic*0.6);
  const matchedSkills=matchedQualifications.slice(0,40),missingSkills=missingQualifications.slice(0,40);
  return {score,statusText:semantic===null?score+'% Evidence Match (semantic unavailable)':score+'% Hybrid Match',matchedKeywords:matchedSkills,missingKeywords:missingSkills,matchedSkills,missingSkills,eligibility};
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
      return { ...job, fitScore: honestMatch.score, fitStatusText: honestMatch.statusText, matchedKeywords: honestMatch.matchedKeywords, missingKeywords: honestMatch.missingKeywords, eligibility: honestMatch.eligibility };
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
