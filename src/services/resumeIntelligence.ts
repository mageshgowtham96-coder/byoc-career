import type { MasterResume } from '../types';
import type {
  BulletImpactCalibrationItem, CausalityBullet, ClaimVerificationPromptItem, ConsistencyIssueItem,
  DimensionAgencyTier, DimensionRecencyTier, ExternalArtifactItem, IntegratedSkillClusterItem, OwnershipTier, ParsedCredentialItem,
  RecencyTier, RecruiterObjection, ResumeDimensions24, ResumeIntelligenceProfile, RewritePriorityQueueItem,
  RoleQualityBreakdownItem, RoleTransitionDeltaItem, VerifiedSkill, VerifiedSkillDetailedItem
} from '../types/resumeIntelligence';

export const RESUME_INTELLIGENCE_DB_NAME = 'byoc_resume_intelligence_db';
export const RESUME_INTELLIGENCE_STORE_NAME = 'resume_intelligence_profiles';
const DB_VERSION = 1;
const OWNERSHIP_VERBS = /\b(architected|built|designed|automated|spearheaded|launched|established|engineered|led|transformed|rescued|created|implemented|owned)\b/i;
const PASSIVE_FRAMING = /\b(assisted|helped|participated|shadowed|observed|responsible for|tasked with|involved in)\b/i;
const QUANTIFIED_METRIC = /\d+%|[$₹€£]\s*\d+|\d+x|\d+\s*(?:hours|hrs|days|weeks|users|clients|records|cases|tickets|team|members)\b/i;
const ACTION_VERBS = OWNERSHIP_VERBS;
const FLUFF_PHRASES = ['hardworking', 'team player', 'results-driven', 'detail-oriented', 'self-motivated', 'go-getter', 'dynamic professional', 'passionate'] as const;

interface StoredProfile {
  key: string;
  profile: ResumeIntelligenceProfile;
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(RESUME_INTELLIGENCE_DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RESUME_INTELLIGENCE_STORE_NAME)) {
        db.createObjectStore(RESUME_INTELLIGENCE_STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open resume intelligence storage'));
    request.onblocked = () => reject(new Error('Resume intelligence storage upgrade is blocked'));
  });
}

export async function getCachedResumeIntelligence(resumeId: string, contentHash: string): Promise<ResumeIntelligenceProfile | null> {
  let db: IDBDatabase | undefined;
  try {
    db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const request = db!.transaction(RESUME_INTELLIGENCE_STORE_NAME, 'readonly').objectStore(RESUME_INTELLIGENCE_STORE_NAME).get('dim24_v1:' + resumeId + ':' + contentHash);
      request.onsuccess = () => {
        const profile = (request.result as StoredProfile | undefined)?.profile;
        if (!profile || !profile.dimensions || profile.verifiedDimensionCount !== 24) { resolve(null); return; }
        try { assertAll24DimensionsPresent(profile); resolve(profile); } catch { resolve(null); }
      };
      request.onerror = () => reject(request.error || new Error('Resume intelligence cache read failed'));
    });
  } catch { return null; } finally { db?.close(); }
}

let cacheGeneration = 0;

export async function cacheResumeIntelligence(
  profile: ResumeIntelligenceProfile,
  expectedGeneration: number = cacheGeneration
): Promise<void> {
  if (expectedGeneration !== cacheGeneration) return;
  assertAll24DimensionsPresent(profile);
  const key = 'dim24_v1:' + profile.resumeId + ':' + profile.contentHash;
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      if (expectedGeneration !== cacheGeneration) {
        resolve();
        return;
      }
      const request = db.transaction(RESUME_INTELLIGENCE_STORE_NAME, 'readwrite')
        .objectStore(RESUME_INTELLIGENCE_STORE_NAME).put({ key, profile } satisfies StoredProfile);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error || new Error('Resume intelligence cache write failed'));
    });
  } finally {
    db.close();
  }
}

export function createResumeId(resume: MasterResume): string {
  let hash = 2166136261;
  const source = JSON.stringify({
    rawText: resume.rawText || '',
    contactInfo: resume.contactInfo || null,
    headline: resume.headline || '',
    summary: resume.summary || '',
    skills: resume.skills || null,
    experiences: Array.isArray(resume.experiences) ? resume.experiences : [],
    education: Array.isArray(resume.education) ? resume.education : [],
    projects: Array.isArray(resume.projects) ? resume.projects : [],
    certifications: Array.isArray(resume.certifications) ? resume.certifications : []
  });
  for (let index = 0; index < source.length; index += 1) hash = Math.imul(hash ^ source.charCodeAt(index), 16777619);
  return 'resume-' + (hash >>> 0).toString(36);
}

export function createResumeContentHash(resume: MasterResume): string {
  const source = JSON.stringify(resume);
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) hash = Math.imul(hash ^ source.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

interface ParsedYearMonth {
  year: number;
  month: number;
}

interface ValidatedExperienceInterval {
  startIndex: number;
  endIndex: number;
  months: number;
  dated: boolean;
  endDateRaw: string;
}

const MONTH_TOKEN_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
};

function parseBoundDateParts(raw: string | undefined, bound: 'start' | 'end'): ParsedYearMonth | null {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return null;

  const isoMatch = text.match(/^(\d{4})[-/](\d{1,2})$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    if (year >= 1950 && year <= 2100 && month >= 1 && month <= 12) return { year, month };
    return null;
  }

  const monthYearMatch = text.match(/^([A-Za-z]{3,9})[.,]?\s+(\d{4})$/);
  if (monthYearMatch) {
    const month = MONTH_TOKEN_MAP[monthYearMatch[1].toLowerCase()];
    const year = Number(monthYearMatch[2]);
    if (month && year >= 1950 && year <= 2100) return { year, month };
    return null;
  }

  const slashMonthYearMatch = text.match(/^(\d{1,2})\/(\d{4})$/);
  if (slashMonthYearMatch) {
    const month = Number(slashMonthYearMatch[1]);
    const year = Number(slashMonthYearMatch[2]);
    if (month >= 1 && month <= 12 && year >= 1950 && year <= 2100) return { year, month };
    return null;
  }

  const yearOnlyMatch = text.match(/^(\d{4})$/);
  if (yearOnlyMatch) {
    const year = Number(yearOnlyMatch[1]);
    if (year >= 1950 && year <= 2100) return { year, month: bound === 'start' ? 1 : 12 };
    return null;
  }

  return null;
}

