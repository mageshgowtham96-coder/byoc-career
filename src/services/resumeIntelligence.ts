import type { MasterResume } from '../types';
import type {
  BulletImpactCalibrationItem, CausalityBullet, ClaimVerificationPromptItem, ConsistencyIssueItem,
  DimensionAgencyTier, ExternalArtifactItem, IntegratedSkillClusterItem, OwnershipTier, ParsedCredentialItem,
  RecencyTier, RecruiterObjection, ResumeDimensions24, ResumeIntelligenceProfile, RewritePriorityQueueItem,
  RoleQualityBreakdownItem, RoleTransitionDeltaItem, VerifiedSkill, VerifiedSkillDetailedItem
} from '../types/resumeIntelligence';
import { callGeminiChat } from './geminiService';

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
      const request = db!.transaction(RESUME_INTELLIGENCE_STORE_NAME, 'readonly').objectStore(RESUME_INTELLIGENCE_STORE_NAME).get(`dim24_v1:${resumeId}:${contentHash}`);
      request.onsuccess = () => {
        const profile = (request.result as StoredProfile | undefined)?.profile;
        if (!profile || !profile.dimensions || profile.verifiedDimensionCount !== 24) { resolve(null); return; }
        try { assertAll24DimensionsPresent(profile); resolve(profile); } catch { resolve(null); }
      };
      request.onerror = () => reject(request.error || new Error('Resume intelligence cache read failed'));
    });
  } catch { return null; } finally { db?.close(); }
}

export async function cacheResumeIntelligence(profile: ResumeIntelligenceProfile): Promise<void> {
  assertAll24DimensionsPresent(profile);
  const key = `dim24_v1:${profile.resumeId}:${profile.contentHash}`;
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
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
  const source = resume.rawText || JSON.stringify({ headline: resume.headline, name: resume.contactInfo?.name });
  for (let index = 0; index < source.length; index += 1) hash = Math.imul(hash ^ source.charCodeAt(index), 16777619);
  return 'resume-' + (hash >>> 0).toString(36);
}

export function createResumeContentHash(resume: MasterResume): string {
  const source = JSON.stringify(resume);
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) hash = Math.imul(hash ^ source.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function parseDate(value: string, end = false): number | null {
  if (!value) return null;
  if (/^(present|current|now)$/i.test(value.trim())) {
    const now = new Date();
    return now.getFullYear() * 12 + now.getMonth() + (end ? 1 : 0);
  }
  const clean = value.trim();
  const monthNames = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  const monthMatch = clean.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(19\d{2}|20\d{2})\b/i);
  if (monthMatch) {
    const month = monthNames.findIndex(name => name === monthMatch[1].slice(0, 3).toLowerCase());
    return Number(monthMatch[2]) * 12 + month + (end ? 1 : 0);
  }
  const numeric = clean.match(/\b(0?[1-9]|1[0-2])\/(19\d{2}|20\d{2})\b/);
  if (numeric) return Number(numeric[2]) * 12 + Number(numeric[1]) - 1 + (end ? 1 : 0);
  const year = clean.match(/\b(19\d{2}|20\d{2})\b/);
  if (year) return Number(year[1]) * 12 + (end ? 12 : 0);
  const parsed = Date.parse(clean);
  return Number.isNaN(parsed) ? null : new Date(parsed).getFullYear() * 12 + new Date(parsed).getMonth() + (end ? 1 : 0);
}

export function calculateNonOverlappingExperienceYears(resume: MasterResume): number {
  const intervals = resume.experiences.flatMap(experience => {
    const start = parseDate(experience.startDate);
    const end = parseDate(experience.endDate || (experience.isCurrent ? 'Present' : ''), true);
    return start !== null && end !== null && start <= end ? [{ start, end }] : [];
  }).sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const interval of intervals) {
    const previous = merged[merged.length - 1];
    if (previous && interval.start <= previous.end) previous.end = Math.max(previous.end, interval.end);
    else merged.push({ ...interval });
  }
  const totalMonths = merged.reduce((sum, interval) => sum + interval.end - interval.start, 0);
  return Math.round((totalMonths / 12) * 10) / 10;
}

