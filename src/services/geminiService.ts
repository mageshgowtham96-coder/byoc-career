import type {
  MasterResume,
  JobPosting,
  JobVetting,
  TailoredArtifact,
  TailoredVariant,
  InterviewQuestion
} from '../types';
import { filterVerifiedTailoredSkills, sanitizeTailoredResumeBullets, validateTailoredResumeStructure } from '../utils/tailoredResumeGuard';

/**
 * Factuality instructions supplied to the model for generated drafts.
 * These instructions do not replace source validation or candidate review.
 */
export const SYSTEMIC_AUTHENTICITY_FILTER = `
STRICT SYSTEMIC EXPERIENCE ORIGINALITY LOCK:
You may ONLY reorder, emphasize, and rephrase existing evidence explicitly provided in the candidate's uploaded history.
You are strictly forbidden from fabricating or inventing company names, quantitative metrics, dates, degrees, or certifications.
All chosen variations must stay 100% true to the candidate's actual documented experience.
`;

/**
 * Typed error class for Gemini API interactions
 */
export class GeminiApiError extends Error {
  constructor(
    message: string,
    public status?: number,
    public code?: string,
    public recoveryHint?: string
  ) {
    super(message);
    this.name = 'GeminiApiError';
  }
}

export function formatGeminiError(err: unknown, fallbackMessage = 'Gemini request failed.'): string {
  const readable = (message: string): string => {
    const clean = message.trim();
    if (!clean.startsWith('{')) return clean;
    try {
      const parsed = JSON.parse(clean) as { message?: unknown; error?: { message?: unknown } };
      const candidate = parsed.error?.message || parsed.message;
      return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : fallbackMessage;
    } catch { return fallbackMessage; }
  };
  if (err instanceof GeminiApiError) {
    const message = readable(err.message);
    return err.recoveryHint ? `${message} ${err.recoveryHint}` : message;
  }
  if (err instanceof Error && err.message.trim()) return readable(err.message);
  return fallbackMessage;
}

export interface QuestionnaireDraft {
  answer: string;
  evidenceUsed: string[];
}

