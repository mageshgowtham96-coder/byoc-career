import { describe, expect, it } from 'vitest';
import { filterVerifiedTailoredSkills, sanitizeTailoredResumeBullets, validateTailoredResumeStructure } from './tailoredResumeGuard';
import type { MasterResume, TailoredBullet } from '../types';

const resume: MasterResume = {
  rawText: '',
  contactInfo: { name: 'Candidate', email: '', phone: '', location: '', linkedin: '', github: '', portfolio: '' },
  headline: '',
  summary: '',
  skills: { technical: [], soft: [], tools: [], domains: [] },
  experiences: [{
    id: 'exp-1', company: 'Acme', role: 'Analyst', startDate: '2020', endDate: '2022',
    location: '', bullets: ['Prepared monthly reports for 12 teams.', 'Automated spreadsheet checks.']
  }],
  education: [], projects: [], certifications: [],
  stats: { wordCount: 0, pageCount: 0, charCount: 0, lastParsedDate: '', sourceFileName: '' }
};

const bullet = (originalBullet: string, tailoredBullet: string): TailoredBullet => ({
  experienceId: 'exp-1', company: 'Acme', role: 'Analyst',
  originalBullet, tailoredBullet, matchRationale: 'Grounded in the original resume.'
});

describe('tailored resume structure guard', () => {
  it('accepts exact one-to-one bullet mappings without new claims', () => {
    const result = validateTailoredResumeStructure(resume, [
      bullet('Prepared monthly reports for 12 teams.', 'Prepared monthly reports serving 12 teams.'),
      bullet('Automated spreadsheet checks.', 'Automated spreadsheet checks.')
    ]);
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('rejects missing or duplicate original bullet mappings', () => {
    const result = validateTailoredResumeStructure(resume, [
      bullet('Prepared monthly reports for 12 teams.', 'Prepared monthly reports for 12 teams.'),
      bullet('Prepared monthly reports for 12 teams.', 'Prepared reporting for 12 teams.')
    ]);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toMatch(/expected one tailored match/);
  });

  it('rejects new numeric claims in generated summary and cover letter text', () => {
    const result = validateTailoredResumeStructure(resume, [
      bullet('Prepared monthly reports for 12 teams.', 'Prepared monthly reports for 12 teams.'),
      bullet('Automated spreadsheet checks.', 'Automated spreadsheet checks.')
    ], ['Improved revenue by 40% through new reporting.']);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toMatch(/numeric claim/);
  });

  it('rejects invented numeric claims and generic clichés', () => {
    const result = validateTailoredResumeStructure(resume, [
      bullet('Prepared monthly reports for 12 teams.', 'Prepared monthly reports for 12 teams with 40% faster delivery.'),
      bullet('Automated spreadsheet checks.', 'Results-driven professional who automated spreadsheet checks.')
    ]);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toMatch(/numeric claim/);
    expect(result.issues.join(' ')).toMatch(/cliché/);
  });
});

describe('tailored resume evidence gate', () => {
  it('reverts bullets that introduce unsupported tools or numerical claims', () => {
    const sanitized = sanitizeTailoredResumeBullets(resume, [
      bullet('Prepared monthly reports for 12 teams.', 'Prepared monthly reports for 12 teams using Microsoft Access, processing Chargebacks, and improved accuracy by 40%.'),
      bullet('Automated spreadsheet checks.', 'Automated spreadsheet checks using Salesforce.')
    ]);
    expect(sanitized.map(item => item.tailoredBullet)).toEqual(resume.experiences[0].bullets);
  });

  it('filters JD-only skills and rejects unverified skill output', () => {
    const source = { ...resume, skills: { technical: ['Excel', 'SQL'], soft: ['Communication'], tools: [], domains: ['Banking Operations'] } };
    expect(filterVerifiedTailoredSkills(source, ['SQL', 'Microsoft Access', 'Chargebacks', 'Excel', 'SQL'])).toEqual(['SQL', 'Excel']);
    const result = validateTailoredResumeStructure(source, sanitizeTailoredResumeBullets(source, []), [], ['Microsoft Access']);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('unverified skill');
  });

  it('reverts a source-absent leadership verb without rejecting unrelated bullets',()=>{
    const sanitized=sanitizeTailoredResumeBullets(resume,[
      bullet('Prepared monthly reports for 12 teams.','Spearheaded monthly reports for 12 teams.'),
      bullet('Automated spreadsheet checks.','Automated spreadsheet checks.')
    ]);
    expect(sanitized[0].tailoredBullet).toBe('Prepared monthly reports for 12 teams.');
    expect(sanitized[1].tailoredBullet).toBe('Automated spreadsheet checks.');
  });

  it('allows standard action verbs such as spearheaded, collaborated and orchestrated when evidence-grounded', () => {
    const source = { ...resume, experiences: [{ ...resume.experiences[0], bullets: ['Collaborated with analysts.', 'Orchestrated monthly reporting.', 'Spearheaded documented review work.'] }] };
    const sanitized = sanitizeTailoredResumeBullets(source, source.experiences[0].bullets.map(originalBullet => bullet(originalBullet, originalBullet)));
    expect(sanitized.map(item => item.tailoredBullet)).toEqual(source.experiences[0].bullets);
    expect(validateTailoredResumeStructure(source, sanitized).valid).toBe(true);
  });

  it('accepts supported domain-language bridging without adding tools or metrics', () => {
    const source = { ...resume, experiences: [{ ...resume.experiences[0], bullets: ['Monitored customer transactions and account activity.', 'Automated spreadsheet checks.'] }] };
    const sanitized = sanitizeTailoredResumeBullets(source, [
      bullet('Monitored customer transactions and account activity.', 'Identified early fraud trends through transaction and account monitoring.'),
      bullet('Automated spreadsheet checks.', 'Automated spreadsheet checks.')
    ]);
    expect(sanitized[0].tailoredBullet).toBe('Identified early fraud trends through transaction and account monitoring.');
    expect(validateTailoredResumeStructure(source, sanitized).valid).toBe(true);
  });
});


describe('short tool and domain terms use word boundaries', () => {
  it('does not treat Git inside digital as an unsupported tool', () => {
    const source = { ...resume, experiences: [{ ...resume.experiences[0], bullets: ['Reviewed monthly records.', 'Automated spreadsheet checks.'] }] };
    const sanitized = sanitizeTailoredResumeBullets(source, [
      bullet('Reviewed monthly records.', 'Reviewed digital customer records.'),
      bullet('Automated spreadsheet checks.', 'Automated spreadsheet checks.')
    ]);
    expect(sanitized[0].tailoredBullet).toBe('Reviewed digital customer records.');
  });
});
