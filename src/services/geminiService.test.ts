import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobPosting, MasterResume } from '../types';
import {
  GeminiApiError,
  callGeminiChat,
  getAvailableGeminiModels,
  compactGeminiInput,
  compactJobDescription,
  GEMINI_PRIMARY_MODEL,
  GEMINI_FALLBACK_MODELS,
  clearGeminiResponseCache,
  expandOccupationSearchTermsWithGemini,
  formatGeminiError,
  generateCoverLetterWithGemini,
  tailorResumeWithGemini,
  mergeGeminiResumeProfile,
  validateInterviewPrepQuestions,
  validateJobVetting,
  validateQuestionnaireDraft,
  validateTailoredOutput
} from './geminiService';

const { generateContent } = vi.hoisted(() => ({
  generateContent: vi.fn()
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn().mockImplementation(() => ({
    models: { generateContent }
  }))
}));

const createMasterResume = (): MasterResume => ({
  rawText: 'Original resume text with verified TypeScript experience.',
  contactInfo: {
    name: 'Alex Candidate',
    email: 'alex@example.com',
    phone: '1234567890',
    location: 'Chennai',
    linkedin: '',
    github: '',
    portfolio: ''
  },
  headline: 'Software Engineer',
  summary: 'Builds reliable web applications.',
  skills: { technical: ['TypeScript', 'React'], soft: ['Communication'], tools: ['Git'], domains: ['Web'] },
  experiences: [{
    id: 'exp-1',
    company: 'Acme',
    role: 'Engineer',
    startDate: '2021',
    endDate: 'Present',
    location: 'Chennai',
    bullets: ['Built reliable services with TypeScript.'],
    isCurrent: true
  }],
  education: [],
  projects: [],
  certifications: [],
  stats: { wordCount: 20, pageCount: 1, charCount: 100, lastParsedDate: '2026-11-28', sourceFileName: 'resume.pdf' }
});

const createJob = (): JobPosting => ({
  id: 'job-1',
  title: 'Software Engineer',
  company: 'Acme',
  location: 'Remote',
  workplaceType: 'Remote',
  salary: 'Not specified',
  postedDate: '2026-11-28',
  jobDescriptionRaw: 'Build TypeScript applications and maintain reliable services.',
  url: 'https://example.com/jobs/1',
  source: 'Employer',
  skillsRequired: ['TypeScript', 'React'],
  fitScore: null,
  matchedKeywords: [],
  missingKeywords: [],
  experienceLevel: 'Mid'
});