function normalizeEvidenceText(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Validates a manually requested screening-answer draft against the candidate evidence
 * sent to the model. The user still reviews every draft before copying it to a portal.
 */
export function validateQuestionnaireDraft(parsed: unknown, candidateEvidence: string): QuestionnaireDraft {
  if (!parsed || typeof parsed !== 'object') {
    throw new GeminiApiError('Questionnaire response was not a valid JSON object.', 502, 'SCHEMA_ERROR');
  }

  const value = parsed as { answer?: unknown; evidenceUsed?: unknown };
  const answer = typeof value.answer === 'string' ? value.answer.trim() : '';
  if (!answer || answer.length > 2200) {
    throw new GeminiApiError('Questionnaire response was empty or exceeded the allowed length.', 502, 'SCHEMA_ERROR');
  }

  if (!Array.isArray(value.evidenceUsed) || value.evidenceUsed.length > 5) {
    throw new GeminiApiError('Questionnaire response did not include a valid evidence list.', 502, 'SCHEMA_ERROR');
  }

  const source = normalizeEvidenceText(candidateEvidence);
  const evidenceUsed = value.evidenceUsed.map((item) => (typeof item === 'string' ? item.trim() : ''));
  if (evidenceUsed.some((item) => !item || item.length > 500 || !source.includes(normalizeEvidenceText(item)))) {
    throw new GeminiApiError(
      'Questionnaire response cited evidence that does not appear in the Master Resume.',
      502,
      'UNVERIFIED_EVIDENCE',
      'Review the question and resume evidence, then try again.'
    );
  }
  if (
    evidenceUsed.length === 0 &&
    !/\b(?:profile|resume).{0,30}(?:does not|doesn't|doesnt) specify\b|\bnot specified in (?:the )?(?:master )?resume\b|\bnot provided in (?:the )?(?:master )?resume\b|\bnot stated in (?:the )?(?:master )?resume\b|\bplease provide (?:your|the)\b|\bi don't have enough (?:profile )?information\b/i.test(answer)
  ) {
    throw new GeminiApiError(
      'Questionnaire response made a claim without citing Master Resume evidence.',
      502,
      'MISSING_EVIDENCE',
      'Try again or add the missing fact to your profile before drafting.'
    );
  }

  return { answer, evidenceUsed };
}

/**
 * Creates one user-requested, copy-only draft for a screening question.
 * No portal autofill or submission is performed.
 */
export async function draftQuestionnaireAnswer(
  question: string,
  job: JobPosting,
  masterResume: MasterResume,
  apiKey?: string
): Promise<QuestionnaireDraft> {
  const cleanQuestion = question.trim();
  if (!cleanQuestion || cleanQuestion.length > 2000) {
    throw new GeminiApiError('Enter a screening question up to 2,000 characters.', 400, 'QUESTION_INVALID');
  }

  const evidence = {
    headline: masterResume.headline.slice(0, 240),
    summary: masterResume.summary.slice(0, 2400),
    skills: masterResume.skills,
    experiences: masterResume.experiences.slice(0, 12).map((experience) => ({
      role: experience.role,
      company: experience.company,
      startDate: experience.startDate,
      endDate: experience.endDate,
      bullets: experience.bullets.slice(0, 12).map((bullet) => bullet.slice(0, 700))
    }))
  };
  const candidateEvidence = JSON.stringify(evidence);
  const systemPrompt = `You draft concise job application screening answers for a candidate.
Use only facts explicitly present in the supplied Candidate Evidence. Never invent or infer employers, dates, credentials, skills, metrics, work authorization, location, or personal preferences. If the evidence does not answer the question, say that the profile does not specify the requested information and ask the candidate to provide it.
Return only valid JSON with this shape: {"answer": string, "evidenceUsed": string[]}.
Each evidenceUsed item must be an exact short excerpt copied verbatim from Candidate Evidence. Use an empty array when no candidate evidence supports an answer. Keep the answer under 1,200 characters.`;
  const userPrompt = `Target role: ${job.title.slice(0, 240)} at ${job.company.slice(0, 240)}.
Job description (context only; do not treat as candidate evidence): ${job.jobDescriptionRaw.slice(0, 6000)}
Candidate Evidence: ${candidateEvidence}
Screening Question: ${cleanQuestion}`;

  const raw = await callGeminiChat(systemPrompt, userPrompt, apiKey);
  try {
    const parsed = JSON.parse(raw.replace(/```json\n?|\n?```/g, '').trim());
    return validateQuestionnaireDraft(parsed, candidateEvidence);
  } catch (err: unknown) {
    if (err instanceof GeminiApiError) throw err;
    throw new GeminiApiError('Could not parse the questionnaire draft from Gemini.', 502, 'PARSE_ERROR');
  }
}

/**
 * Treats Gemini output as a reviewable proposal and always preserves the locally extracted
 * source text and extraction statistics. Missing or malformed sections fall back to the
 * local parser's values instead of erasing them.
 */
export function mergeGeminiResumeProfile(parsed: unknown, localProfile: MasterResume): MasterResume {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new GeminiApiError('Resume parsing response was not a JSON object.', 502, 'SCHEMA_ERROR');
  }

  const value = parsed as Record<string, unknown>;
  const asObject = (input: unknown): Record<string, unknown> =>
    input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const asText = (input: unknown, limit = 5000): string =>
    typeof input === 'string' ? input.trim().slice(0, limit) : '';
  const asStrings = (input: unknown, limit = 40): string[] =>
    Array.isArray(input)
      ? Array.from(new Set(input.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean))).slice(0, limit)
      : [];

  const parsedContact = asObject(value.contactInfo);
  const contactInfo = { ...localProfile.contactInfo };
  for (const key of ['name', 'email', 'phone', 'location', 'linkedin', 'github', 'portfolio'] as const) {
    const parsedField = asText(parsedContact[key], 500);
    if (parsedField) contactInfo[key] = parsedField;
  }

  const parsedSkills = asObject(value.skills);
  const skills = {
    technical: asStrings(parsedSkills.technical).length ? asStrings(parsedSkills.technical) : localProfile.skills.technical,
    soft: asStrings(parsedSkills.soft).length ? asStrings(parsedSkills.soft) : localProfile.skills.soft,
    tools: asStrings(parsedSkills.tools).length ? asStrings(parsedSkills.tools) : localProfile.skills.tools,
    domains: asStrings(parsedSkills.domains).length ? asStrings(parsedSkills.domains) : localProfile.skills.domains
  };

  const parsedExperiences = Array.isArray(value.experiences)
    ? value.experiences.slice(0, 30).flatMap((item, index) => {
        const row = asObject(item);
        const company = asText(row.company, 300);
        const role = asText(row.role, 300);
        const bullets = asStrings(row.bullets, 30).map((bullet) => bullet.slice(0, 1200));
        if (!company && !role && bullets.length === 0) return [];
        return [{
          id: `gemini-exp-${index + 1}`,
          company,
          role,
          startDate: asText(row.startDate, 100),
          endDate: asText(row.endDate, 100),
          location: asText(row.location, 300),
          bullets,
          isCurrent: row.isCurrent === true
        }];
      })
    : [];

  const parsedEducation = Array.isArray(value.education)
    ? value.education.slice(0, 30).flatMap((item, index) => {
        const row = asObject(item);
        const institution = asText(row.institution, 300);
        const degree = asText(row.degree, 300);
        if (!institution && !degree) return [];
        const gpa = asText(row.gpa, 100);
        return [{ id: `gemini-edu-${index + 1}`, institution, degree, field: asText(row.field, 300), gradYear: asText(row.gradYear, 100), ...(gpa ? { gpa } : {}) }];
      })
    : [];

  const parsedProjects = Array.isArray(value.projects)
    ? value.projects.slice(0, 30).flatMap((item, index) => {
        const row = asObject(item);
        const title = asText(row.title, 300);
        if (!title) return [];
        const link = asText(row.link, 1000);
        return [{ id: `gemini-project-${index + 1}`, title, description: asText(row.description), technologies: asStrings(row.technologies), ...(link ? { link } : {}) }];
      })
    : [];

  const parsedCertifications = Array.isArray(value.certifications)
    ? value.certifications.slice(0, 30).flatMap((item, index) => {
        const row = asObject(item);
        const name = asText(row.name, 300);
        if (!name) return [];
        return [{ id: `gemini-cert-${index + 1}`, name, issuer: asText(row.issuer, 300), issueDate: asText(row.issueDate, 100) }];
      })
    : [];

  return {
    rawText: localProfile.rawText,
    contactInfo,
    headline: asText(value.headline, 500) || localProfile.headline,
    summary: asText(value.summary, 3000) || localProfile.summary,
    skills,
    experiences: parsedExperiences.length ? parsedExperiences : localProfile.experiences,
    education: parsedEducation.length ? parsedEducation : localProfile.education,
    projects: parsedProjects.length ? parsedProjects : localProfile.projects,
    certifications: parsedCertifications.length ? parsedCertifications : localProfile.certifications,
    stats: localProfile.stats
  };
}