function resolveExperienceInterval(
  startDateRaw: string | undefined,
  endDateRaw: string | undefined,
  now: Date = new Date()
): ValidatedExperienceInterval {
  const startText = typeof startDateRaw === 'string' ? startDateRaw.trim() : '';
  const endText = typeof endDateRaw === 'string' ? endDateRaw.trim() : '';
  if (!startText || !endText) {
    return { startIndex: 0, endIndex: 0, months: 0, dated: false, endDateRaw: endText };
  }

  const startParts = parseBoundDateParts(startText, 'start');
  if (!startParts) {
    return { startIndex: 0, endIndex: 0, months: 0, dated: false, endDateRaw: endText };
  }

  const isExplicitPresent = /^(?:present|current|now|ongoing|till\s+date|to\s+date)$/i.test(endText);
  const endParts = isExplicitPresent
    ? { year: now.getFullYear(), month: now.getMonth() + 1 }
    : parseBoundDateParts(endText, 'end');
  if (!endParts) {
    return { startIndex: 0, endIndex: 0, months: 0, dated: false, endDateRaw: endText };
  }

  const startIndex = startParts.year * 12 + startParts.month - 1;
  const endIndex = endParts.year * 12 + endParts.month - 1;
  if (endIndex < startIndex) {
    return { startIndex: 0, endIndex: 0, months: 0, dated: false, endDateRaw: endText };
  }

  return { startIndex, endIndex, months: endIndex - startIndex + 1, dated: true, endDateRaw: endText };
}

type RoleDates = ValidatedExperienceInterval & { sy: number; sm: number; ey: number; em: number };

function buildMergedExperienceIntervals(
  experiences: Array<MasterResume['experiences'][number]>,
  now: Date = new Date()
): Array<{ role: MasterResume['experiences'][number]; d: RoleDates }> {
  return experiences.flatMap(role => {
    if (!role || typeof role !== 'object') return [];
    const interval = resolveExperienceInterval(
      typeof role.startDate === 'string' ? role.startDate : '',
      typeof role.endDate === 'string' ? role.endDate : '',
      now
    );
    return [{
      role,
      d: {
        ...interval,        sy: interval.dated ? Math.floor(interval.startIndex / 12) : 0,        sm: interval.dated ? interval.startIndex % 12 + 1 : 0,        ey: interval.dated ? Math.floor(interval.endIndex / 12) : 0,
        em: interval.dated ? interval.endIndex % 12 + 1 : 0
      }
    }];
  });
}

function computeMergedMonths(intervals: Array<ValidatedExperienceInterval>): number {
  const datedSorted = intervals
    .filter(item => item.dated && item.months > 0)
    .map(item => ({ start: item.startIndex, end: item.endIndex }))
    .sort((left, right) => left.start - right.start || left.end - right.end);
  if (!datedSorted.length) return 0;

  const merged: Array<{ start: number; end: number }> = [{ ...datedSorted[0] }];
  for (let index = 1; index < datedSorted.length; index += 1) {
    const current = datedSorted[index];
    const previous = merged[merged.length - 1];
    if (current.start <= previous.end + 1) previous.end = Math.max(previous.end, current.end);
    else merged.push({ ...current });
  }
  return merged.reduce((sum, span) => sum + span.end - span.start + 1, 0);
}

export function calculateNonOverlappingExperienceYears(resume: MasterResume): number {
  const experiences = Array.isArray(resume?.experiences)
    ? resume.experiences
    : new Array<MasterResume['experiences'][number]>();
  const intervals = buildMergedExperienceIntervals(experiences).map(item => item.d);
  const mergedMonths = computeMergedMonths(intervals);
  const mergedYears = Math.round((mergedMonths / 12) * 10) / 10;
  return mergedYears;
}

function getRecencyTier(experience: MasterResume['experiences'][number]): RecencyTier {
  if (experience.isCurrent || /^(?:present|current|now|ongoing|till\s+date|to\s+date)$/i.test(experience.endDate.trim())) return 'current_role';
  const end = parseBoundDateParts(experience.endDate, 'end');
  const endIndex = end ? end.year * 12 + end.month - 1 : null;
  const now = new Date();
  const cutoff = (now.getFullYear() - 3) * 12 + now.getMonth();
  return endIndex !== null && endIndex >= cutoff ? 'recent_3yr' : 'older';
}

export function classifyOwnership(text: string): OwnershipTier {
  if (OWNERSHIP_VERBS.test(text)) return 'owner_builder';
  if (PASSIVE_FRAMING.test(text)) return 'passive_participant';
  return 'contributor_executor';
}

export function hasQuantifiedMetric(text: string): boolean {
  return QUANTIFIED_METRIC.test(text);
}

function extractMetric(text: string): string | null {
  const match = text.match(QUANTIFIED_METRIC);
  return match?.[0] || null;
}

export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function allSkills(resume: MasterResume): string[] {
  return Array.from(new Set([
    ...resume.skills.technical, ...resume.skills.soft, ...resume.skills.tools, ...resume.skills.domains
  ].map(skill => skill.trim()).filter(Boolean)));
}

function buildCausality(resume: MasterResume, proposed: unknown): CausalityBullet[] {
  const suggestions = Array.isArray(proposed) ? proposed : [];
  return resume.experiences.flatMap((experience, experienceIndex) =>
    experience.bullets.map((originalText, bulletIndex) => {
      const bulletId = (experience.id || String(experienceIndex + 1)) + ':' + String(bulletIndex + 1);
      const suggestion = suggestions.find(item => item && typeof item === 'object' &&
        ((item as Record<string, unknown>).bulletId === bulletId ||
          (item as Record<string, unknown>).originalText === originalText)) as Record<string, unknown> | undefined;
      return {
        bulletId,
        originalText,
        roleTitle: experience.role,
        recencyTier: getRecencyTier(experience),
        problemBottleneck: typeof suggestion?.problemBottleneck === 'string' ? suggestion.problemBottleneck : '',
        mechanismAction: typeof suggestion?.mechanismAction === 'string' ? suggestion.mechanismAction : originalText,
        measurableDelta: extractMetric(originalText) ?? (typeof suggestion?.measurableDelta === 'string' ? suggestion.measurableDelta : null),
        hasQuantifiedMetric: hasQuantifiedMetric(originalText),
        ownershipTier: classifyOwnership(originalText)
      };
    })
  );
}

function buildVerifiedSkills(resume: MasterResume, bullets: CausalityBullet[]): VerifiedSkill[] {
  return allSkills(resume).map(skill => {
    const supporting = bullets.filter(bullet => matchesSkillBoundary(bullet.originalText, skill));
    const supportingBulletIds = supporting.map(bullet => bullet.bulletId);
    const recencyTier: RecencyTier = supporting.some(item => item.recencyTier === 'current_role')
      ? 'current_role'
      : supporting.some(item => item.recencyTier === 'recent_3yr') ? 'recent_3yr' : 'older';
    const status = supporting.length > 0 ? 'proven' : 'claimed_only';
    const evidenceScore = status === 'claimed_only' ? 25 : Math.min(100,
      50 + supportingBulletIds.length * 15 + (recencyTier === 'current_role' ? 20 : recencyTier === 'recent_3yr' ? 10 : 0));
    return { skill, status, supportingBulletIds, recencyTier, evidenceScore };
  });
}


