import { describe, expect, it } from 'vitest';
import { parseRawResumeToStructured, applyResumeAccountFallback } from '../extractionService';

describe('offline resume parsing', () => {
  const source = [
    'Ananya Rao',
    'Software Engineer',
    'ananya.rao@example.com',
    'Work Experience',
    'Software Engineer at Acme Tech',
    'Jan 2018 – Dec 2022',
    '- Built internal tools with TypeScript and React.',
    '- Improved SQL reporting workflows.',
    'Senior Developer | NextGen Systems | Feb 2023 – Present',
    '- Lead a team and review code.',
    'Skills',
    'TypeScript, React, SQL, Project Management'
  ].join('\n');

  it('extracts work history from multiline roles and common date ranges without AI', () => {
    const parsed = parseRawResumeToStructured(source);
    expect(parsed.experiences).toHaveLength(2);
    expect(parsed.experiences[0]).toMatchObject({
      role: 'Software Engineer',
      company: 'Acme Tech',
      startDate: 'Jan 2018',
      endDate: 'Dec 2022'
    });
    expect(parsed.experiences[0].bullets.join(' ')).toContain('Built internal tools');
    expect(parsed.experiences[1]).toMatchObject({
      role: 'Senior Developer',
      company: 'NextGen Systems',
      startDate: 'Feb 2023',
      endDate: 'Present',
      isCurrent: true
    });
  });

  it('preserves stated tenure when a role uses a years-of-experience duration', () => {
    const parsed = parseRawResumeToStructured([
      'Work Experience',
      'Operations Manager at Example Company',
      '9+ years',
      'Managed daily operations and reporting.'
    ].join('\n'));
    expect(parsed.experiences[0]).toMatchObject({
      role: 'Operations Manager',
      company: 'Example Company',
      startDate: '9+ years'
    });
  });

  it('keeps inline sub-labeled bullet lines attached to their active experience entry', () => {
    const parsed = parseRawResumeToStructured([
      'Work Experience',
      'Operations Manager',
      'Example Services',
      'Jan 2021 - Present',
      '- Managed daily operations and service quality.',
      'Reporting: prepared weekly operational reports.',
      'Compliance: reviewed records against internal procedures.',
      'Inventory – reconciled weekly stock records.',
      'Education',
      'Bachelor of Business Administration'
    ].join('\n'));
    expect(parsed.experiences).toHaveLength(1);
    expect(parsed.experiences[0].bullets).toEqual([
      'Managed daily operations and service quality.',
      'Reporting: prepared weekly operational reports.',
      'Compliance: reviewed records against internal procedures.',
      'Inventory – reconciled weekly stock records.'
    ]);
  });

  it('extracts email, headline, and skills from resume text', () => {
    const parsed = parseRawResumeToStructured(source);
    expect(parsed.contactInfo.email).toBe('ananya.rao@example.com');
    expect(parsed.headline).toMatch(/Software Engineer/i);
    expect(parsed.skills.technical).toEqual(expect.arrayContaining(['TypeScript', 'React', 'SQL', 'Project Management']));
  });

  it('unwraps multi-column and parenthetical skill lines into intact chips', () => {
    const parsed = parseRawResumeToStructured([
      'Candidate Name',
      'Operations Specialist',
      'Skills',
      'Customer Service, Stakeholder',
      'Management, Team Leadership.',
      'Data Analysis (Excel,',
      'Power BI), Reporting.',
      'team leadership.'
    ].join('\n'));

    expect(parsed.skills.technical).toEqual(expect.arrayContaining([
      'Customer Service',
      'Stakeholder Management',
      'Team Leadership',
      'Data Analysis (Excel, Power BI)',
      'Reporting'
    ]));
    expect(parsed.skills.technical.filter((skill) => skill.toLowerCase() === 'team leadership')).toHaveLength(1);
    expect(parsed.skills.technical.every((skill) => !skill.endsWith('.'))).toBe(true);
  });

  it('excludes short category labels and joins delimiter-free wrapped skill phrases', () => {
    const parsed = parseRawResumeToStructured([
      'Candidate Name',
      'Operations Specialist',
      'Skills',
      'Customer Operations',
      'Customer service, complaint resolution, stakeholder',
      'management, reporting',
      'Tools',
      'Excel, Power BI'
    ].join('\n'));
    expect(parsed.skills.technical).toEqual(expect.arrayContaining([
      'Customer service', 'complaint resolution', 'stakeholder management', 'reporting', 'Excel', 'Power BI'
    ]));
    expect(parsed.skills.technical).not.toContain('Customer Operations');
    expect(parsed.skills.technical).not.toContain('Tools');
  });

  it('extracts named competencies from labelled experience bullets and certifications', () => {
    const parsed = parseRawResumeToStructured([
      'Candidate Name',
      'Risk Analyst',
      'Work Experience',
      'Risk Analyst at Example Bank',
      '2021 - 2024',
      '- Regulatory Compliance: Reviewed internal audit controls and policy exceptions.',
      'Certifications',
      'Certified Anti-Money Laundering Specialist'
    ].join('\n'));
    expect(parsed.skills.technical).toContain('Regulatory Compliance');
    expect(parsed.skills.technical).toContain('Certified Anti-Money Laundering Specialist');
  });

  it('parses comma-separated role/company date headers and international Indian contact details', () => {
    const parsed = parseRawResumeToStructured([
      'Candidate Name',
      'Business Analyst',
      'candidate@gmail.com',
      '+91 98765-43210',
      'https://candidate.example.dev',
      'Work Experience',
      'Business Analyst, Acme Corporation Jan 2021 - Mar 2024',
      '- Prepared monthly financial reports.'
    ].join('\n'));
    expect(parsed.experiences[0]).toMatchObject({
      role: 'Business Analyst', company: 'Acme Corporation', startDate: 'Jan 2021', endDate: 'Mar 2024'
    });
    expect(parsed.contactInfo.phone).toContain('98765');
    expect(parsed.contactInfo.portfolio).toContain('candidate.example.dev');
    expect(parsed.contactInfo.portfolio).not.toBe('gmail.com');
  });

  it('fills missing name and email from the local account without overwriting resume values', () => {
    const parsed = parseRawResumeToStructured('Experienced analyst with Excel and reporting skills.');
    const fallback = applyResumeAccountFallback(parsed, 'Account User', 'account@example.test');
    expect(fallback.contactInfo.name).toBe('Account User');
    expect(fallback.contactInfo.email).toBe('account@example.test');
    const existing = applyResumeAccountFallback(parsed, 'Account User', 'account@example.test');
    expect(existing.contactInfo.email).toBe('account@example.test');
    const explicit = parseRawResumeToStructured('Candidate Name\nresume@example.com\nSenior Analyst');
    const withFallback = applyResumeAccountFallback(explicit, 'Account User', 'account@example.test');
    expect(withFallback.contactInfo.name).toBe('Candidate Name');
    expect(withFallback.contactInfo.email).toBe('resume@example.com');
  });
  it('joins hyphen-wrapped skills and soft-wrapped experience bullets', () => {
    const parsed = parseRawResumeToStructured([
      'Candidate Name',
      'Business Analyst',
      'Work Experience',
      'Business Analyst at Acme',
      '2020 - 2023',
      '- Prepared monthly reports for finance',
      'and operations teams.',
      '- Reconciled quarterly accounts.',
      'Skills',
      'Stakeholder Manage-',
      'ment, Reporting'
    ].join('\n'));

    expect(parsed.experiences[0].bullets).toEqual([
      'Prepared monthly reports for finance and operations teams.',
      'Reconciled quarterly accounts.'
    ]);
    expect([
      ...parsed.skills.technical,
      ...parsed.skills.soft,
      ...parsed.skills.tools,
      ...parsed.skills.domains
    ]).toEqual(expect.arrayContaining(['Stakeholder Management', 'Reporting']));
  });

});