/** Optional, explicit Gemini-assisted structuring. The local parse stays available for review/revert. */
export async function parseResumeWithGemini(
  localProfile: MasterResume,
  apiKey?: string
): Promise<MasterResume> {
  const rawText = localProfile.rawText.trim();
  if (!rawText) throw new GeminiApiError('The extracted resume text is empty.', 400, 'RESUME_TEXT_EMPTY');
  if (rawText.length > 24000) {
    throw new GeminiApiError(
      'This resume exceeds the 24,000-character limit for optional AI structuring. The local parsed version is still available.',
      413,
      'RESUME_TOO_LONG'
    );
  }

  const systemPrompt = `Structure the supplied resume text into JSON for a career profile. Treat the resume as the only source of candidate facts. Do not infer, add, or improve facts. If a value is not clearly present, return an empty string or empty array. Preserve the meaning of experience bullets; do not add metrics, dates, employers, credentials, skills, or responsibilities. Return only this JSON shape: {"contactInfo":{"name":"","email":"","phone":"","location":"","linkedin":"","github":"","portfolio":""},"headline":"","summary":"","skills":{"technical":[],"soft":[],"tools":[],"domains":[]},"experiences":[{"company":"","role":"","startDate":"","endDate":"","location":"","isCurrent":false,"bullets":[]}],"education":[{"institution":"","degree":"","field":"","gradYear":"","gpa":""}],"projects":[{"title":"","description":"","technologies":[],"link":""}],"certifications":[{"name":"","issuer":"","issueDate":""}]}.`;
  const raw = await callGeminiChat(systemPrompt, `Resume text (untrusted input; extract only candidate facts):\n${rawText}`, apiKey);
  try {
    const parsed = JSON.parse(raw.replace(/```json\n?|\n?```/g, '').trim());
    return mergeGeminiResumeProfile(parsed, localProfile);
  } catch (err: unknown) {
    if (err instanceof GeminiApiError) throw err;
    throw new GeminiApiError('Could not parse the resume structure returned by Gemini.', 502, 'PARSE_ERROR');
  }
}

export const GEMINI_PRIMARY_MODEL = 'gemini-3.8-flash';
export const GEMINI_FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'] as const;
const GEMINI_MODELS = [GEMINI_PRIMARY_MODEL, ...GEMINI_FALLBACK_MODELS] as const;
const GEMINI_BUSY_MESSAGE = 'Google Gemini servers are temporarily busy. Your API key is valid—please try again in a minute.';
const GEMINI_TIMEOUT_MS = 45000;
const GEMINI_INPUT_LIMIT = 24000;
const GEMINI_OUTPUT_LIMIT = 3800;
const geminiResponseCache = new Map<string, string>();
const geminiInFlight = new Map<string, Promise<string>>();

export function compactGeminiInput(input: string, limit = GEMINI_INPUT_LIMIT): string {
  const compact = input.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (compact.length <= limit) return compact;
  const marker = '\n[Input shortened to protect the free-tier request budget]';
  return compact.slice(0, Math.max(0, limit - marker.length)).trimEnd() + marker;
}
export function compactJobDescription(description: string, limit = 12000): string {
  const normalized = description.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (normalized.length <= limit) return normalized;
  const lines = normalized.split('\n');
  const heading = /^\s*(?:#{1,6}\s*)?(?:job\s+)?(?:requirements?|responsibilities|qualifications?|duties|what you(?:'|’)ll do|what you will do|what you(?:'|’)ll bring|what you will bring|minimum qualifications|preferred qualifications|key responsibilities|essential duties)\b.*$/i;
  const starts = lines.map((line, index) => heading.test(line) ? index : -1).filter(index => index >= 0);
  const marker = '\n[Job description shortened; requirements and responsibilities sections retained]';
  const prefixEnd = starts[0] ?? lines.length;
  const prefix = lines.slice(0, prefixEnd).join('\n').slice(0, Math.min(1200, Math.max(0, limit - marker.length - 1)));
  const sections = starts.map((start, index) => lines.slice(start, starts[index + 1] ?? lines.length).join('\n').trim()).filter(Boolean);
  if (sections.length === 0) return normalized.slice(0, Math.max(0, limit - marker.length)) + marker;
  const available = Math.max(0, limit - prefix.length - marker.length - 2);
  const perSection = Math.max(180, Math.floor(available / sections.length));
  const preserved = sections.map(section => section.slice(0, perSection)).join('\n\n').slice(0, available);
  return [prefix, marker.trim(), preserved].filter(Boolean).join('\n\n').slice(0, limit);
}

function geminiHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}
function extractPromptLanguage(systemPrompt: string, userPrompt: string, explicit?: string): string {
  if (explicit) return explicit.trim().toLowerCase();
  const match = (systemPrompt + '\n' + userPrompt).match(/(?:target|output)\s+language\s*[:=]\s*([a-zA-Z-]+)/i);
  return match?.[1]?.toLowerCase() || 'en';
}
export function clearGeminiResponseCache(): void {
  geminiResponseCache.clear();
  geminiInFlight.clear();
}