export function seniorityRank(title:string):number {
 const lower=title.toLowerCase();
 if(/\b(chief|ceo|cto|cfo|coo|cio|ciso|vp|vice president|svp|evp|head of|director)\b/.test(lower))return 5;
 if(/\b(principal|staff|architect|distinguished|fellow|group manager)\b/.test(lower))return 4;
 if(/\b(senior|sr\.?|lead|manager|supervisor|team lead)\b/.test(lower))return 3;
 if(/\b(analyst|engineer|developer|specialist|consultant|coordinator|officer|associate)\b/.test(lower))return 2;
 if(/\b(intern|trainee|apprentice|junior|jr\.?|assistant|entry)\b/.test(lower))return 1; return 2;
}
export function rankToSeniorityLabel(rank:number):string {
 if(rank>=5)return 'Executive / Director'; if(rank===4)return 'Principal / Staff'; if(rank===3)return 'Senior / Manager'; if(rank===2)return 'Mid-Level / Individual Contributor'; return 'Entry / Junior';
}
export function skillOverlapRatio(a:Array<string>,b:Array<string>):number {
 const A=new Set(a.map(s=>s.trim().toLowerCase()).filter(Boolean)),B=new Set(b.map(s=>s.trim().toLowerCase()).filter(Boolean));
 if(!A.size||!B.size)return 0; let n=0; A.forEach(x=>{if(B.has(x))n++;}); return Number((n/Math.min(A.size,B.size)).toFixed(2));
}
export function jaccardTokenSimilarity(a:string,b:string):number {
 const A=new Set(a.toLowerCase().split(/[^a-z0-9]+/).filter(t=>t.length>2)),B=new Set(b.toLowerCase().split(/[^a-z0-9]+/).filter(t=>t.length>2));
 if(!A.size||!B.size)return 0; let n=0; A.forEach(t=>{if(B.has(t))n++;}); const u=A.size+B.size-n; return u?Number((n/u).toFixed(2)):0;
}
export function uniqueRegexMatches(text:string,regex:RegExp):Array<string> {
 const flags=regex.flags.includes('g')?regex.flags:regex.flags+'g', r=new RegExp(regex.source,flags), found=new Set<string>();
 let m:RegExpExecArray|null=r.exec(text);
 while(m!==null){const v=typeof m.at(0)==='string'?String(m.at(0)).trim():'';if(v)found.add(v);if(m.index===r.lastIndex)r.lastIndex++;m=r.exec(text);}
 return Array.from(found);
}
export function matchesSkillBoundary(text:string,skill:string):boolean {
  const clean = skill.trim();
  if (clean.length === 0) return false;
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp('(?:^|[^a-zA-Z0-9+#.])' + escaped + '(?=$|[^a-zA-Z0-9+#.])', 'i'); return pattern.test(text);
}
export function assertAll24DimensionsPresent(profile: ResumeIntelligenceProfile): number {
  const keys: Array<keyof ResumeDimensions24> = [
    'd01_experienceTimeline','d02_careerVelocityAndProgression','d03_tenureAndGapDiagnostics','d04_employmentContinuityScore',
    'd05_educationAndAcademicDepth','d06_certificationsAndLicenses','d07_continuingLearningVelocity','d08_portfolioAndExternalArtifacts',
    'd09_bulletImpactCalibration','d10_quantificationDensity','d11_ownershipAndAgencyTier','d12_actionVerbStrength',
    'd13_verifiedSkillEvidence','d14_skillRecencyAndDecay','d15_integratedSkillClusters','d16_domainAndIndustryDepth',
    'd17_leadershipAndScopeIndex','d18_crossFunctionalCollaboration','d19_roleTransitionReadiness','d20_roleQualityAndSeniorityFit',
    'd21_atsParseabilityAndStructure','d22_recruiterObjections','d23_claimVerificationPrompts','d24_consistencyAndRewriteQueue'
  ];
  const requiredArrays: Partial<Record<keyof ResumeDimensions24, Array<string>>> = {
    d05_educationAndAcademicDepth: ['items'],
    d06_certificationsAndLicenses: ['items'],
    d07_continuingLearningVelocity: ['learningSignals'],
    d08_portfolioAndExternalArtifacts: ['items'],
    d09_bulletImpactCalibration: ['items', 'topRewrites'],
    d10_quantificationDensity: ['extractedMetrics'],
    d12_actionVerbStrength: ['topStrongVerbs'],
    d13_verifiedSkillEvidence: ['items'],
    d15_integratedSkillClusters: ['clusters'],
    d16_domainAndIndustryDepth: ['secondaryDomains', 'domainKeywords'],
    d18_crossFunctionalCollaboration: ['stakeholderKeywords'],
    d19_roleTransitionReadiness: ['transitions'],
    d20_roleQualityAndSeniorityFit: ['roleBreakdowns'],
    d22_recruiterObjections: ['objections'],
    d23_claimVerificationPrompts: ['prompts'],
    d24_consistencyAndRewriteQueue: ['issues', 'priorityQueue']
  };
  const finiteTree = (value: unknown): boolean => {
    if (typeof value === 'number') return Number.isFinite(value);
    if (Array.isArray(value)) return value.every(finiteTree);
    if (value && typeof value === 'object') return Object.values(value as Record<string, unknown>).every(finiteTree);
    return true;
  };
  for (const key of keys) {
    const dimension = profile?.dimensions?.[key];
    if (!dimension || typeof dimension !== 'object' || Array.isArray(dimension)) {
      throw new Error('Missing or invalid dimension ' + String(key));
    }
    const record = dimension as Record<string, unknown>;
    const arrayFields = requiredArrays[key] || [];
    for (const field of arrayFields) {
      if (!Array.isArray(record[field])) {
        throw new Error('Missing or invalid array field "' + field + '" in ' + String(key));
      }
    }
    if (!finiteTree(dimension)) throw new Error('Non-finite numeric value in ' + String(key));
  }
  return keys.length;
}
function safeString(value: unknown): string { return typeof value === 'string' ? value : ''; }
function safeStringArray(value: unknown): Array<string> {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : new Array<string>();
}
function normalizeInput(resume: MasterResume) {
  const roles = (Array.isArray(resume?.experiences) ? resume.experiences : new Array<MasterResume['experiences'][number]>())
    .filter((r): r is MasterResume['experiences'][number] => Boolean(r && typeof r === 'object'))
    .map(r => ({ ...r, id: safeString(r.id), role: safeString(r.role), company: safeString(r.company),
      startDate: safeString(r.startDate), endDate: safeString(r.endDate), location: safeString(r.location),
      bullets: safeStringArray(r.bullets), isCurrent: r.isCurrent === true }));
  const skills = (resume?.skills && typeof resume.skills === 'object' ? resume.skills : {}) as Partial<MasterResume['skills']>;
  const technical = safeStringArray(skills.technical), soft = safeStringArray(skills.soft);
  const tools = safeStringArray(skills.tools), domains = safeStringArray(skills.domains);
  const listed = Array.from(new Set<string>([...technical,...soft,...tools,...domains].map(x => x.trim()).filter(Boolean)));
  const sorted = buildMergedExperienceIntervals(roles)
    .sort((a, b) => a.d.dated !== b.d.dated
      ? (a.d.dated ? -1 : 1)
      : a.d.startIndex - b.d.startIndex);
  const normalizedRoles = sorted.map(x => x.role), dates = sorted.map(x => x.d);
  const bullets = normalizedRoles.flatMap(r => r.bullets);
  const education = (Array.isArray(resume?.education) ? resume.education : new Array<NonNullable<MasterResume['education']>[number]>())
    .filter(x => Boolean(x && typeof x === 'object')).map(x => ({...x, degree:safeString(x.degree), field:safeString(x.field), institution:safeString(x.institution), gradYear:safeString(x.gradYear)}));
  const certifications = (Array.isArray(resume?.certifications) ? resume.certifications : new Array<NonNullable<MasterResume['certifications']>[number]>())
    .filter(x => Boolean(x && typeof x === 'object')).map(x => ({...x, name:safeString(x.name), issuer:safeString(x.issuer), issueDate:safeString(x.issueDate)}));
  const projectLines = (Array.isArray(resume?.projects) ? resume.projects : new Array<unknown>())
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .map(p => [
      safeString(p.name || p.title),
      safeString(p.description || p.summary),
      safeString(p.url || p.link),
      ...safeStringArray(p.technologies || p.skills)
    ].filter(Boolean).join(' '))    .filter(Boolean);
  const summary=safeString(resume?.summary), rawText=safeString(resume?.rawText), headline=safeString(resume?.headline);  const normalized: MasterResume = {...resume, headline, summary, rawText, experiences:normalizedRoles,
    skills:{technical,soft,tools,domains}, education, certifications};
  const full=[summary,...normalizedRoles.flatMap(r=>[r.role,r.company,r.startDate,r.endDate,r.bullets.join(' ')]),...bullets,...listed,
    ...education.map(x=>[x.degree,x.field,x.institution,x.gradYear].join(' ')),
    ...certifications.map(x=>[x.name,x.issuer,x.issueDate].join(' ')),
    ...projectLines,
    rawText].join('\n');
  return {resume:normalized,roles:normalizedRoles,dates,listed,bullets,full};
}
function buildDimensions(resume:MasterResume,roles:MasterResume['experiences'],dates:RoleDates[],listed:string[],all:string[],full:string,bullets:CausalityBullet[],objections:RecruiterObjection[]):ResumeDimensions24 {
 const now=new Date().getFullYear();
 const mergedMonths=computeMergedMonths(dates);
 const mergedYears=Math.round((mergedMonths/12)*10)/10;
 const months=mergedMonths,years=mergedYears,count=roles.length,total=all.length;
 const dated=dates.filter(d=>d.dated);
 const earliest=dated.length?Math.min(...dated.map(d=>d.sy)):now,latest=dated.length?Math.max(...dated.map(d=>d.ey)):now;
 const matched=roles.map(r=>listed.filter(s=>matchesSkillBoundary((r.bullets||[]).join(' '),s)));
 let promotions=0,lateral=0,pivots=0;const transitions:RoleTransitionDeltaItem[]=[];
 for(let i=1;i<count;i++){const delta=seniorityRank(roles[i].role)-seniorityRank(roles[i-1].role),overlap=skillOverlapRatio(matched[i-1],matched[i]);if(delta>0)promotions++;else if(delta===0&&overlap>=.35)lateral++;else if(delta===0)pivots++;transitions.push({fromRole:roles[i-1].role,toRole:roles[i].role,seniorityDelta:delta,skillOverlapRatio:overlap,transitionType:delta>0?'promotion':delta<0?'step_down':overlap>=.35?'lateral':'pivot'});}
 const chronological=dates.filter(d=>d.dated).map(d=>({start:d.startIndex,end:d.endIndex})).sort((a,b)=>a.start-b.start||a.end-b.end);
 const mergedSpans:Array<{start:number;end:number}>=[];
 for(const span of chronological){const prev=mergedSpans[mergedSpans.length-1];if(!prev||span.start>prev.end+1)mergedSpans.push({...span});else prev.end=Math.max(prev.end,span.end);}
 let gapCount=0,gapTotal=0;
 for(let i=1;i<mergedSpans.length;i++){const p=mergedSpans[i-1],c=mergedSpans[i],g=Math.max(0,c.start-p.end-1);if(g>3){gapCount++;gapTotal+=g;}}
 const durations=dates.filter(d=>d.dated).map(d=>d.months);
 const shortest=durations.length?Math.min(...durations):0,longest=durations.length?Math.max(...durations):0;
 const current=roles.some(r=>r.isCurrent===true||/\b(present|current|now|till date)\b/i.test(r.endDate||'')),activeRatio=count?Number((months/Math.max(1,months+gapTotal)).toFixed(2)):0;
 const edu:ParsedCredentialItem[]=(resume.education||[]).map(e=>({title:[e.degree,e.field].filter(Boolean).join(' '),institution:e.institution||'',year:e.gradYear||'',level:(/ph\.?d|doctorate/i.test(e.degree)?'doctorate':/master|m\.sc|m\.tech|mba/i.test(e.degree)?'masters':/bachelor|b\.sc|b\.tech/i.test(e.degree)?'bachelors':/diploma/i.test(e.degree)?'diploma':'coursework') as ParsedCredentialItem['level'],verifiedInText:Boolean(e.degree&&(resume.rawText||'').toLowerCase().includes(e.degree.toLowerCase()))}));
 const et=[...(resume.education||[]).map(e=>e.degree+' '+e.field),full].join(' ');
 const highest:ResumeDimensions24['d05_educationAndAcademicDepth']['highestLevel']=/\b(ph\.?d|doctorate|doctor of philosophy|d\.phil)\b/i.test(et)?'doctorate':/\b(m\.?s\.?|m\.?sc|m\.?tech|m\.?b\.?a|master of|masters)\b/i.test(et)?'masters':/\b(b\.?s\.?|b\.?sc|b\.?tech|b\.?e\.?|b\.?a\.?|b\.?com|bachelor of|bachelors)\b/i.test(et)?'bachelors':/\b(diploma|associate degree|polytechnic)\b/i.test(et)?'diploma':'none';
 const eduScore=highest==='doctorate'?95:highest==='masters'?85:highest==='bachelors'?75:highest==='diploma'?60:40;
 const cr=/\b(certified|certification|certificate|license|licensed|aws|azure|gcp|pmp|cissp|cisa|cfa|acca|six sigma|scrum master|csm|itil|iso\s*27001|aml|kyc)\b/i;
 const credential:ParsedCredentialItem[]=[...(resume.certifications||[]).map(c=>({title:c.name,institution:c.issuer,year:c.issueDate})),...(resume.education||[]).map(e=>({title:e.degree+' '+e.field,institution:e.institution,year:e.gradYear}))].filter(c=>cr.test(c.title+' '+c.institution+' '+c.year)).map(c=>({...c,level:(/license/i.test(c.title)?'license':'certification') as ParsedCredentialItem['level'],verifiedInText:full.toLowerCase().includes(c.title.toLowerCase())}));
 const currentYear=now;
 const recentYearPattern = new RegExp('\\b(' + [currentYear - 3, currentYear - 2, currentYear - 1, currentYear].join('|') + ')\\b');
 const learningKeywords=/\b(certification|certificate|licensed|course|coursework|bootcamp|nanodegree|specialization|coursera|udemy|edx|workshop|upskilling|fellowship|training)\b/i;
 const learningEntries=[...resume.certifications.map(x=>[x.name,x.issuer,x.issueDate].join(' ')),   ...resume.education.map(x=>[x.degree,x.field,x.institution,x.gradYear].join(' ')),
   ...full.split(/\r?\n/).filter(line=>learningKeywords.test(line))];
 const learning=Array.from(new Set(learningEntries.filter(entry=>recentYearPattern.test(entry)&&learningKeywords.test(entry))));
 const urls=uniqueRegexMatches(full,/https?:\/\/[^\s)>,]+/i),artifacts:ExternalArtifactItem[]=urls.map(url=>({type:/github\.com/i.test(url)?'github':/linkedin\.com/i.test(url)?'linkedin':/patent/i.test(url)?'patent':/doi\.org|arxiv|publication|journal/i.test(url)?'publication':'portfolio',urlOrReference:url,evidenceSnippet:url}));
 const metric=/(\d+(?:\.\d+)?%|\$\s?\d[\d,]*(?:\.\d+)?[kmb]?|₹\s?\d[\d,]*(?:\.\d+)?|\b\d+(?:\.\d+)?x\b|\b\d[\d,]+\s*(?:users|clients|cases|accounts|engineers|analysts|teams|hours|days|projects|tickets)\b)/i,causal=/\b(resulting in|leading to|which reduced|which increased|thereby|enabling|cutting|boosting|improving|saving)\b/i;
 const tier=(t:string):DimensionAgencyTier=>/\b(architected|designed|spearheaded|founded|pioneered|established|invented)\b/i.test(t)?'architected':/\b(led|managed|directed|mentored|supervised|owned|orchestrated|headed)\b/i.test(t)?'led':/\b(built|developed|implemented|analyzed|investigated|conducted|delivered|automated|optimized|resolved)\b/i.test(t)?'executed':'assisted';
 const buildEvidenceSafeRewrite=(text:string,hasMetric:boolean,hasCausality:boolean):string=>{const trimmed=text.trim().replace(/\.+$/,'');const strengthened=trimmed.replace(/^(?:helped|assisted(?:\s+with|\s+in)?|worked\s+on|responsible\s+for|participated\s+in|involved\s+in)\s+/i,'Contributed to ');if(!hasMetric&&!hasCausality)return strengthened+' [Add measurable scale/metric and business outcome].';if(!hasMetric)return strengthened+' [Quantify volume, percentage, or time saved].';if(!hasCausality)return strengthened+' [Add explicit business impact or outcome].';return strengthened+'.';};
 const impacts:BulletImpactCalibrationItem[]=bullets.map(b=>{const hasMetric=metric.test(b.originalText),hasCausality=causal.test(b.originalText),ownershipTier=tier(b.originalText),impactScore=clampScore(35+(hasMetric?35:0)+(hasCausality?20:0)+(ownershipTier==='architected'||ownershipTier==='led'?10:0));return {roleTitle:b.roleTitle,company:roles.find(r=>r.role===b.roleTitle)?.company||'',bulletText:b.originalText,hasMetric,hasCausality,ownershipTier,impactScore,suggestedRewrite:buildEvidenceSafeRewrite(b.originalText,hasMetric,hasCausality)};});
 const high=impacts.filter(i=>i.impactScore>=70).length,avg=impacts.length?Math.round(impacts.reduce((n,i)=>n+i.impactScore,0)/impacts.length):0;
 const metrics=uniqueRegexMatches(all.join('\n'),/(\d+(?:\.\d+)?%|\$\s?\d[\d,]*(?:\.\d+)?[kmb]?|₹\s?\d[\d,]*(?:\.\d+)?|\b\d+(?:\.\d+)?x\b|\b\d[\d,]+\b)/i),quant=all.filter(b=>metric.test(b)).length;
 const counts={architected:impacts.filter(i=>i.ownershipTier==='architected').length,led:impacts.filter(i=>i.ownershipTier==='led').length,executed:impacts.filter(i=>i.ownershipTier==='executed').length,assisted:impacts.filter(i=>i.ownershipTier==='assisted').length};
 const order:DimensionAgencyTier[]=['executed','architected','led','assisted'],dominant=order.reduce((a,b)=>counts[b]>counts[a]?b:a,'executed');
 const strong=/^(architected|spearheaded|led|designed|built|developed|implemented|automated|optimized|reduced|increased|accelerated|streamlined|investigated|mitigated|orchestrated|delivered|launched|mentored|transformed)\b/i,weak=/^(helped|assisted|worked on|responsible for|participated in|involved in|handled|did|supported)\b/i;
 const verbs=all.map(b=>b.trim().match(strong)?.[1]).filter((x):x is string=>Boolean(x));
 const rawSkillsObj=resume.skills;
 const d13Items:VerifiedSkillDetailedItem[]=listed.map(skill=>{
  const category:VerifiedSkillDetailedItem['category']=/\b(aml|kyc|iso|gdpr|sox|pci|hipaa|audit|compliance|governance|risk|regulatory|basel|fatf)\b/i.test(skill)?'compliance':/\b(leadership|management|mentoring|coaching|strategy|stakeholder|agile|scrum|pmp|okrs)\b/i.test(skill)?'leadership':/\b(jira|confluence|git|github|docker|kubernetes|aws|azure|gcp|tableau|power\s?bi|excel|splunk|datadog|jenkins|terraform)\b/i.test(skill)?'tooling':Array.isArray(rawSkillsObj.domains)&&rawSkillsObj.domains.some(d=>d.trim().toLowerCase()===skill.toLowerCase())?'domain':'technical';
  const matched=roles.map((role,index)=>({role,index,yes:matchesSkillBoundary((role.bullets||new Array<string>()).join('\n'),skill)})).filter(x=>x.yes);
  const evidenceCount=roles.reduce((n,r)=>n+(r.bullets||new Array<string>()).filter(b=>matchesSkillBoundary(b,skill)).length,0);
  const maxEndYear=matched.reduce((n,x)=>Math.max(n,dates[x.index]?.ey??0),0),verifiedInExperience=evidenceCount>0;
  const recencyTier:DimensionRecencyTier=verifiedInExperience&&maxEndYear>=now-1?'active':verifiedInExperience&&maxEndYear>=now-4&&maxEndYear<now-1?'aging':'stale';
  return {skill,category,evidenceCount,recencyTier,verifiedInExperience,matchedRoles:matched.map(x=>x.role.role)};
 });
 const totalListedSkills=listed.length,verifiedSkillCount=d13Items.filter(x=>x.verifiedInExperience).length,unverifiedSkillCount=totalListedSkills-verifiedSkillCount;
 const verificationRatio=totalListedSkills?Number((verifiedSkillCount/totalListedSkills).toFixed(2)):0,d13={totalListedSkills,verifiedSkillCount,unverifiedSkillCount,verificationRatio,items:d13Items};
 const activeSkillsCount=d13.items.filter(x=>String(x.recencyTier)==='active').length,agingSkillsCount=d13.items.filter(x=>String(x.recencyTier)==='aging').length,staleSkillsCount=d13.items.filter(x=>String(x.recencyTier)==='stale').length;
 const freshnessScore=totalListedSkills?clampScore((activeSkillsCount*100+agingSkillsCount*65+staleSkillsCount*30)/totalListedSkills):40,d14={activeSkillsCount,agingSkillsCount,staleSkillsCount,freshnessScore};
 const clusterMap=new Map<string,{skills:Array<string>;coOccurrenceCount:number}>();
 for(const role of roles){const roleVerifiedSkills=listed.filter(skill=>matchesSkillBoundary((role.bullets||new Array<string>()).join('\n'),skill));if(roleVerifiedSkills.length>=2){const sortedSkills=Array.from(new Set(roleVerifiedSkills)).sort((x,y)=>x.localeCompare(y)),clusterKey=sortedSkills.join(' + '),existing=clusterMap.get(clusterKey);if(existing)existing.coOccurrenceCount++;else clusterMap.set(clusterKey,{skills:sortedSkills,coOccurrenceCount:1});}}
 const clusters:IntegratedSkillClusterItem[]=Array.from(clusterMap.values()).sort((x,y)=>y.coOccurrenceCount-x.coOccurrenceCount).slice(0,5).map(({skills,coOccurrenceCount})=>({clusterName:skills.slice(0,3).join(' & '),skills,coOccurrenceCount,strengthScore:clampScore(50+skills.length*10+coOccurrenceCount*10)})),d15={clusterCount:clusters.length,clusters};
 const domainKeywords=uniqueRegexMatches(full,/\b(financial crime|aml|kyc|risk|compliance|fintech|banking|payments|cloud|kubernetes|react|typescript|machine learning|healthcare|supply chain|saas|security|audit|governance)\b/i),firstDomain=domainKeywords.at(0);
  const primaryDomain=firstDomain!==undefined?firstDomain:(resume.headline&&resume.headline.trim().length>0?resume.headline.trim():'General Professional'),secondaryDomains=domainKeywords.slice(1,4),domainDepthScore=clampScore(45+domainKeywords.length*8),domainNarrative='Primary focus in '+primaryDomain+' supported by '+domainKeywords.length+' domain signal(s).',d16={primaryDomain,secondaryDomains,domainKeywords,domainDepthScore,domainNarrative};
 const peopleManagementSignals=uniqueRegexMatches(full,/\b(mentored|managed|supervised|coached|hired|team of \d+|direct reports)\b/i).length,crossTeamScopeSignals=uniqueRegexMatches(full,/\b(cross-functional|enterprise-wide|global|stakeholders|executive|multi-region)\b/i).length,budgetOrPnlSignals=uniqueRegexMatches(full,/\b(budget|p&l|revenue|cost savings|roi|procurement)\b/i).length,leadershipScore=clampScore(35+peopleManagementSignals*15+crossTeamScopeSignals*12+budgetOrPnlSignals*15),d17={peopleManagementSignals,crossTeamScopeSignals,budgetOrPnlSignals,leadershipScore};
 const stakeholderKeywords=uniqueRegexMatches(full,/\b(product|engineering|legal|compliance|operations|leadership|clients|vendors|auditors|regulators)\b/i),collaborationCount=stakeholderKeywords.length,collaborationScore=clampScore(40+collaborationCount*10),d18={stakeholderKeywords,collaborationCount,collaborationScore};
 const roleTransitions:RoleTransitionDeltaItem[]=[];for(let i=1;i<roles.length;i++){const prev=roles.at(i-1)!,curr=roles.at(i)!,prevTitle=prev.role||'Role',currTitle=curr.role||'Role',delta=seniorityRank(currTitle)-seniorityRank(prevTitle),prevSkills=listed.filter(s=>matchesSkillBoundary((prev.bullets||new Array<string>()).join('\n'),s)),currSkills=listed.filter(s=>matchesSkillBoundary((curr.bullets||new Array<string>()).join('\n'),s)),overlap=skillOverlapRatio(prevSkills,currSkills),transitionType:RoleTransitionDeltaItem['transitionType']=delta>0?'promotion':delta<0?'step_down':overlap>=.35?'lateral':'pivot';roleTransitions.push({fromRole:prevTitle,toRole:currTitle,seniorityDelta:delta,skillOverlapRatio:overlap,transitionType});}
 const readinessScore=clampScore(55+roleTransitions.filter(t=>t.transitionType==='promotion'||t.transitionType==='lateral').length*15),d19={transitions:roleTransitions,readinessScore};
 const maxRank=roles.length?roles.reduce((n,r)=>Math.max(n,seniorityRank(r.role||'')),1):0;
 const inferredSeniority=roles.length?rankToSeniorityLabel(maxRank):'Insufficient Experience Evidence',metricRegex=/(\d+(?:\.\d+)?%|\$\s?\d[\d,]*(?:\.\d+)?[kmb]?|₹\s?\d[\d,]*(?:\.\d+)?|\b\d+(?:\.\d+)?x\b|\b\d[\d,]+\s*(?:users|clients|cases|accounts|engineers|analysts|teams|hours|days|projects|tickets)\b)/i;
 const roleBreakdowns:RoleQualityBreakdownItem[]=roles.map((r,i)=>{const roleTitle=r.role||'Role',company=r.company||'Organization',durationMonths=dates[i]?.months??0,seniorityLabel=rankToSeniorityLabel(seniorityRank(roleTitle)),bs=r.bullets||new Array<string>(),bulletCount=bs.length,quantifiedBulletCount=bs.filter(x=>metricRegex.test(x)).length,qualityScore=clampScore(40+Math.min(bulletCount,5)*6+Math.min(quantifiedBulletCount,3)*10);return {roleTitle,company,durationMonths,seniorityLabel,bulletCount,quantifiedBulletCount,qualityScore};});
 const averageRoleQuality=roleBreakdowns.length?Math.round(roleBreakdowns.reduce((n,r)=>n+r.qualityScore,0)/roleBreakdowns.length):0,d20={inferredSeniority,averageRoleQuality,roleBreakdowns};
 const contactFields=resume as MasterResume&{email?:string;phone?:string},email=contactFields.email??resume.contactInfo?.email,phone=contactFields.phone??resume.contactInfo?.phone;
 const hasContactEmail=Boolean(email&&email.trim().length>0),hasPhone=Boolean(phone&&phone.trim().length>0),hasSummary=Boolean(resume.summary&&resume.summary.trim().length>20),hasExperienceSection=roles.length>0,hasSkillsSection=listed.length>0,d05_educationAndAcademicDepth={items:edu},hasEducationSection=d05_educationAndAcademicDepth.items.length>0,parseabilityScore=clampScore([hasContactEmail,hasPhone,hasSummary,hasExperienceSection,hasSkillsSection,hasEducationSection].filter(Boolean).length*16.67),d21={hasContactEmail,hasPhone,hasSummary,hasExperienceSection,hasSkillsSection,hasEducationSection,parseabilityScore};
 const d03_tenureAndGapDiagnostics={gapCountOver3Months:gapCount,totalGapMonths:gapTotal},d10_quantificationDensity={densityPercentage:total?Math.round(quant/total*100):0},d01_experienceTimeline={careerArcSummary:count+' roles spanning '+years+' years ('+earliest+'–'+latest+').'};
  const dimensionObjections:RecruiterObjection[]=[];if(d10_quantificationDensity.densityPercentage<30)dimensionObjections.push({objection:'Low metric density in experience bullets',severity:'medium',honestCounterEvidence:'Review experience bullets for measurable outcomes already supported by the resume.'});if(gapCount>0)dimensionObjections.push({objection:'Employment gaps exceeding 3 months',severity:'medium',honestCounterEvidence:String(gapCount)+' gap(s), totaling '+String(gapTotal)+' months, are present in the parsed work history.'});if(d13.verificationRatio<.5)dimensionObjections.push({objection:'Listed skills are not sufficiently evidenced in experience bullets',severity:'medium',honestCounterEvidence:String(verifiedSkillCount)+' of '+String(totalListedSkills)+' listed skills have supporting experience evidence.'});const d22={objectionCount:dimensionObjections.length,objections:dimensionObjections};
  const prompts:ClaimVerificationPromptItem[]=[...d13.items.filter(x=>!x.verifiedInExperience).slice(0,3).map(x=>({claimText:x.skill,sourceSection:'Skills',riskLevel:'high' as const,verificationQuestion:'Which project or role demonstrates hands-on production usage of '+x.skill+'?'})),...impacts.filter(x=>x.hasMetric&&x.impactScore>=70).slice(0,2).map(x=>({claimText:x.bulletText,sourceSection:x.roleTitle,riskLevel:'medium' as const,verificationQuestion:'What baseline and measurement methodology produced the metric in "'+x.bulletText.slice(0,80)+'"?'}))],d23={promptCount:prompts.length,prompts};
  const issues:ConsistencyIssueItem[]=[...d13.items.filter(x=>!x.verifiedInExperience).slice(0,5).map(x=>({issueType:'unsubstantiated_skill' as const,severity:'medium' as const,description:'Skill "'+x.skill+'" is listed without supporting evidence in experience bullets.',affectedSnippet:x.skill})),...(gapCount>0?[{issueType:'date_gap' as const,severity:'medium' as const,description:'Detected '+gapCount+' employment gap(s) exceeding 3 months ('+gapTotal+' months total).',affectedSnippet:d01_experienceTimeline.careerArcSummary}]:[]),...impacts.filter(x=>!x.hasMetric).slice(0,5).map(x=>({issueType:'metric_ambiguity' as const,severity:'low' as const,description:'Bullet describes responsibility without a measurable outcome or scale indicator.',affectedSnippet:x.bulletText}))];
 const consistencyScore=clampScore(100-issues.length*8),priorityQueue:RewritePriorityQueueItem[]=impacts.slice().sort((x,y)=>x.impactScore-y.impactScore).slice(0,5).map((x,i)=>({priorityRank:i+1,targetSection:x.roleTitle,originalText:x.bulletText,recommendedText:x.suggestedRewrite,expectedScoreGain:6,rationale:x.hasMetric?'Add explicit causal outcome to increase executive impact.':'Quantify volume, percentage, or time saved to substantiate impact.'})),d24={consistencyScore,issues,priorityQueue};
 return {
 d01_experienceTimeline:{totalMonths:months,totalYears:years,roleCount:count,earliestStartYear:earliest,latestEndYear:latest,careerArcSummary:count+' roles spanning '+years+' years ('+earliest+'–'+latest+').'},
 d02_careerVelocityAndProgression:{promotionCount:promotions,lateralMoveCount:lateral,pivotCount:pivots,averageMonthsPerRole:count?Math.round(months/count):0,velocityScore:clampScore(50+promotions*15+lateral*5-pivots*5)},
 d03_tenureAndGapDiagnostics:{shortestTenureMonths:shortest,longestTenureMonths:longest,gapCountOver3Months:gapCount,totalGapMonths:gapTotal,tenureStabilityScore:clampScore(100-gapCount*15-(shortest>0&&shortest<12?10:0))},
 d04_employmentContinuityScore:{continuityScore:clampScore(activeRatio*85+(current?15:0)),activeEmploymentRatio:activeRatio,hasCurrentRole:current},
 d05_educationAndAcademicDepth:{highestLevel:highest,items:edu,educationScore:eduScore},
 d06_certificationsAndLicenses:{count:credential.length,items:credential,certificationScore:clampScore(40+credential.length*15)},
 d07_continuingLearningVelocity:{recentCredentialCount:learning.length,learningSignals:learning,velocityScore:clampScore(45+learning.length*12)},
 d08_portfolioAndExternalArtifacts:{artifactCount:artifacts.length,items:artifacts,artifactImpactSummary:artifacts.length?artifacts.length+' external proof artifact(s) detected.':'No external portfolio, GitHub, or publication links detected.',artifactScore:clampScore(35+artifacts.length*20)},
 d09_bulletImpactCalibration:{totalBullets:total,highImpactBullets:high,averageBulletScore:avg,items:impacts,topRewrites:impacts.slice().sort((a,b)=>a.impactScore-b.impactScore).slice(0,3).map(i=>i.suggestedRewrite)},
 d10_quantificationDensity:{quantifiedBullets:quant,totalBullets:total,densityPercentage:total?Math.round(quant/total*100):0,extractedMetrics:metrics},
  d11_ownershipAndAgencyTier:{dominantTier:dominant,architectedCount:counts.architected,ledCount:counts.led,executedCount:counts.executed,assistedCount:counts.assisted,agencyScore:clampScore(total?(counts.architected*100+counts.led*85+counts.executed*65+counts.assisted*40)/total:40)},
 d12_actionVerbStrength:{strongVerbCount:verbs.length,weakVerbCount:all.filter(b=>weak.test(b.trim())).length,strongVerbRatio:total?Number((verbs.length/total).toFixed(2)):0,topStrongVerbs:Array.from(new Set(verbs.map(v=>v.toLowerCase()))).slice(0,6)},
 d13_verifiedSkillEvidence:d13,
 d14_skillRecencyAndDecay:d14,
 d15_integratedSkillClusters:d15,
 d16_domainAndIndustryDepth:d16,
 d17_leadershipAndScopeIndex:d17,
 d18_crossFunctionalCollaboration:d18,
 d19_roleTransitionReadiness:d19,
 d20_roleQualityAndSeniorityFit:d20,
 d21_atsParseabilityAndStructure:d21,
 d22_recruiterObjections:d22,
 d23_claimVerificationPrompts:d23,
 d24_consistencyAndRewriteQueue:d24
 };
}

