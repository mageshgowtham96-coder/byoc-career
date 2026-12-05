import { describe, expect, it } from 'vitest';
import type { MasterResume } from '../../types';
import { parseRawResumeToStructured } from '../extractionService';
import { analyzeResumeIntelligence } from '../resumeIntelligence';

async function parseAndAnalyze(rawText: string, resumeId: string): Promise<{ resume: MasterResume; profile: Awaited<ReturnType<typeof analyzeResumeIntelligence>> }> {
  const resume = parseRawResumeToStructured(rawText, 'structural-resume.txt');
  const profile = await analyzeResumeIntelligence(resumeId, resume, undefined, { force: true });
  return { resume, profile };
}

describe('universal resume structure extraction and deterministic intelligence', () => {
  it('recognizes extended canonical headings and merges overlapping employment intervals', async () => {
    const rawText = ['Avery Morgan', 'Executive Profile & Career Transition',
      'Research and operations leader with cross-functional program experience.',
      'Core Technical & Computational Competencies', 'Data Analysis, Python, Statistical Modeling',
      'Professional Experience & Academic Appointments', 'Principal Scientist — North Research Institute',
      '2020 – 2023', 'Built reproducible research workflows.', 'Scientific Advisor — Meridian Health',
      '2022 – Present', 'Advised cross-functional research teams.', 'Education',
      'University of Oxford — Ph.D. | 2010 – 2014'].join('\n');
    const { resume, profile } = await parseAndAnalyze(rawText, 'extended-headings');
    expect(resume.experiences).toHaveLength(2);
    expect(resume.experiences.map(role => role.role)).toEqual(['Principal Scientist', 'Scientific Advisor']);
    expect(resume.summary).toContain('Research and operations leader');
    expect(resume.skills.technical).toContain('Statistical Modeling');
    expect(resume.education).toHaveLength(1);
    expect(profile.dimensions.d01_experienceTimeline.totalMonths).toBe(84);
    expect(profile.dimensions.d01_experienceTimeline.totalYears).toBe(7);
    expect(profile.verifiedDimensionCount).toBe(24);
  });

  it('extracts date-anchored roles and a one-month milestone under decorated headings', async () => {
    const rawText = ['Jordan Lee', '01 // THE HOOK (MANIFESTO)',
      'A multidisciplinary product and delivery professional.', '02 // QUEST LOG & SHIPPED TITLES',
      'Product Designer — North Studio', 'Jan 2021 – Dec 2022', 'Operations Lead — Civic Systems',
      'Jan 2023 – Present', 'Global Release: October 2023', '03 // INVENTORY & TOOLING',
      'Design systems, SQL, workflow analysis', '04 // ORIGIN STORY & LORE',
      'University of Bristol — MSc | 2017 – 2019'].join('\n');
    const { resume, profile } = await parseAndAnalyze(rawText, 'decorated-headings');
    expect(resume.experiences.map(role => role.role)).toEqual(['Product Designer', 'Operations Lead', 'Global Release']);
    expect(resume.experiences[2]).toMatchObject({ startDate: 'October 2023', endDate: 'October 2023', company: '' });
    expect(profile.dimensions.d01_experienceTimeline.roleCount).toBe(3);
    expect(profile.dimensions.d01_experienceTimeline.totalMonths).toBeGreaterThanOrEqual(72);
    expect(profile.verifiedDimensionCount).toBe(24);
  });

  it('extracts dated roles and degree evidence from a completely headingless resume', async () => {
    const rawText = ['Taylor Reed', 'Product Manager — Acme Systems', 'Jan 2021 – Dec 2023',
      'Owned customer onboarding improvements.', 'Operations Analyst — River Group', 'Jan 2019 – Dec 2020',
      'Analyzed service performance data.', 'University of Bristol — MSc | 2015 – 2017'].join('\n');
    const { resume, profile } = await parseAndAnalyze(rawText, 'headingless');
    expect(resume.experiences.map(role => role.role)).toEqual(['Product Manager', 'Operations Analyst']);
    expect(resume.education).toHaveLength(1);
    expect(resume.education[0].institution).toContain('University of Bristol');
    expect(profile.verifiedDimensionCount).toBe(24);
  });

  it('never classifies a university degree line as a work experience role', async () => {
    const rawText = ['Casey Rowan', 'University of Oxford — Ph.D. | 2010 – 2014',
      'Research Scientist — Meridian Lab', 'Jan 2018 – Dec 2021'].join('\n');
    const { resume, profile } = await parseAndAnalyze(rawText, 'degree-guard');
    expect(resume.experiences).toHaveLength(1);
    expect(resume.experiences[0].role).toBe('Research Scientist');
    expect(resume.experiences.some(role => /university|ph\.?d/i.test(role.role + ' ' + role.company))).toBe(false);
    expect(resume.education).toHaveLength(1);
    expect(profile.verifiedDimensionCount).toBe(24);
  });
});