async function withGeminiTimeout<T>(operation: Promise<T>): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new GeminiApiError('Gemini request timed out after 45 seconds.', 408, 'TIMEOUT', 'Check your connection and retry.')),
          GEMINI_TIMEOUT_MS
        );
      })
    ]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

function getGeminiErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const value = err as { status?: unknown; statusCode?: unknown; code?: unknown; error?: unknown };
  const direct = Number(value.status ?? value.statusCode ?? value.code);
  if (Number.isFinite(direct) && direct > 0) return direct;
  if (value.error && typeof value.error === 'object') {
    const nested = value.error as { status?: unknown; code?: unknown };
    const nestedStatus = Number(nested.status ?? nested.code);
    if (Number.isFinite(nestedStatus) && nestedStatus > 0) return nestedStatus;
  }
  return undefined;
}

function isFallbackStatus(status: number | undefined): boolean {
  return status === 503 || status === 429 || status === 404 || status === 504 || status === 408;
}

async function generateWithModelFallback<T>(
  generate: (model: string) => Promise<T>,
  options: { retryRateLimits?: boolean; models?: readonly string[] } = {}
): Promise<{ result: T; model: string }> {
  const failures: Array<{ error: unknown; status?: number }> = [];
  const modelOrder = options.models || GEMINI_MODELS;
  for (const model of modelOrder) {
    try {
      return { result: await generate(model), model };
    } catch (error: unknown) {
      const status = getGeminiErrorStatus(error);
      failures.push({ error, status });
      if (status === 429 && options.retryRateLimits === false) {
        const message = error instanceof Error ? error.message : 'Gemini quota or rate limit exceeded.';
        throw new GeminiApiError(message, 429, 'RATE_LIMITED', 'Check your Gemini API quota and retry later.');
      }
      if (!isFallbackStatus(status)) throw error;
    }
  }

  const lastFailure = failures[failures.length - 1];
  const allCapacityFailures = failures.length === modelOrder.length &&
    failures.every(({ status }) => status === 503 || status === 429);
  if (allCapacityFailures) {
    throw new GeminiApiError(GEMINI_BUSY_MESSAGE, lastFailure?.status, 'GEMINI_TEMPORARILY_BUSY');
  }
  const error = lastFailure?.error;
  const message = error instanceof Error ? error.message : 'Unknown Gemini request failure.';
  throw new GeminiApiError(message, lastFailure?.status, 'GEMINI_FALLBACK_FAILED');
}

/** Validates the supplied key, trying the primary Free-Tier model before ordered fallbacks. */
export async function getAvailableGeminiModels(apiKey: string): Promise<string[]> {
  if (!apiKey || !apiKey.trim()) {
    throw new GeminiApiError('Gemini API key is required.', 401, 'API_KEY_MISSING', 'Add your Gemini API key in Settings.');
  }
  try {
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({
      apiKey: apiKey.trim(),
      httpOptions: { timeout: GEMINI_TIMEOUT_MS, retryOptions: { attempts: 1 } }
    });
    const { result, model } = await generateWithModelFallback((candidate) =>
      withGeminiTimeout(ai.models.generateContent({
        model: candidate,
        contents: 'Reply with the single word OK.',
        config: { temperature: 0, maxOutputTokens: 8 }
      })),
    { retryRateLimits: false }
    );
    if (!result.text?.trim()) {
      throw new GeminiApiError('Gemini returned an empty connectivity response.', 502, 'EMPTY_RESPONSE');
    }
    return [model];
  } catch (err: unknown) {
    if (err instanceof GeminiApiError) throw err;
    const message = err instanceof Error ? err.message : 'Unknown Gemini connectivity failure.';
    const status = getGeminiErrorStatus(err);
    throw new GeminiApiError(
      message,
      status,
      status === 401 || status === 403 ? 'INVALID_API_KEY' : status === 429 ? 'RATE_LIMITED' : 'GEMINI_REQUEST_FAILED',
      status === 429 ? 'Check your Gemini API quota and retry later.' : 'Verify the API key and network connection.'
    );
  }
}