function buildDeterministicProfile(resumeId: string, contentHash: string, resume: MasterResume): ResumeIntelligenceProfile {
  const normalizedInput = normalizeInput(resume);
  resume = normalizedInput.resume;
  const bullets = buildCausality(resume, []);
  const dimensionBullets = buildCausality(normalizedInput.resume, []);
  const dimensions = buildDimensions(normalizedInput.resume, normalizedInput.roles, normalizedInput.dates, normalizedInput.listed, normalizedInput.bullets, normalizedInput.full, dimensionBullets, []);
  const ownerBuilderCount = bullets.filter(item => item.ownershipTier === 'owner_builder').length;
  const contributorCount = bullets.filter(item => item.ownershipTier === 'contributor_executor').length;
  const passiveCount = bullets.filter(item => item.ownershipTier === 'passive_participant').length;
  const totalBullets = bullets.length;
  const agencyScore = clampScore(((ownerBuilderCount * 1.0 + contributorCount * 0.5 + passiveCount * 0.1) /
    Math.max(1, totalBullets)) * 100);
  const skills = buildVerifiedSkills(resume, bullets);
  const raw = resume.rawText || '';
   const normalizedRaw = ' ' + raw.toLowerCase().replace(/[^a-z]+/g, ' ').trim() + ' ';
  const fluffPhrasesRemoved = FLUFF_PHRASES.filter(phrase =>
     normalizedRaw.includes(' ' + phrase.toLowerCase().replace(/[^a-z]+/g, ' ').trim() + ' '));
  const bulletsWithActionOrMetric = bullets.filter(item => ACTION_VERBS.test(item.originalText) || item.hasQuantifiedMetric).length;
  const signalToNoiseRatio = Math.round((bulletsWithActionOrMetric / Math.max(1, totalBullets)) * 100);
  const recentRoleIndex = resume.experiences.length > 0 ? resume.experiences.length - 1 : -1;
  const recentRole = recentRoleIndex >= 0 ? resume.experiences[recentRoleIndex] : undefined;
  const recentBulletPrefix = recentRole
    ? (recentRole.id || String(recentRoleIndex + 1)) + ':'
    : '';
  const recentBullets = recentBulletPrefix
    ? bullets.filter(item => item.bulletId.startsWith(recentBulletPrefix))
    : [];
  const quantifiedRecent = recentBullets.filter(item => item.hasQuantifiedMetric).length;
  const passiveRatio = totalBullets ? passiveCount / totalBullets : 0;
  const claimedRatio = skills.length ? skills.filter(item => item.status === 'claimed_only').length / skills.length : 0;
  const topText = raw.slice(0, 300);
  const hasHeadline = Boolean(resume.headline.trim() && topText.toLowerCase().includes(resume.headline.trim().toLowerCase()));
  let clarity = 100;
  if (!hasHeadline) clarity -= 20;
  if (quantifiedRecent < 2) clarity -= 20;
  if (passiveRatio > 0.3) clarity -= 15;
  if (claimedRatio > 0.5) clarity -= 15;
  const warnings: string[] = [];
  if (!hasHeadline) warnings.push('No target role headline in the first 300 characters.');
  if (quantifiedRecent < 2) warnings.push('Fewer than two quantified bullets in the most recent role.');
  if (passiveRatio > 0.3) warnings.push('Passive bullets exceed 30% of experience bullets.');
  if (claimedRatio > 0.5) warnings.push('Claimed-only skills exceed 50% of listed skills.');
  return {
    resumeId, contentHash, analyzedAt: new Date().toISOString(), analysisSource: 'deterministic_fallback',
    layer1_structural: {
      verifiedExperienceYears: calculateNonOverlappingExperienceYears(resume),
      roleCount: resume.experiences.length,
      progressionPattern: 'early_career',
      fluffPhrasesRemoved: [...fluffPhrasesRemoved],
      signalToNoiseRatio
    },
    layer2_causality: bullets,
    layer3_ownership: { ownerBuilderCount, contributorCount, passiveCount, agencyScore },
    layer4_skills: skills,
    layer5_archetype: { coreOperatingArchetype: '', primaryRoleTracks: [], adjacentTransferableTracks: [] },
    layer6_swot: { strengths: [], weaknesses: [], opportunities: [], threats: [] },
    layer7_objections: [],
    layer8_readability: { tenSecondClarityScore: clampScore(clarity), topThirdValueProposition: resume.headline || '', structuralWarnings: warnings },
    dimensions,
    verifiedDimensionCount: 24
  };
}

