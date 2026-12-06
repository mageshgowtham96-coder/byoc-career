import { describe, expect, it } from 'vitest';
import { structureJobDescription } from '../jobDescriptionStructure';

describe('structureJobDescription', () => {
  it('recognizes Markdown headings and deduplicates requirements', () => {
    const result = structureJobDescription([
      '## Requirements',
      '- TypeScript',
      '- React',
      '- TypeScript',
      '## Responsibilities',
      '- Build accessible interfaces'
    ].join('\n'));

    expect(result.mustHaveSkills).toEqual(['TypeScript', 'React']);
    expect(result.coreResponsibilities).toEqual(['Build accessible interfaces']);
  });

  it('recognizes bold and uppercase headings', () => {
    const result = structureJobDescription([
      '**Qualifications**',
      '- 3+ years of JavaScript experience',
      'RESPONSIBILITIES',
      '- Collaborate with product teams'
    ].join('\n'));

    expect(result.mustHaveSkills).toEqual(['3+ years of JavaScript experience']);
    expect(result.coreResponsibilities).toEqual(['Collaborate with product teams']);
  });

  it('recognizes inline section headings', () => {
    const result = structureJobDescription([
      'Skills: TypeScript; React; Node.js',
      'Responsibilities: Design and implement APIs'
    ].join('\n'));

    expect(result.mustHaveSkills).toEqual(['TypeScript', 'React', 'Node.js']);
    expect(result.coreResponsibilities).toEqual(['Design and implement APIs']);
  });

  it('classifies unheaded job descriptions without duplicate items', () => {
    const result = structureJobDescription([
      '- 5 years of customer support experience',
      '- Knowledge of CRM systems',
      '- Resolve customer issues',
      '- Resolve customer issues'
    ].join('\n'));

    expect(result.mustHaveSkills).toEqual([
      '5 years of customer support experience',
      'Knowledge of CRM systems'
    ]);
    expect(result.coreResponsibilities).toEqual(['Resolve customer issues']);
  });

  it('keeps preferred qualifications separate from required qualifications', () => {
    const result = structureJobDescription([
      'Required Qualifications:',
      '- SQL',
      'Nice to Have:',
      '- Python'
    ].join('\n'));

    expect(result.mustHaveSkills).toEqual(['SQL']);
    expect(result.preferredSkills).toEqual(['Python']);
  });
});