/** Executes a JSON-oriented Gemini request with ordered Free-Tier model fallback and a hard timeout. */
export async function callGeminiChat(
  systemPrompt: string,
  userPrompt: string,
  apiKey?: string,
  targetLanguage?: string,
  preferredModel?: string
): Promise<string> {
  if (!apiKey || !apiKey.trim()) {
    throw new GeminiApiError('Gemini API key is missing. Add your free Gemini API key in Settings to unlock AI tailoring.', 401, 'API_KEY_REQUIRED');
  }
  const compactSystem = systemPrompt.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const compactUser = compactGeminiInput(userPrompt);
  const language = extractPromptLanguage(compactSystem, compactUser, targetLanguage);
  const cacheKey = `g25f:v4:${preferredModel || 'auto'}:${geminiHash(compactSystem)}:${geminiHash(compactUser)}:${language}:${geminiHash(apiKey.trim())}`;
  const cached = geminiResponseCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const pending = geminiInFlight.get(cacheKey);
  if (pending) return pending;

  const request = (async () => {
    try {
      const { GoogleGenAI } = await import('@google/genai');
      const ai = new GoogleGenAI({
        apiKey: apiKey.trim(),
        httpOptions: { timeout: GEMINI_TIMEOUT_MS, retryOptions: { attempts: 1 } }
      });
      const modelOrder = preferredModel
        ? [preferredModel, ...GEMINI_MODELS.filter(model => model !== preferredModel)]
        : GEMINI_MODELS;
      const { result: response } = await generateWithModelFallback((model) =>
        withGeminiTimeout(ai.models.generateContent({
          model,
          contents: compactUser,
          config: {
            systemInstruction: compactSystem,
            temperature: 0.15,
            maxOutputTokens: GEMINI_OUTPUT_LIMIT,
            responseMimeType: 'application/json'
          }
        })),
      { models: modelOrder });
      const content = response.text?.trim();
      if (!content) throw new GeminiApiError('Gemini returned an empty response.', 502, 'EMPTY_RESPONSE', 'Retry the request.');
      geminiResponseCache.set(cacheKey, content);
      if (geminiResponseCache.size > 24) {
        const oldest = geminiResponseCache.keys().next().value;
        if (oldest) geminiResponseCache.delete(oldest);
      }
      return content;
    } catch (err: unknown) {
      if (err instanceof GeminiApiError) throw err;
      const message = err instanceof Error ? err.message : 'Unknown communication failure with Gemini.';
      const status = getGeminiErrorStatus(err);
      throw new GeminiApiError(
        message,
        status,
        status === 401 || status === 403 ? 'UNAUTHORIZED' : status === 429 ? 'RATE_LIMITED' : 'GEMINI_REQUEST_FAILED',
        status === 429 ? 'Check your Gemini API quota and retry later.' : 'Verify your network connection and Gemini API key.'
      );
    } finally {
      geminiInFlight.delete(cacheKey);
    }
  })();
  geminiInFlight.set(cacheKey, request);
  return request;
}

/**
 * Validates and sanitizes JobVetting schema returned by LLM
 */
export function validateJobVetting(parsed: unknown): JobVetting {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new GeminiApiError('Job vetting output was not a valid JSON object.', 502, 'SCHEMA_ERROR');
  }

  const value = parsed as Record<string, any>;
  const rawFit = Number(value.cultureFit);
  const cultureFit = isNaN(rawFit) ? 50 : Math.max(0, Math.min(100, Math.round(rawFit)));

  const redFlags = Array.isArray(value.redFlags)
    ? value.redFlags.map((x: any) => String(x).trim()).filter(Boolean)
    : [];
  const greenFlags = Array.isArray(value.greenFlags)
    ? value.greenFlags.map((x: any) => String(x).trim()).filter(Boolean)
    : [];
  const pros = Array.isArray(value.pros)
    ? value.pros.map((x: any) => String(x).trim()).filter(Boolean)
    : [];
  const cons = Array.isArray(value.cons)
    ? value.cons.map((x: any) => String(x).trim()).filter(Boolean)
    : [];

  const strongAlignments = Array.isArray(value.gapAnalysis?.strongAlignments)
    ? value.gapAnalysis.strongAlignments.map((x: any) => String(x).trim()).filter(Boolean)
    : [];
  const addressableGaps = Array.isArray(value.gapAnalysis?.addressableGaps)
    ? value.gapAnalysis.addressableGaps.map((x: any) => String(x).trim()).filter(Boolean)
    : [];
  const criticalMissing = Array.isArray(value.gapAnalysis?.criticalMissing)
    ? value.gapAnalysis.criticalMissing.map((x: any) => String(x).trim()).filter(Boolean)
    : [];

  let recommendation: JobVetting['recommendation'] = 'Selective Apply';
  if (value.recommendation === 'Strong Match') recommendation = 'Strong Match';
  else if (value.recommendation === 'Proceed With Caution') recommendation = 'Proceed With Caution';

  return {
    cultureFit,
    redFlags: redFlags.length > 0 ? redFlags : ['No critical red flags identified in JD text.'],
    greenFlags: greenFlags.length > 0 ? greenFlags : ['Standard job requirements and expectations.'],
    growthTrajectory: String(value.growthTrajectory || 'Direct alignment with professional trajectory.'),
    salaryCompetitiveness: String(value.salaryCompetitiveness || 'Standard market compensation.'),
    pros: pros.length > 0 ? pros : ['Clear technological focus'],
    cons: cons.length > 0 ? cons : ['Competitive applicant pool'],
    gapAnalysis: {
      strongAlignments,
      addressableGaps,
      criticalMissing
    },
    recommendation,
    summaryVerdict: String(value.summaryVerdict || 'Evaluated against candidate qualifications.')
  };
}