describe('Gemini service', () => {
  beforeEach(() => {
    generateContent.mockReset();
    clearGeminiResponseCache();
    generateContent.mockResolvedValue({ text: '{"ok":true}' });
  });


  describe('Settings Test Connection model fallback', () => {
    it('uses Flash as the primary model', async () => {
      generateContent.mockResolvedValueOnce({ text: 'OK' });

      await expect(getAvailableGeminiModels('test-api-key')).resolves.toEqual(['gemini-3.8-flash']);
      expect(generateContent).toHaveBeenCalledTimes(1);
      expect(generateContent.mock.calls[0][0].model).toBe('gemini-3.8-flash');
    });

    it.each([503, 404])('falls back in order after primary HTTP %i', async (status) => {
      generateContent
        .mockRejectedValueOnce(Object.assign(new Error('primary unavailable'), { status }))
        .mockResolvedValueOnce({ text: 'OK' });

      await expect(getAvailableGeminiModels('test-api-key')).resolves.toEqual(['gemini-3.5-flash-lite']);
      expect(generateContent.mock.calls.map(([request]) => request.model))
        .toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
    });

    it('surfaces HTTP 429 immediately during Test Connection without trying fallback models', async () => {
      generateContent.mockRejectedValueOnce(Object.assign(new Error('Quota exceeded'), { status: 429 }));

      await expect(getAvailableGeminiModels('test-api-key')).rejects.toMatchObject({
        message: 'Quota exceeded',
        status: 429,
        code: 'RATE_LIMITED',
        recoveryHint: 'Check your Gemini API quota and retry later.'
      });
      expect(generateContent).toHaveBeenCalledTimes(1);
      expect(generateContent.mock.calls[0][0].model).toBe('gemini-3.8-flash');
    });

    it('tries the final fallback when both earlier models are unavailable', async () => {
      generateContent
        .mockRejectedValueOnce(Object.assign(new Error('primary unavailable'), { status: 503 }))
        .mockRejectedValueOnce(Object.assign(new Error('fallback unavailable'), { status: 404 }))
        .mockResolvedValueOnce({ text: 'OK' });

      await expect(getAvailableGeminiModels('test-api-key')).resolves.toEqual(['gemini-3.1-flash-lite']);
      expect(generateContent.mock.calls.map(([request]) => request.model))
        .toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
    });

    it('surfaces HTTP 429 as a recoverable quota error without continuing fallback', async () => {
      generateContent
        .mockRejectedValueOnce(Object.assign(new Error('primary unavailable'), { status: 503 }))
        .mockRejectedValueOnce(Object.assign(new Error('Quota exceeded'), { status: 429 }));

      await expect(getAvailableGeminiModels('test-api-key')).rejects.toMatchObject({
        message: 'Quota exceeded',
        status: 429,
        code: 'RATE_LIMITED',
        recoveryHint: 'Check your Gemini API quota and retry later.'
      });
      expect(generateContent).toHaveBeenCalledTimes(2);
      expect(generateContent.mock.calls.map(([request]) => request.model))
        .toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
    });
  });

  describe('GeminiApiError', () => {
    it('preserves status, code, recovery hint, and error name', () => {
      const error = new GeminiApiError('Unauthorized', 401, 'UNAUTHORIZED', 'Check the key');

      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('GeminiApiError');
      expect(error.message).toBe('Unauthorized');
      expect(error.status).toBe(401);
      expect(error.code).toBe('UNAUTHORIZED');
      expect(error.recoveryHint).toBe('Check the key');
    });

    it('formats recovery hints and unknown errors', () => {
      expect(formatGeminiError(new GeminiApiError('Rate limited', 429, 'RATE_LIMITED', 'Retry later')))
        .toBe('Rate limited Retry later');
      expect(formatGeminiError(new Error('Network unavailable'))).toBe('Network unavailable');
      expect(formatGeminiError(new Error('{\"error\":{\"message\":\"Quota exceeded\"}}'))).toBe('Quota exceeded');
      expect(formatGeminiError(null, 'Fallback message')).toBe('Fallback message');
    });
  });

  describe('on-demand cover letters', () => {
    it('generates a cover letter only through the dedicated explicit action', async () => {
      generateContent.mockResolvedValueOnce({ text: '{"coverLetter":"Dear hiring team, I am interested in this role."}' });
      await expect(generateCoverLetterWithGemini(createJob(), createMasterResume(), 'test-api-key'))
        .resolves.toBe('Dear hiring team, I am interested in this role.');
      expect(generateContent).toHaveBeenCalledTimes(1);
      expect(generateContent.mock.calls[0][0].contents).toContain('Software Engineer');
    });
  });

  describe('callGeminiChat', () => {
    it('retries a timed-out tailoring request once with a compact payload on the fallback model', async () => {
      const resume = createMasterResume();
      const job = createJob();
      const bullets = resume.experiences.flatMap(experience => experience.bullets.map(originalBullet => ({
        experienceId: experience.id, company: experience.company, role: experience.role,
        originalBullet, tailoredBullet: originalBullet, matchRationale: 'Exact source evidence retained.'
      })));
      const variants = [0, 1, 2].map(() => ({
        tailoredSummary: resume.summary, highlightedSkills: ['TypeScript'],
        optimizedBullets: bullets, interviewPrepQuestions: [], coverLetter: ''
      }));
      generateContent
        .mockRejectedValueOnce(Object.assign(new Error('deadline exceeded'), { status: 504 }))
        .mockRejectedValueOnce(Object.assign(new Error('deadline exceeded'), { status: 504 }))
        .mockRejectedValueOnce(Object.assign(new Error('deadline exceeded'), { status: 504 }))
        .mockResolvedValueOnce({ text: JSON.stringify({ variants }) });
      await expect(tailorResumeWithGemini(job, resume, 'test-api-key')).resolves.toMatchObject({ variants: expect.any(Array), coverLetter: '' });
      expect(generateContent.mock.calls.map(([request]) => request.model))
        .toEqual([GEMINI_PRIMARY_MODEL, ...GEMINI_FALLBACK_MODELS, GEMINI_FALLBACK_MODELS[0]]);
    });

    it('rejects missing API keys before calling the SDK', async () => {
      await expect(callGeminiChat('system', 'user')).rejects.toMatchObject({
        name: 'GeminiApiError',
        status: 401,
        code: 'API_KEY_REQUIRED'
      });
      expect(generateContent).not.toHaveBeenCalled();
    });

    it('sends the system and user prompts to Gemini Flash and returns its text', async () => {
      generateContent.mockResolvedValueOnce({ text: '  {"answer":"grounded"}  ' });

      const result = await callGeminiChat('Use only evidence.', 'Candidate evidence.', '  test-api-key  ');

      expect(result).toBe('{"answer":"grounded"}');
      expect(generateContent).toHaveBeenCalledWith({
        model: 'gemini-3.8-flash',
        contents: 'Candidate evidence.',
        config: {
          systemInstruction: 'Use only evidence.',
          temperature: 0.15,
          maxOutputTokens: 3800,
          responseMimeType: 'application/json'
        }
      });
    });

    it.each([503, 429, 404, 504, 408])('retries on HTTP %i and succeeds on the next Free-Tier model', async (status) => {
      generateContent
        .mockRejectedValueOnce(Object.assign(new Error('model unavailable'), { status }))
        .mockResolvedValueOnce({ text: '{"answer":"fallback"}' });

      await expect(callGeminiChat('Use only evidence.', 'Candidate evidence.', 'test-api-key'))
        .resolves.toBe('{"answer":"fallback"}');
      expect(generateContent.mock.calls.map(([request]) => request.model))
        .toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
    });

    it('tries all three models in order and shows the friendly busy message for repeated 503/429 errors', async () => {
      generateContent
        .mockRejectedValueOnce(Object.assign(new Error('busy'), { status: 503 }))
        .mockRejectedValueOnce(Object.assign(new Error('busy'), { status: 429 }))
        .mockRejectedValueOnce(Object.assign(new Error('busy'), { status: 503 }));

      await expect(callGeminiChat('system', 'user', 'test-api-key')).rejects.toMatchObject({
        message: 'Google Gemini servers are temporarily busy. Your API key is valid—please try again in a minute.',
        code: 'GEMINI_TEMPORARILY_BUSY'
      });
      expect(generateContent.mock.calls.map(([request]) => request.model))
        .toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
    });

    it('does not retry authentication or unrelated server errors', async () => {
      generateContent.mockRejectedValueOnce(Object.assign(new Error('unauthorized'), { status: 401 }));

      await expect(callGeminiChat('system', 'user', 'test-api-key')).rejects.toMatchObject({ status: 401 });
      expect(generateContent).toHaveBeenCalledTimes(1);
    });

    it('compacts whitespace and truncates payloads at the 24,000-character guard', () => {
      const compact = compactGeminiInput('  one   two   three  ');
      expect(compact).toBe('one two three');
      const capped = compactGeminiInput('x'.repeat(25000));
      expect(capped.length).toBeLessThanOrEqual(24000);
      expect(capped).toContain('Input shortened');
    });

    it('deduplicates concurrent and repeated identical prompts within the session', async () => {
      generateContent.mockResolvedValueOnce({ text: '{"cached":true}' });
      const first = callGeminiChat('system prompt', 'resume and job payload', 'test-key');
      const concurrent = callGeminiChat('system prompt', 'resume and job payload', 'test-key');
      await expect(first).resolves.toBe('{"cached":true}');
      await expect(concurrent).resolves.toBe('{"cached":true}');
      await expect(callGeminiChat('system prompt', 'resume and job payload', 'test-key')).resolves.toBe('{"cached":true}');
      expect(generateContent).toHaveBeenCalledTimes(1);
    });

    it('rejects an empty Gemini response with a typed error', async () => {
      generateContent.mockResolvedValueOnce({ text: '   ' });

      await expect(callGeminiChat('system', 'user', 'test-api-key')).rejects.toMatchObject({
        name: 'GeminiApiError',
        status: 502,
        code: 'EMPTY_RESPONSE'
      });
    });
  });

  describe('validateJobVetting', () => {
    it('clamps the fit score and normalizes the recommendation and flag lists', () => {
      const result = validateJobVetting({
        cultureFit: 120,
        redFlags: ['  Unclear salary  ', null],
        greenFlags: [' Transparent expectations '],
        pros: ['Growth'],
        cons: ['Travel'],
        gapAnalysis: { strongAlignments: ['TypeScript'], addressableGaps: [], criticalMissing: [] },
        recommendation: 'Strong Match',
        summaryVerdict: 'Evidence-aligned'
      });

      expect(result.cultureFit).toBe(100);
      expect(result.redFlags).toEqual(['Unclear salary', 'null']);
      expect(result.greenFlags).toEqual(['Transparent expectations']);
      expect(result.pros).toEqual(['Growth']);
      expect(result.cons).toEqual(['Travel']);
      expect(result.recommendation).toBe('Strong Match');
      expect(result.summaryVerdict).toBe('Evidence-aligned');
    });

    it('rejects non-object responses', () => {
      expect(() => validateJobVetting(null)).toThrow(GeminiApiError);
      expect(() => validateJobVetting([])).toThrow(GeminiApiError);
    });
  });

  describe('validateInterviewPrepQuestions', () => {
    it('normalizes valid questions and supplies safe defaults for incomplete items', () => {
      const result = validateInterviewPrepQuestions([
        {
          question: 'Describe a TypeScript service you built.',
          category: 'Technical',
          suggestedTalkingPoints: ['TypeScript', 'Reliability'],
          authenticEvidenceRef: 'Acme experience'
        },
        { question: 'Tell me about a challenge.', category: 'Unrecognized', suggestedTalkingPoints: null }
      ]);

      expect(result).toEqual([
        {
          question: 'Describe a TypeScript service you built.',
          category: 'Technical',
          suggestedTalkingPoints: ['TypeScript', 'Reliability'],
          authenticEvidenceRef: 'Acme experience'
        },
        {
          question: 'Tell me about a challenge.',
          category: 'Technical',
          suggestedTalkingPoints: ['Cite documented milestones from master profile'],
          authenticEvidenceRef: 'Master Resume Record'
        }
      ]);
    });

    it('returns an empty list for non-array input', () => {
      expect(validateInterviewPrepQuestions(null)).toEqual([]);
      expect(validateInterviewPrepQuestions({})).toEqual([]);
    });
  });

  describe('validateQuestionnaireDraft', () => {
    it('accepts a concise answer with exact source evidence', () => {
      const evidence = 'Acme; Engineer; Built reliable services with TypeScript.';
      const result = validateQuestionnaireDraft({
        answer: 'I built reliable services with TypeScript.',
        evidenceUsed: ['Built reliable services with TypeScript.']
      }, evidence);

      expect(result).toEqual({
        answer: 'I built reliable services with TypeScript.',
        evidenceUsed: ['Built reliable services with TypeScript.']
      });
    });

    it('rejects evidence not present in the supplied resume', () => {
      expect(() => validateQuestionnaireDraft({
        answer: 'I led a team of 20.',
        evidenceUsed: ['Led a team of 20.']
      }, 'Built reliable services with TypeScript.')).toThrow(GeminiApiError);
    });

    it('rejects unsupported claims with no cited evidence', () => {
      expect(() => validateQuestionnaireDraft({
        answer: 'I led a team of 20.',
        evidenceUsed: []
      }, 'Built reliable services with TypeScript.')).toThrow(GeminiApiError);
    });
  });

  describe('validateTailoredOutput', () => {
    it('creates three variants and keeps authenticity unguaranteed', () => {
      const job = createJob();
      const resume = createMasterResume();
      const result = validateTailoredOutput({
        variants: [
          { tailoredSummary: 'Leadership summary', highlightedSkills: ['TypeScript'], interviewPrepQuestions: [] },
          { tailoredSummary: 'Systems summary', highlightedSkills: ['React'], interviewPrepQuestions: [] },
          { tailoredSummary: 'ATS summary', highlightedSkills: ['TypeScript'], interviewPrepQuestions: [] }
        ]
      }, job, resume);

      expect(result.variants).toHaveLength(3);
      expect(result.selectedVariantId).toBe('variant-a');
      expect(result.variants[0].highlightedSkills).toEqual(['TypeScript']);
      expect(result.authenticityGuaranteed).toBe(false);
    });

    it('applies the shared evidence structure guard to every tailored variant narrative', () => {
      const resume = createMasterResume();
      const bullets = resume.experiences.flatMap((experience) => experience.bullets.map((originalBullet) => ({
        experienceId: experience.id,
        company: experience.company,
        role: experience.role,
        originalBullet,
        tailoredBullet: originalBullet,
        matchRationale: 'Exact source evidence retained.'
      })));
      const variants = [0, 1, 2].map(() => ({
        tailoredSummary: 'Improved performance by 99%.',
        highlightedSkills: resume.skills.technical,
        optimizedBullets: bullets,
        interviewPrepQuestions: []
      }));
      expect(() => validateTailoredOutput({ variants }, createJob(), resume)).toThrow(GeminiApiError);
    });

    it('filters JD-only skills and reverts tailored bullets with invented tools or metrics', () => {
      const resume = createMasterResume();
      const result = validateTailoredOutput({
        variants: [
          { tailoredSummary: resume.summary, highlightedSkills: ['TypeScript', 'Microsoft Access'], optimizedBullets: [
            { experienceId: 'exp-1', company: 'Acme', role: 'Engineer', originalBullet: resume.experiences[0].bullets[0], tailoredBullet: 'Built reliable services with TypeScript using Microsoft Access and improved speed by 40%.' }
          ], interviewPrepQuestions: [] },
          { tailoredSummary: resume.summary, highlightedSkills: ['Chargebacks'], interviewPrepQuestions: [] },
          { tailoredSummary: resume.summary, highlightedSkills: ['React'], interviewPrepQuestions: [] }
        ]
      }, createJob(), resume);
      expect(result.variants[0].highlightedSkills).toEqual(['TypeScript']);
      expect(result.variants[1].highlightedSkills).toEqual(resume.skills.technical.slice(0, 8));
      expect(result.variants[0].optimizedBullets[0].tailoredBullet).toBe(resume.experiences[0].bullets[0]);
    });

    it('rejects fewer than three variants', () => {
      expect(() => validateTailoredOutput({ variants: [{}] }, createJob(), createMasterResume()))
        .toThrow(GeminiApiError);
    });
  });

  describe('mergeGeminiResumeProfile', () => {
    it('preserves local source text and extraction statistics while merging structured fields', () => {
      const local = createMasterResume();
      const result = mergeGeminiResumeProfile({
        headline: 'Senior Software Engineer',
        summary: 'Structured summary',
        contactInfo: { name: 'Alex Candidate' },
        skills: { technical: ['TypeScript', 'React', 'TypeScript'] }
      }, local);

      expect(result.rawText).toBe(local.rawText);
      expect(result.stats).toBe(local.stats);
      expect(result.headline).toBe('Senior Software Engineer');
      expect(result.summary).toBe('Structured summary');
      expect(result.skills.technical).toEqual(['TypeScript', 'React']);
      expect(result.experiences).toEqual(local.experiences);
      const complete = mergeGeminiResumeProfile({
        skills: { technical: ['SQL'], tools: ['Excel'], domains: ['Payroll'], soft: ['Accuracy'] },
        experiences: [{ company: 'Example Services', role: 'Operations Analyst', startDate: '2021', endDate: 'Present', bullets: ['Reconciled records.'] }],
        education: [{ institution: 'Example University', degree: 'Bachelor degree', field: 'Business', gradYear: '2020' }],
        certifications: [{ name: 'Payroll Certification', issuer: 'Example Board', issueDate: '2022' }]
      }, local);
      expect(complete.skills).toEqual({ technical: ['SQL'], tools: ['Excel'], domains: ['Payroll'], soft: ['Accuracy'] });
      expect(complete.experiences[0].bullets).toEqual(['Reconciled records.']);
      expect(complete.education[0].degree).toBe('Bachelor degree');
      expect(complete.certifications[0].name).toBe('Payroll Certification');
    });

    it('rejects malformed top-level responses', () => {
      expect(() => mergeGeminiResumeProfile(null, createMasterResume())).toThrow(GeminiApiError);
    });
  });
});

  it('uses Gemini to expand a title into related occupations',async()=>{
    generateContent.mockResolvedValueOnce({text:'{"titles":["Fraud Risk Analyst","Fraud Analyst","Transaction Monitoring Analyst"]}'});
    expect(await expandOccupationSearchTermsWithGemini('Fraud Risk Analyst','test-key')).toEqual(['Fraud Risk Analyst','Fraud Analyst','Transaction Monitoring Analyst']);
  });