function getRecencyTier(experience: MasterResume['experiences'][number]): RecencyTier {
  if (experience.isCurrent || /^(present|current|now)$/i.test(experience.endDate.trim())) return 'current_role';
  const end = parseDate(experience.endDate, true);
  const now = new Date();
  const cutoff = (now.getFullYear() - 3) * 12 + now.getMonth();
  return end !== null && end >= cutoff ? 'recent_3yr' : 'older';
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
      const bulletId = `${experience.id || experienceIndex + 1}:${bulletIndex + 1}`;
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
    const supporting = bullets.filter(bullet => bullet.originalText.toLowerCase().includes(skill.toLowerCase()));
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
 const clean=skill.trim();if(!clean)return false;
 const escaped=clean.replace(/[.*+?^$()|[\]\\{}]/g,'\\function buildDeterministicProfile(');
 return new RegExp('(?:^|[^a-zA-Z0-9+#.])'+escaped+'(?=$|[^a-zA-Z0-9+#.])','i').test(text);
}
export function assertAll24DimensionsPresent(profile:ResumeIntelligenceProfile):number {
 const keys:Array<keyof ResumeDimensions24>=[
 'd01_experienceTimeline','d02_careerVelocityAndProgression','d03_tenureAndGapDiagnostics','d04_employmentContinuityScore',
 'd05_educationAndAcademicDepth','d06_certificationsAndLicenses','d07_continuingLearningVelocity','d08_portfolioAndExternalArtifacts',
 'd09_bulletImpactCalibration','d10_quantificationDensity','d11_ownershipAndAgencyTier','d12_actionVerbStrength',
 'd13_verifiedSkillEvidence','d14_skillRecencyAndDecay','d15_integratedSkillClusters','d16_domainAndIndustryDepth',
 'd17_leadershipAndScopeIndex','d18_crossFunctionalCollaboration','d19_roleTransitionReadiness','d20_roleQualityAndSeniorityFit',
 'd21_atsParseabilityAndStructure','d22_recruiterObjections','d23_claimVerificationPrompts','d24_consistencyAndRewriteQueue'];
 for(const k of keys)if(!profile.dimensions||profile.dimensions[k]===undefined||profile.dimensions[k]===null)throw new Error('Missing dimension '+String(k)+' in ResumeIntelligenceProfile');
 return keys.length;
}
type RoleDates={sy:number;sm:number;ey:number;em:number;months:number};
function dateParts(v:string,end:boolean,y:number,m:number):{year:number;month:number}{
 if(/\b(present|current|now|till date)\b/i.test(v))return {year:y,month:m};
 const ys=v.match(/\b(19\d{2}|20\d{2})\b/g),year=ys?.length?Number(end?ys[ys.length-1]:ys[0]):y;
 const names='jan feb mar apr may jun jul aug sep oct nov dec'.split(' '),mm=v.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i),nm=v.match(/\b(0?[1-9]|1[0-2])\/(?:19\d{2}|20\d{2})\b/);
 return {year,month:mm?names.indexOf(mm[1].slice(0,3).toLowerCase())+1:nm?Number(nm[1]):(end&&ys?12:1)};
}
function normalizeInput(resume:MasterResume){
 const y=new Date().getFullYear(),m=new Date().getMonth()+1,roles=Array.isArray(resume.experiences)?[...resume.experiences]:[];
 const sk=resume.skills&&typeof resume.skills==='object'?resume.skills:{technical:[],soft:[],tools:[],domains:[]};
 const listed=Array.from(new Set<string>([...(Array.isArray(sk.technical)?sk.technical:[]),...(Array.isArray(sk.soft)?sk.soft:[]),...(Array.isArray(sk.tools)?sk.tools:[]),...(Array.isArray(sk.domains)?sk.domains:[])].map(v=>v.trim()).filter(Boolean)));
 const sorted=roles.map(role=>{const a=dateParts(role.startDate||'',false,y,m),b=dateParts(role.endDate||(role.isCurrent?'Present':''),true,y,m);return {role,d:{sy:a.year,sm:a.month,ey:b.year,em:b.month,months:Math.max(1,(b.year-a.year)*12+b.month-a.month+1)}};}).sort((a,b)=>a.d.sy*12+a.d.sm-(b.d.sy*12+b.d.sm));
 const rs=sorted.map(x=>x.role),ds=sorted.map(x=>x.d),bullets=rs.flatMap(r=>Array.isArray(r.bullets)?r.bullets:[]);
 const education=(resume.education||[]).map(e=>[e.degree,e.field,e.institution,e.gradYear].join(' ')),certs=(resume.certifications||[]).map(c=>[c.name,c.issuer,c.issueDate].join(' '));
 const full=[resume.summary||'',...rs.flatMap(r=>[r.role,r.company,r.startDate,r.endDate,(r.bullets||[]).join(' ')]),...bullets,...listed,...education,...certs,resume.rawText||''].join('\n');
 const normalized:MasterResume={...resume,experiences:rs,skills:{technical:Array.isArray(sk.technical)?sk.technical:[],soft:Array.isArray(sk.soft)?sk.soft:[],tools:Array.isArray(sk.tools)?sk.tools:[],domains:Array.isArray(sk.domains)?sk.domains:[]},education:Array.isArray(resume.education)?resume.education:[],certifications:Array.isArray(resume.certifications)?resume.certifications:[],rawText:resume.rawText||''};
 return {resume:normalized,roles:rs,dates:ds,listed,bullets,full};
}
function buildDimensions(resume:MasterResume,roles:MasterResume['experiences'],dates:RoleDates[],listed:string[],all:string[],full:string,bullets:CausalityBullet[],objections:RecruiterObjection[]):ResumeDimensions24 {
 const now=new Date().getFullYear(),months=dates.reduce((n,d)=>n+d.months,0),years=Number((months/12).toFixed(1)),count=roles.length,total=all.length;
 const earliest=dates.length?Math.min(...dates.map(d=>d.sy)):now,latest=dates.length?Math.max(...dates.map(d=>d.ey)):now;
 const matched=roles.map(r=>listed.filter(s=>matchesSkillBoundary((r.bullets||[]).join(' '),s)));
 let promotions=0,lateral=0,pivots=0;const transitions:RoleTransitionDeltaItem[]=[];
 for(let i=1;i<count;i++){const delta=seniorityRank(roles[i].role)-seniorityRank(roles[i-1].role),overlap=skillOverlapRatio(matched[i-1],matched[i]);if(delta>0)promotions++;else if(delta===0&&overlap>=.35)lateral++;else if(delta===0)pivots++;transitions.push({fromRole:roles[i-1].role,toRole:roles[i].role,seniorityDelta:delta,skillOverlapRatio:overlap,transitionType:delta>0?'promotion':delta<0?'step_down':overlap>=.35?'lateral':'pivot'});}
 let gapCount=0,gapTotal=0;for(let i=1;i<dates.length;i++){const p=dates[i-1],c=dates[i],g=Math.max(0,(c.sy*12+c.sm)-(p.ey*12+p.em)-1);if(g>3){gapCount++;gapTotal+=g;}}
 const shortest=dates.length?Math.min(...dates.map(d=>d.months)):0,longest=dates.length?Math.max(...dates.map(d=>d.months)):0;
 const current=roles.some(r=>r.isCurrent===true||/\b(present|current|now|till date)\b/i.test(r.endDate||'')),activeRatio=count?Number((months/Math.max(1,months+gapTotal)).toFixed(2)):0;
 const edu:ParsedCredentialItem[]=(resume.education||[]).map(e=>({title:[e.degree,e.field].filter(Boolean).join(' '),institution:e.institution||'',year:e.gradYear||'',level:(/ph\.?d|doctorate/i.test(e.degree)?'doctorate':/master|m\.sc|m\.tech|mba/i.test(e.degree)?'masters':/bachelor|b\.sc|b\.tech/i.test(e.degree)?'bachelors':/diploma/i.test(e.degree)?'diploma':'coursework') as ParsedCredentialItem['level'],verifiedInText:Boolean(e.degree&&(resume.rawText||'').toLowerCase().includes(e.degree.toLowerCase()))}));
 const et=[...(resume.education||[]).map(e=>e.degree+' '+e.field),full].join(' ');
 const highest:ResumeDimensions24['d05_educationAndAcademicDepth']['highestLevel']=/\b(ph\.?d|doctorate|doctor of philosophy|d\.phil)\b/i.test(et)?'doctorate':/\b(m\.?s\.?|m\.?sc|m\.?tech|m\.?b\.?a|master of|masters)\b/i.test(et)?'masters':/\b(b\.?s\.?|b\.?sc|b\.?tech|b\.?e\.?|b\.?a\.?|b\.?com|bachelor of|bachelors)\b/i.test(et)?'bachelors':/\b(diploma|associate degree|polytechnic)\b/i.test(et)?'diploma':'none';
 const eduScore=highest==='doctorate'?95:highest==='masters'?85:highest==='bachelors'?75:highest==='diploma'?60:40;
 const cr=/\b(certified|certification|certificate|license|licensed|aws|azure|gcp|pmp|cissp|cisa|cfa|acca|six sigma|scrum master|csm|itil|iso\s*27001|aml|kyc)\b/i;
 const credential:ParsedCredentialItem[]=[...(resume.certifications||[]).map(c=>({title:c.name,institution:c.issuer,year:c.issueDate})),...(resume.education||[]).map(e=>({title:e.degree+' '+e.field,institution:e.institution,year:e.gradYear}))].filter(c=>cr.test(c.title+' '+c.institution+' '+c.year)).map(c=>({...c,level:(/license/i.test(c.title)?'license':'certification') as ParsedCredentialItem['level'],verifiedInText:full.toLowerCase().includes(c.title.toLowerCase())}));
 const learning=uniqueRegexMatches(full,/\b(202[2-9]|bootcamp|nanodegree|specialization|coursera|udemy|edx|workshop|upskilling|fellowship)\b/i);
 const urls=uniqueRegexMatches(full,/https?:\/\/[^\s)>,]+/i),artifacts:ExternalArtifactItem[]=urls.map(url=>({type:/github\.com/i.test(url)?'github':/linkedin\.com/i.test(url)?'linkedin':/patent/i.test(url)?'patent':/doi\.org|arxiv|publication|journal/i.test(url)?'publication':'portfolio',urlOrReference:url,evidenceSnippet:url}));
 const metric=/(\d+(?:\.\d+)?%|\$\s?\d[\d,]*(?:\.\d+)?[kmb]?|₹\s?\d[\d,]*(?:\.\d+)?|\b\d+(?:\.\d+)?x\b|\b\d[\d,]+\s*(?:users|clients|cases|accounts|engineers|analysts|teams|hours|days|projects|tickets)\b)/i,causal=/\b(resulting in|leading to|which reduced|which increased|thereby|enabling|cutting|boosting|improving|saving)\b/i;
 const tier=(t:string):DimensionAgencyTier=>/\b(architected|designed|spearheaded|founded|pioneered|established|invented)\b/i.test(t)?'architected':/\b(led|managed|directed|mentored|supervised|owned|orchestrated|headed)\b/i.test(t)?'led':/\b(built|developed|implemented|analyzed|investigated|conducted|delivered|automated|optimized|resolved)\b/i.test(t)?'executed':'assisted';
 const impacts:BulletImpactCalibrationItem[]=bullets.map(b=>{const hasMetric=metric.test(b.originalText),hasCausality=causal.test(b.originalText),ownershipTier=tier(b.originalText),impactScore=clampScore(35+(hasMetric?35:0)+(hasCausality?20:0)+(ownershipTier==='architected'||ownershipTier==='led'?10:0));return {roleTitle:b.roleTitle,company:roles.find(r=>r.role===b.roleTitle)?.company||'',bulletText:b.originalText,hasMetric,hasCausality,ownershipTier,impactScore,suggestedRewrite:b.originalText};});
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
  const recencyTier=verifiedInExperience&&maxEndYear>=now-1?'active':verifiedInExperience&&maxEndYear>=now-4&&maxEndYear<now-1?'aging':'stale';
  return {skill,category,evidenceCount,recencyTier:recencyTier as unknown as RecencyTier,verifiedInExperience,matchedRoles:matched.map(x=>x.role.role)};
 });
 const totalListedSkills=listed.length,verifiedSkillCount=d13Items.filter(x=>x.verifiedInExperience).length,unverifiedSkillCount=totalListedSkills-verifiedSkillCount;
 const verificationRatio=totalListedSkills?Number((verifiedSkillCount/totalListedSkills).toFixed(2)):0,d13={totalListedSkills,verifiedSkillCount,unverifiedSkillCount,verificationRatio,items:d13Items};
 const activeSkillsCount=d13.items.filter(x=>String(x.recencyTier)==='active').length,agingSkillsCount=d13.items.filter(x=>String(x.recencyTier)==='aging').length,staleSkillsCount=d13.items.filter(x=>String(x.recencyTier)==='stale').length;
 const freshnessScore=totalListedSkills?clampScore((activeSkillsCount*100+agingSkillsCount*65+staleSkillsCount*30)/totalListedSkills):40,d14={activeSkillsCount,agingSkillsCount,staleSkillsCount,freshnessScore};
 const clusterMap=new Map<string,{skills:Array<string>;coOccurrenceCount:number}>();
 for(const role of roles){const roleVerifiedSkills=listed.filter(skill=>matchesSkillBoundary((role.bullets||new Array<string>()).join('\n'),skill));if(roleVerifiedSkills.length>=2){const sortedSkills=Array.from(new Set(roleVerifiedSkills)).sort((x,y)=>x.localeCompare(y)),clusterKey=sortedSkills.join(' + '),existing=clusterMap.get(clusterKey);if(existing)existing.coOccurrenceCount++;else clusterMap.set(clusterKey,{skills:sortedSkills,coOccurrenceCount:1});}}
 const clusters:IntegratedSkillClusterItem[]=Array.from(clusterMap.values()).sort((x,y)=>y.coOccurrenceCount-x.coOccurrenceCount).slice(0,5).map(({skills,coOccurrenceCount})=>({clusterName:skills.slice(0,3).join(' & '),skills,coOccurrenceCount,strengthScore:clampScore(50+skills.length*10+coOccurrenceCount*10)})),d15={clusterCount:clusters.length,clusters};
 const domainKeywords=uniqueRegexMatches(full,/\b(financial crime|aml|kyc|risk|compliance|fintech|banking|payments|cloud|kubernetes|react|typescript|machine learning|healthcare|supply chain|saas|security|audit|governance)\b/i),firstDomain=domainKeywords.at(0);
 const primaryDomain=firstDomain!==undefined?firstDomain:(resume.headline&&resume.headline.trim().length>0?resume.headline.trim():'General Professional'),secondaryDomains=domainKeywords.slice(1,4),domainDepthScore=clampScore(45+domainKeywords.length*8),domainNarrative=\`Primary focus in \${primaryDomain} supported by \${domainKeywords.length} domain signal(s).\`,d16={primaryDomain,secondaryDomains,domainKeywords,domainDepthScore,domainNarrative};
 const peopleManagementSignals=uniqueRegexMatches(full,/\b(mentored|managed|supervised|coached|hired|team of \d+|direct reports)\b/i).length,crossTeamScopeSignals=uniqueRegexMatches(full,/\b(cross-functional|enterprise-wide|global|stakeholders|executive|multi-region)\b/i).length,budgetOrPnlSignals=uniqueRegexMatches(full,/\b(budget|p&l|revenue|cost savings|roi|procurement)\b/i).length,leadershipScore=clampScore(35+peopleManagementSignals*15+crossTeamScopeSignals*12+budgetOrPnlSignals*15),d17={peopleManagementSignals,crossTeamScopeSignals,budgetOrPnlSignals,leadershipScore};
 const stakeholderKeywords=uniqueRegexMatches(full,/\b(product|engineering|legal|compliance|operations|leadership|clients|vendors|auditors|regulators)\b/i),collaborationCount=stakeholderKeywords.length,collaborationScore=clampScore(40+collaborationCount*10),d18={stakeholderKeywords,collaborationCount,collaborationScore};
 const roleTransitions:RoleTransitionDeltaItem[]=[];for(let i=1;i<roles.length;i++){const prev=roles.at(i-1)!,curr=roles.at(i)!,prevTitle=prev.role||'Role',currTitle=curr.role||'Role',delta=seniorityRank(currTitle)-seniorityRank(prevTitle),prevSkills=listed.filter(s=>matchesSkillBoundary((prev.bullets||new Array<string>()).join('\n'),s)),currSkills=listed.filter(s=>matchesSkillBoundary((curr.bullets||new Array<string>()).join('\n'),s)),overlap=skillOverlapRatio(prevSkills,currSkills),transitionType:RoleTransitionDeltaItem['transitionType']=delta>0?'promotion':delta<0?'step_down':overlap>=.35?'lateral':'pivot';roleTransitions.push({fromRole:prevTitle,toRole:currTitle,seniorityDelta:delta,skillOverlapRatio:overlap,transitionType});}
 const readinessScore=clampScore(55+roleTransitions.filter(t=>t.transitionType==='promotion'||t.transitionType==='lateral').length*15),d19={transitions:roleTransitions,readinessScore};
 const maxRank=roles.reduce((n,r)=>Math.max(n,seniorityRank(r.role||'')),2),inferredSeniority=rankToSeniorityLabel(maxRank),metricRegex=/(\d+(?:\.\d+)?%|\$\s?\d[\d,]*(?:\.\d+)?[kmb]?|₹\s?\d[\d,]*(?:\.\d+)?|\b\d+(?:\.\d+)?x\b|\b\d[\d,]+\s*(?:users|clients|cases|accounts|engineers|analysts|teams|hours|days|projects|tickets)\b)/i;
 const roleBreakdowns:RoleQualityBreakdownItem[]=roles.map((r,i)=>{const roleTitle=r.role||'Role',company=r.company||'Organization',durationMonths=Math.max(1,dates[i]?.months??1),seniorityLabel=rankToSeniorityLabel(seniorityRank(roleTitle)),bs=r.bullets||new Array<string>(),bulletCount=bs.length,quantifiedBulletCount=bs.filter(x=>metricRegex.test(x)).length,qualityScore=clampScore(40+Math.min(bulletCount,5)*6+Math.min(quantifiedBulletCount,3)*10);return {roleTitle,company,durationMonths,seniorityLabel,bulletCount,quantifiedBulletCount,qualityScore};});
 const averageRoleQuality=roleBreakdowns.length?Math.round(roleBreakdowns.reduce((n,r)=>n+r.qualityScore,0)/roleBreakdowns.length):0,d20={inferredSeniority,averageRoleQuality,roleBreakdowns};
 const contactFields=resume as MasterResume&{email?:string;phone?:string},email=contactFields.email??resume.contactInfo?.email,phone=contactFields.phone??resume.contactInfo?.phone;
 const hasContactEmail=Boolean(email&&email.trim().length>0),hasPhone=Boolean(phone&&phone.trim().length>0),hasSummary=Boolean(resume.summary&&resume.summary.trim().length>20),hasExperienceSection=roles.length>0,hasSkillsSection=listed.length>0,d05_educationAndAcademicDepth={items:edu},hasEducationSection=d05_educationAndAcademicDepth.items.length>0,parseabilityScore=clampScore([hasContactEmail,hasPhone,hasSummary,hasExperienceSection,hasSkillsSection,hasEducationSection].filter(Boolean).length*16.67),d21={hasContactEmail,hasPhone,hasSummary,hasExperienceSection,hasSkillsSection,hasEducationSection,parseabilityScore};
 const d03_tenureAndGapDiagnostics={gapCountOver3Months:gapCount,totalGapMonths:gapTotal},d10_quantificationDensity={densityPercentage:total?Math.round(quant/total*100):0},d01_experienceTimeline={careerArcSummary:count+' roles spanning '+years+' years ('+earliest+'–'+latest+').'};
 const dimensionObjections:RecruiterObjection[]=[];if(d10_quantificationDensity.densityPercentage<30)dimensionObjections.push({objection:'Low metric density in experience bullets',severity:'medium',honestCounterEvidence:'Review experience bullets for measurable outcomes already supported by the resume.'});if(gapCount>0)dimensionObjections.push({objection:'Employment gaps exceeding 3 months',severity:'medium',honestCounterEvidence:\`\${gapCount} gap(s), totaling \${gapTotal} months, are present in the parsed work history.\`});if(d13.verificationRatio<.5)dimensionObjections.push({objection:'Listed skills are not sufficiently evidenced in experience bullets',severity:'medium',honestCounterEvidence:\`\${verifiedSkillCount} of \${totalListedSkills} listed skills have supporting experience evidence.\`});const d22={objectionCount:dimensionObjections.length,objections:dimensionObjections};
 const prompts:ClaimVerificationPromptItem[]=[...d13.items.filter(x=>!x.verifiedInExperience).slice(0,3).map(x=>({claimText:x.skill,sourceSection:'Skills',riskLevel:'high' as const,verificationQuestion:\`Which project or role demonstrates hands-on production usage of \${x.skill}?\`})),...impacts.filter(x=>x.hasMetric&&x.impactScore>=70).slice(0,2).map(x=>({claimText:x.bulletText,sourceSection:x.roleTitle,riskLevel:'medium' as const,verificationQuestion:\`What baseline and measurement methodology produced the metric in "\${x.bulletText.slice(0,80)}"?\`}))],d23={promptCount:prompts.length,prompts};
 const issues:ConsistencyIssueItem[]=[...d13.items.filter(x=>!x.verifiedInExperience).slice(0,5).map(x=>({issueType:'unsubstantiated_skill' as const,severity:'medium' as const,description:\`Skill "\${x.skill}" is listed without supporting evidence in experience bullets.\`,affectedSnippet:x.skill})),...(gapCount>0?[{issueType:'date_gap' as const,severity:'medium' as const,description:\`Detected \${gapCount} employment gap(s) exceeding 3 months (\${gapTotal} months total).\`,affectedSnippet:d01_experienceTimeline.careerArcSummary}]:[]),...impacts.filter(x=>!x.hasMetric).slice(0,5).map(x=>({issueType:'metric_ambiguity' as const,severity:'low' as const,description:'Bullet describes responsibility without a measurable outcome or scale indicator.',affectedSnippet:x.bulletText}))];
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
 d11_ownershipAndAgencyTier:{dominantTier:dominant,...counts,agencyScore:clampScore(total?(counts.architected*100+counts.led*85+counts.executed*65+counts.assisted*40)/total:40)},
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
  const normalizedRaw = ` ${raw.toLowerCase().replace(/[^a-z]+/g, ' ').trim()} `;
  const fluffPhrasesRemoved = FLUFF_PHRASES.filter(phrase =>
    normalizedRaw.includes(` ${phrase.toLowerCase().replace(/[^a-z]+/g, ' ').trim()} `));
  const bulletsWithActionOrMetric = bullets.filter(item => ACTION_VERBS.test(item.originalText) || item.hasQuantifiedMetric).length;
  const signalToNoiseRatio = Math.round((bulletsWithActionOrMetric / Math.max(1, totalBullets)) * 100);
  const recentRole = resume.experiences[0];
  const recentBullets = bullets.filter(item => recentRole && item.roleTitle === recentRole.role);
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

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function asStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').map(item => item.trim()).filter(Boolean) : [];
}
function normalizeGeminiProfile(parsed: unknown, fallback: ResumeIntelligenceProfile, resume: MasterResume): ResumeIntelligenceProfile {
  const normalizedInput = normalizeInput(resume);
  const value = asObject(parsed);
  const layer1 = asObject(value.layer1_structural);
  const layer5 = asObject(value.layer5_archetype);
  const layer6 = asObject(value.layer6_swot);
  const layer8 = asObject(value.layer8_readability);
  const proposedBullets = Array.isArray(value.layer2_causality) ? value.layer2_causality : [];
  const bullets = buildCausality(resume, proposedBullets);
  const ownerBuilderCount = bullets.filter(item => item.ownershipTier === 'owner_builder').length;
  const contributorCount = bullets.filter(item => item.ownershipTier === 'contributor_executor').length;
  const passiveCount = bullets.filter(item => item.ownershipTier === 'passive_participant').length;
  const totalBullets = bullets.length;
  const skills = buildVerifiedSkills(resume, bullets);
  const raw = resume.rawText || '';
  const fluffPhrasesRemoved = fallback.layer1_structural.fluffPhrasesRemoved;
  const bulletsWithActionOrMetric = bullets.filter(item => ACTION_VERBS.test(item.originalText) || item.hasQuantifiedMetric).length;
  const signalToNoiseRatio = Math.round((bulletsWithActionOrMetric / Math.max(1, totalBullets)) * 100);
  const recentRole = resume.experiences[0];
  const recentBullets = bullets.filter(item => recentRole && item.roleTitle === recentRole.role);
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
  const objections: RecruiterObjection[] = Array.isArray(value.layer7_objections)
    ? value.layer7_objections.flatMap(item => {
      const row = asObject(item);
      if (typeof row.objection !== 'string' || typeof row.honestCounterEvidence !== 'string') return [];
      const severity = ['high', 'medium', 'low'].includes(String(row.severity)) ? row.severity as RecruiterObjection['severity'] : 'low';
      return [{ objection: row.objection, severity, honestCounterEvidence: row.honestCounterEvidence }];
    }) : [];
  const dimensionBullets = buildCausality(normalizedInput.resume, proposedBullets);
  const dimensions = buildDimensions(normalizedInput.resume, normalizedInput.roles, normalizedInput.dates, normalizedInput.listed, normalizedInput.bullets, normalizedInput.full, dimensionBullets, objections);
  const normalizedProfile: ResumeIntelligenceProfile = {
    ...fallback,
    analysisSource: 'gemini_structured',
    layer1_structural: {
      ...fallback.layer1_structural,
      progressionPattern: ['upward', 'lateral', 'pivot', 'early_career'].includes(String(layer1.progressionPattern))
        ? layer1.progressionPattern as ResumeIntelligenceProfile['layer1_structural']['progressionPattern']
        : fallback.layer1_structural.progressionPattern,
      verifiedExperienceYears: calculateNonOverlappingExperienceYears(resume),
      roleCount: resume.experiences.length,
      fluffPhrasesRemoved,
      signalToNoiseRatio
    },
    layer2_causality: bullets,
    layer3_ownership: { ownerBuilderCount, contributorCount, passiveCount, agencyScore: clampScore(((ownerBuilderCount + contributorCount * 0.5 + passiveCount * 0.1) / Math.max(1, totalBullets)) * 100) },
    layer4_skills: skills,
    layer5_archetype: {
      coreOperatingArchetype: typeof layer5.coreOperatingArchetype === 'string' ? layer5.coreOperatingArchetype : '',
      primaryRoleTracks: asStrings(layer5.primaryRoleTracks),
      adjacentTransferableTracks: asStrings(layer5.adjacentTransferableTracks)
    },
    layer6_swot: {
      strengths: asStrings(layer6.strengths), weaknesses: asStrings(layer6.weaknesses),
      opportunities: asStrings(layer6.opportunities), threats: asStrings(layer6.threats)
    },
    layer7_objections: objections,
    layer8_readability: {
      tenSecondClarityScore: clampScore(clarity),
      topThirdValueProposition: typeof layer8.topThirdValueProposition === 'string' ? layer8.topThirdValueProposition : (resume.headline || ''),
      structuralWarnings: fallback.layer8_readability.structuralWarnings
    },
    dimensions,
    verifiedDimensionCount: 24
  };
  assertAll24DimensionsPresent(normalizedProfile);
  return normalizedProfile;
}

const RESUME_INTELLIGENCE_JSON_SCHEMA = `{
  "resumeId": "string", "contentHash": "string", "analyzedAt": "ISO-8601 string",
  "analysisSource": "gemini_structured",
  "layer1_structural": {"verifiedExperienceYears": 0, "roleCount": 0, "progressionPattern": "upward|lateral|pivot|early_career", "fluffPhrasesRemoved": ["string"], "signalToNoiseRatio": 0},
  "layer2_causality": [{"bulletId":"string","originalText":"string","roleTitle":"string","recencyTier":"current_role|recent_3yr|older","problemBottleneck":"string","mechanismAction":"string","measurableDelta":"string|null","hasQuantifiedMetric":false,"ownershipTier":"owner_builder|contributor_executor|passive_participant"}],
  "layer3_ownership": {"ownerBuilderCount":0,"contributorCount":0,"passiveCount":0,"agencyScore":0},
  "layer4_skills": [{"skill":"string","status":"proven|claimed_only","supportingBulletIds":["string"],"recencyTier":"current_role|recent_3yr|older","evidenceScore":0}],
  "layer5_archetype": {"coreOperatingArchetype":"string","primaryRoleTracks":["string"],"adjacentTransferableTracks":["string"]},
  "layer6_swot": {"strengths":["string"],"weaknesses":["string"],"opportunities":["string"],"threats":["string"]},
  "layer7_objections": [{"objection":"string","severity":"high|medium|low","honestCounterEvidence":"string"}],
  "layer8_readability": {"tenSecondClarityScore":0,"topThirdValueProposition":"string","structuralWarnings":["string"]}
}`;

export async function analyzeResumeIntelligence(
  resumeId: string,
  resume: MasterResume,
  apiKey?: string,
  options: { force?: boolean } = {}
): Promise<ResumeIntelligenceProfile> {
  const contentHash = createResumeContentHash(resume);
  if (!options.force) {
    const cached = await getCachedResumeIntelligence(resumeId, contentHash);
    if (cached) { assertAll24DimensionsPresent(cached); return cached; }
  }
  const fallback = buildDeterministicProfile(resumeId, contentHash, resume);
  if (!apiKey?.trim() || typeof navigator !== 'undefined' && navigator.onLine === false) {
    assertAll24DimensionsPresent(fallback);
    await cacheResumeIntelligence(fallback).catch(() => undefined);
    return fallback;
  }
  try {
    const systemPrompt = `Analyze a resume into the exact JSON contract below. Use only evidence in the supplied resume. Do not invent facts, metrics, dates, qualifications, skills, or achievements. For every experience bullet, preserve bulletId and originalText exactly; populate problemBottleneck, mechanismAction, and measurableDelta only from that bullet. Populate layer5_archetype, layer6_swot and layer7_objections from documented evidence only. Return valid JSON matching this exact schema, with every field present: ${RESUME_INTELLIGENCE_JSON_SCHEMA}. Numeric values and classification fields are provisional; the application will recompute them deterministically.`;
    const userPrompt = `Resume ID: ${resumeId}\nResume content hash: ${contentHash}\nParsed resume JSON:\n${JSON.stringify({
      headline: resume.headline, summary: resume.summary, skills: resume.skills,
      experiences: resume.experiences.map(item => ({ role: item.role, company: item.company, startDate: item.startDate, endDate: item.endDate, isCurrent: item.isCurrent, bullets: item.bullets }))
    })}`;
    const raw = await callGeminiChat(systemPrompt, userPrompt, apiKey);
    const parsed = JSON.parse(raw.replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/, '').trim());
    const normalized = normalizeGeminiProfile(parsed, fallback, resume);
    assertAll24DimensionsPresent(normalized);
    await cacheResumeIntelligence(normalized).catch(() => undefined);
    return normalized;
  } catch {
    assertAll24DimensionsPresent(fallback);
    await cacheResumeIntelligence(fallback).catch(() => undefined);
    return fallback;
  }
}