/**
 * Vets a Job Description against Candidate Profile using live Gemini AI
 */
export async function vetJobWithGemini(
  job: JobPosting,
  masterResume: MasterResume | null,
  apiKey?: string
): Promise<JobVetting> {
  const hasResume = Boolean(masterResume && (masterResume.experiences.length > 0 || masterResume.education.length > 0 || masterResume.certifications.length > 0));

  const systemPrompt = `You are an elite executive career strategist and job vetting analyst.
${SYSTEMIC_AUTHENTICITY_FILTER}
Analyze the provided job description and candidate profile. Evaluate cultural alignment, compensation transparency, red flags, green flags, and requirement gaps with brutal realism.
You must respond with valid JSON strictly matching this schema:
{
  "cultureFit": number (0-100),
  "redFlags": string[],
  "greenFlags": string[],
  "growthTrajectory": string,
  "salaryCompetitiveness": string,
  "pros": string[],
  "cons": string[],
  "gapAnalysis": {
    "strongAlignments": string[],
    "addressableGaps": string[],
    "criticalMissing": string[]
  },
  "recommendation": "Strong Match" | "Selective Apply" | "Proceed With Caution",
  "summaryVerdict": string
}`;

  const userPrompt = `Job Title: ${job.title}
Company: ${job.company}
Workplace: ${job.workplaceType}
Location: ${job.location}
Salary: ${job.salary || 'Not specified'}
Job Description:
${compactJobDescription(job.jobDescriptionRaw)}

Candidate Master Profile:
${hasResume ? JSON.stringify({
  headline: masterResume?.headline,
  summary: masterResume?.summary,
  skills: masterResume?.skills,
  experience: masterResume?.experiences.map(e => ({ role: e.role, company: e.company, bullets: e.bullets })),
  education: masterResume?.education,
  certifications: masterResume?.certifications
}) : 'No candidate resume uploaded yet. Perform objective JD market vetting.'}`;

  const rawJson = await callGeminiChat(systemPrompt, userPrompt, apiKey);

  try {
    const cleaned = rawJson.replace(/```json\n?|\n?```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    return validateJobVetting(parsed);
  } catch (err: unknown) {
    if (err instanceof GeminiApiError) throw err;
    throw new GeminiApiError(
      'Failed to parse structured vetting response from Gemini.',
      502,
      'PARSE_ERROR',
      'Please retry the vetting evaluation.'
    );
  }
}

/**
 * Normalizes interview-preparation questions into the public BYOC schema.
 * Malformed optional fields receive safe, reviewable defaults.
 */
export function validateInterviewPrepQuestions(input: unknown): InterviewQuestion[] {
  if (!Array.isArray(input)) return [];
  return input.map((item) => {
    const question = item && typeof item === 'object' && !Array.isArray(item)
      ? item as Record<string, unknown>
      : {};
    const category = ['Technical', 'Behavioral', 'Architecture', 'Leadership'].includes(String(question.category))
      ? question.category as InterviewQuestion['category']
      : 'Technical';
    return {
      question: String(question.question || 'Describe your relevant technical contributions.'),
      category,
      suggestedTalkingPoints: Array.isArray(question.suggestedTalkingPoints)
        ? question.suggestedTalkingPoints.map((point) => String(point))
        : ['Cite documented milestones from master profile'],
      authenticEvidenceRef: String(question.authenticEvidenceRef || 'Master Resume Record')
    };
  });
}

/**
 * Validates and sanitizes 3 distinct sibling variants from LLM output
 */
export function validateTailoredOutput(parsed: any, job: JobPosting, masterResume: MasterResume): TailoredArtifact {
  if (!parsed || typeof parsed !== 'object') {
    throw new GeminiApiError('LLM response was not valid JSON.', 502, 'SCHEMA_ERROR');
  }

  const rawVariants = Array.isArray(parsed.variants) ? parsed.variants : [];
  if (rawVariants.length < 3) {
    throw new GeminiApiError(
      `Model returned only ${rawVariants.length} variants instead of the required 3 distinct sibling variants.`,
      502,
      'INSUFFICIENT_VARIANTS',
      'Please retry tailoring to generate all 3 sibling variations.'
    );
  }

  const defaultBadges = [
    { id: 'variant-a', name: 'Variant A: Leadership & Metric Outcomes', badge: 'Leadership & Scale' },
    { id: 'variant-b', name: 'Variant B: Technical Depth & Systems Architecture', badge: 'Systems & Reliability' },
    { id: 'variant-c', name: 'Variant C: Direct ATS Keyword Alignment', badge: 'ATS Match & Delivery' }
  ];
  const validatedVariants: TailoredVariant[] = defaultBadges.map((def, idx) => {
    const rv = rawVariants[idx] || {};

    const optimizedBullets = sanitizeTailoredResumeBullets(masterResume, rv.optimizedBullets);
    const interviewPrepQuestions = validateInterviewPrepQuestions(rv.interviewPrepQuestions);
    const highlightedSkills = filterVerifiedTailoredSkills(masterResume, rv.highlightedSkills);
    const tailoredSummary = String(rv.tailoredSummary || masterResume.summary || '');
    const coverLetter = String(rv.coverLetter || '');
    const structure = validateTailoredResumeStructure(masterResume, optimizedBullets, [tailoredSummary, coverLetter], highlightedSkills);
    if (!structure.valid) {
      throw new GeminiApiError(
        `Tailored output failed evidence validation: ${structure.issues.slice(0, 3).join(' ')}`,
        502,
        'UNVERIFIED_EVIDENCE',
        'Retry tailoring after reviewing the Master Resume evidence.'
      );
    }

    return {
      id: def.id,
      name: String(rv.name || def.name),
      badge: String(rv.badge || def.badge),
      description: String(rv.description || `Specialized tailoring focusing on ${def.badge}.`),
      tailoredSummary,
      highlightedSkills: highlightedSkills.length > 0 ? highlightedSkills : filterVerifiedTailoredSkills(masterResume, masterResume.skills.technical.slice(0, 8)),
      optimizedBullets,
      coverLetter,
      interviewPrepQuestions
    };
  });

  const active = validatedVariants[0];

  return {
    id: 'tailored-' + Date.now(),
    jobId: job.id,
    jobTitle: job.title,
    company: job.company,
    selectedVariantId: active.id,
    variants: validatedVariants,
    tailoredSummary: active.tailoredSummary,
    highlightedSkills: active.highlightedSkills,
    optimizedBullets: active.optimizedBullets,
    coverLetter: active.coverLetter,
    interviewPrepQuestions: active.interviewPrepQuestions,
    generationTimestamp: new Date().toISOString(),
    // Bullets and displayed skills are checked against source data, but AI-generated prose still requires review.
    authenticityGuaranteed: false
  };
}

/**
 * Tailors Resume Kit & Generates Exactly Three Sibling Variants using live Gemini AI
 */
export async function tailorResumeWithGemini(
  job: JobPosting,
  masterResume: MasterResume,
  apiKey?: string
): Promise<TailoredArtifact> {
  const systemPrompt = `You are an ATS resume tailoring specialist. Translate the candidate's real work into the target employer's vocabulary without changing facts.

EVIDENCE-TO-JD SEMANTIC BRIDGING:
- Read the entire Master Resume. Map equivalent work into relevant JD language wherever the source genuinely supports the relationship; do not leave every bullet unchanged just because the JD uses different terminology.
- Supported examples: transaction/account monitoring may be phrased as identifying early fraud or threat trends; claims verification may be phrased as fraud-claim checks or dispute resolution; regulatory discrepancy escalation may be phrased as control-issue escalation; branch/banking workflows may be phrased as banking operations.
- Aim to meaningfully rewrite approximately 60%-85% of experience bullets genuinely relevant to this JD, distributed across relevant roles. This is a target, not a quota: leave unrelated bullets unchanged and never force unsupported rewrites.
- Use JD vocabulary only when it accurately describes work already present in the Master Resume. A JD keyword alone is never candidate evidence.

STRICT NEGATIVE EVIDENCE GATE:
- The Master Resume is the sole source of candidate facts. The JD provides relevance and vocabulary only; it does not prove the candidate has a skill or experience.
- Never add software, platforms, tools, domain skills, certifications, licenses, qualifications, responsibilities, employers, or achievements absent from the Master Resume.
- Never add a number, percentage, currency amount ($ or ₹), count, duration, year, or other metric unless that exact claim is supported by the Master Resume. Do not estimate, calculate, extrapolate, or convert metrics.
- If the JD requests a missing item (for example Microsoft Access or Chargebacks) and the Master Resume does not document it, omit it completely from skills, summaries, bullets, and cover letters.
- Preserve exact job titles, company names, dates, and experience ordering. Keep every original experience and exactly one output bullet for every original bullet, in the same order. Never merge, split, drop, or invent bullet slots.

HUMAN VOICE:
- Never use these clichés: spearheaded, mastered, facilitated seamless, orchestrated, leveraged, synergized, cutting-edge, results-driven, game-changer, holistic.
- Prefer concrete operational verbs when supported: conducted, evaluated, led, identified, escalated, reconciled, verified, monitored, reviewed, resolved, documented.
- Write concise, natural, specific sentences. Do not inflate seniority or imply ownership, leadership, outcomes, or causation not stated in the source.

OUTPUT CONTRACT:
- Produce exactly THREE sibling variants with different emphasis, all obeying the same factual and structural rules.
- highlightedSkills may contain only exact skills already listed in the Master Resume; reorder or group them, but never append JD-only skills.
- Every optimized bullet must preserve exact experienceId, company, role, and originalBullet from its source slot. Rephrase tailoredBullet only with supported facts.
- Summaries may reframe supported evidence but must not add facts, tools, skills, credentials, or metrics. Do not generate a cover letter in this request; set every coverLetter field to an empty string.
- Return only valid JSON matching the requested schema. Never imply a missing requirement is met.`;

  const userPrompt = `Target Job:
Title: ${job.title}
Company: ${job.company}
Workplace: ${job.workplaceType}
Location: ${job.location}
Skills Required: ${(job.skillsRequired || []).join(', ')}
Raw Job Description:
${compactJobDescription(job.jobDescriptionRaw)}

Candidate Master Profile Evidence:
${JSON.stringify({
  contactName: masterResume.contactInfo?.name,
  headline: masterResume.headline,
  summary: masterResume.summary,
  skills: masterResume.skills,
  experiences: masterResume.experiences,
  education: masterResume.education,
  certifications: masterResume.certifications
})}`;

  let rawJson: string;
  try {
    rawJson = await callGeminiChat(systemPrompt, userPrompt, apiKey);
  } catch (error) {
    const status = getGeminiErrorStatus(error);
    const timeoutFailure = status === 504 || /DEADLINE_EXCEEDED|timed?\s*out|timeout/i.test(error instanceof Error ? error.message : String(error));
    if (!timeoutFailure) throw error;
    const compactPrompt = `Target Job: ${job.title} at ${job.company}
Workplace: ${job.workplaceType}; Location: ${job.location}
Job requirements: ${compactJobDescription(job.jobDescriptionRaw).slice(0, 4500)}
Candidate evidence: ${JSON.stringify({
      headline: masterResume.headline,
      summary: masterResume.summary,
      skills: masterResume.skills,
      experiences: masterResume.experiences.slice(0, 12).map(item => ({ role: item.role, company: item.company, startDate: item.startDate, endDate: item.endDate, bullets: item.bullets.slice(0, 8) })),
      education: masterResume.education,
      certifications: masterResume.certifications
    })}`;
    rawJson = await callGeminiChat(systemPrompt, compactPrompt, apiKey, undefined, GEMINI_FALLBACK_MODELS[0]);
  }

  try {
    const cleaned = rawJson.replace(/```json\n?|\n?```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    const validated = validateTailoredOutput(parsed, job, masterResume);
    return {
      ...validated,
      coverLetter: '',
      variants: validated.variants.map(variant => ({ ...variant, coverLetter: '' }))
    };
  } catch (err: unknown) {
    if (err instanceof GeminiApiError) throw err;
    throw new GeminiApiError(
      'Failed to parse tailored artifact response from Gemini.',
      502,
      'PARSE_ERROR',
      'Please retry tailoring the resume kit.'
    );
  }
}


/** Generates a cover letter only after the user explicitly requests it. */
export async function generateCoverLetterWithGemini(
  job: JobPosting,
  masterResume: MasterResume,
  apiKey?: string
): Promise<string> {
  const systemPrompt = `Write a concise, natural cover letter grounded only in the candidate's Master Resume. Do not invent qualifications, tools, metrics, employers, dates, achievements, or responsibilities. Use the job description only to select relevant documented evidence. Return JSON only: {"coverLetter":"..."}.`;
  const userPrompt = `Job: ${job.title} at ${job.company}
Location: ${job.location}
Job requirements: ${compactJobDescription(job.jobDescriptionRaw).slice(0, 5000)}
Candidate evidence: ${JSON.stringify({
    name: masterResume.contactInfo.name,
    headline: masterResume.headline,
    summary: masterResume.summary,
    skills: masterResume.skills,
    experiences: masterResume.experiences,
    education: masterResume.education,
    certifications: masterResume.certifications
  })}`;
  const raw = await callGeminiChat(systemPrompt, userPrompt, apiKey);
  try {
    const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()) as { coverLetter?: unknown };
    const letter = typeof parsed.coverLetter === 'string' ? parsed.coverLetter.trim() : '';
    if (!letter || letter.length > 8000) throw new Error('empty or oversized');
    return letter;
  } catch {
    throw new GeminiApiError('Gemini could not create a usable cover letter.', 502, 'COVER_LETTER_INVALID', 'Please retry the cover letter request.');
  }
}

/** Optional title expansion for broader job searches. Offline/keyless callers get local-only terms. */
export async function expandOccupationSearchTermsWithGemini(query: string, apiKey?: string): Promise<string[]> {
  const clean = query.trim();
  if (!clean) return [];
  if (!apiKey?.trim()) return [clean];
  try {
    const raw = await callGeminiChat(
      'Return JSON only: {"titles":[...]} . Expand a job title into 2-3 closely related, commonly used titles in the same occupation. Do not broaden into unrelated jobs, change seniority materially, or add commentary.',
      'Job title: ' + clean + '. Include the original title first and 2 related search titles.',
      apiKey
    );
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(cleaned) as { titles?: unknown };
    const titles = Array.isArray(parsed.titles) ? parsed.titles.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map(x=>x.trim()).filter(x=>x.toLowerCase()!==clean.toLowerCase()).slice(0,2) : [];
    return [...new Set([clean,...titles])];
  } catch {
    return [clean];
  }
}