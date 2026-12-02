import { describe, expect, it } from 'vitest';
import { validateTailoredResumeStructure } from './tailoredResumeGuard';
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