describe('optional Gemini occupation expansion',()=>{
 it('falls back to the entered title without a configured key',async()=>{expect(await expandOccupationSearchTermsWithGemini('Fraud Risk Analyst')).toEqual(['Fraud Risk Analyst']);});
 it('returns no terms for blank input',async()=>{expect(await expandOccupationSearchTermsWithGemini('  ')).toEqual([]);});
});

describe('active Gemini model routing and job-description compaction', () => {
  it('uses the approved primary model and ordered fallbacks', () => {
    expect(GEMINI_PRIMARY_MODEL).toBe('gemini-3.8-flash');
    expect(GEMINI_FALLBACK_MODELS).toEqual(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  });

  it('retains requirements and responsibilities when shortening a long job description', () => {
    const description = [
      'Company overview',
      'A'.repeat(5000),
      'Requirements',
      '- Must have verified customer service experience.',
      'B'.repeat(5000),
      'Responsibilities',
      '- Reconcile customer records and resolve service issues.',
      'C'.repeat(5000)
    ].join('\n');
    const compacted = compactJobDescription(description, 3000);
    expect(compacted.length).toBeLessThanOrEqual(3000);
    expect(compacted).toContain('Requirements');
    expect(compacted).toContain('Must have verified customer service experience.');
    expect(compacted).toContain('Responsibilities');
    expect(compacted).toContain('Reconcile customer records and resolve service issues.');
  });
});
