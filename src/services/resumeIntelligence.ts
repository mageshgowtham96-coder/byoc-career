import type { MasterResume } from '../types';
import type {
  CausalityBullet,
  OwnershipTier,
  RecencyTier,
  RecruiterObjection,
  ResumeIntelligenceProfile,
  VerifiedSkill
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
      const request = db!.transaction(RESUME_INTELLIGENCE_STORE_NAME, 'readonly')
        .objectStore(RESUME_INTELLIGENCE_STORE_NAME).get(`${resumeId}:${contentHash}`);
      request.onsuccess = () => resolve((request.result as StoredProfile | undefined)?.profile || null);
      request.onerror = () => reject(request.error || new Error('Resume intelligence cache read failed'));
    });
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function cacheResumeIntelligence(profile: ResumeIntelligenceProfile): Promise<void> {
  const key = `${profile.resumeId}:${profile.contentHash}`;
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

function clampScore(value: number): number {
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

function buildDeterministicProfile(resumeId: string, contentHash: string, resume: MasterResume): ResumeIntelligenceProfile {
  const bullets = buildCausality(resume, []);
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
    layer8_readability: { tenSecondClarityScore: clampScore(clarity), topThirdValueProposition: resume.headline || '', structuralWarnings: warnings }
  };
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function asStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').map(item => item.trim()).filter(Boolean) : [];
}
function normalizeGeminiProfile(parsed: unknown, fallback: ResumeIntelligenceProfile, resume: MasterResume): ResumeIntelligenceProfile {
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
  return {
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
    }
  };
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
    if (cached) return cached;
  }
  const fallback = buildDeterministicProfile(resumeId, contentHash, resume);
  if (!apiKey?.trim() || typeof navigator !== 'undefined' && navigator.onLine === false) {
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
    await cacheResumeIntelligence(normalized).catch(() => undefined);
    return normalized;
  } catch {
    await cacheResumeIntelligence(fallback).catch(() => undefined);
    return fallback;
  }
}