export async function analyzeResumeIntelligence(
  resumeId: string,
  resume: MasterResume,
  _apiKey?: string,
  options: { force?: boolean } = {}
): Promise<ResumeIntelligenceProfile> {
  const generation = cacheGeneration;
  const contentHash = createResumeContentHash(resume);
  const monthBucket = new Date().toISOString().slice(0, 7);
  const effectiveCacheId = resumeId + '@' + monthBucket;
  if (!options.force) {
    const cached = await getCachedResumeIntelligence(effectiveCacheId, contentHash).catch(() => null);
    if (cached && generation === cacheGeneration) {
      assertAll24DimensionsPresent(cached);
      return { ...cached, resumeId };
    }
  }
  const profile = buildDeterministicProfile(resumeId, contentHash, resume);
  profile.verifiedDimensionCount = 24;
  assertAll24DimensionsPresent(profile);
  if (typeof indexedDB !== 'undefined' && generation === cacheGeneration) {
    try {
      await cacheResumeIntelligence({ ...profile, resumeId: effectiveCacheId }, generation);
    } catch {
      // Preserve offline-first analysis result even if local IndexedDB persistence fails
    }
  }
  return profile;
}

export async function clearResumeIntelligenceCache(): Promise<void> {
  cacheGeneration += 1;
  if (typeof indexedDB === 'undefined') return;
  let db: IDBDatabase | undefined;
  try {
    db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const request = db!.transaction(RESUME_INTELLIGENCE_STORE_NAME, 'readwrite')
        .objectStore(RESUME_INTELLIGENCE_STORE_NAME).clear();
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error || new Error('Failed to clear resume intelligence cache'));
    });
  } catch {
    // Ignore storage lock errors during session teardown
  } finally {
    db?.close();
  }
}
