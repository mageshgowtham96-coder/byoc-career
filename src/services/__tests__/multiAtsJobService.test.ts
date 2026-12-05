import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { structureJobDescription } from '../jobDescriptionStructure';
import {
  clearMultiAtsCache,
  expandOccupationSearchTermsLocally,
  extractQualificationPills,
  htmlToPlainText,
  matchAtsRole,
  MULTI_ATS_BOARD_COUNT,
  paginateAtsJobs,
  parseCustomAtsBoardUrl,
  rankAtsJobs,
  searchMultiAtsJobs
} from '../multiAtsJobService';
import type { JobPosting } from '../../types';

const job=(title:string,location:string,description='') : JobPosting => ({
  id:title+'-'+location,title,company:'Example Employer',location,workplaceType:'Unspecified',
  salary:'Undisclosed',postedDate:'Today',jobDescriptionRaw:description,url:'https://example.com/jobs/1',
  source:'Test ATS',skillsRequired:[],fitScore:null,matchedKeywords:[],missingKeywords:[],experienceLevel:'Unspecified'
});

describe('multi ATS employer search',()=>{
  beforeEach(()=>{
    clearMultiAtsCache();
    vi.stubGlobal('fetch',vi.fn(async()=>({
      ok:true,status:200,json:async()=>({jobs:[],jobPostings:[],content:[],items:[]})
    } as Response)));
  });
  afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});

  it('defines the configured public employer boards',()=>{
    expect(MULTI_ATS_BOARD_COUNT).toBe(32);
  });

  it('extracts supported ATS provider and board slug from custom career URLs',()=>{
    expect(parseCustomAtsBoardUrl('https://boards.greenhouse.io/acme')).toMatchObject({ats:'greenhouse',slug:'acme'});
    expect(parseCustomAtsBoardUrl('https://jobs.eu.lever.co/contoso')).toMatchObject({ats:'lever',slug:'contoso',tenant:'eu'});
    expect(parseCustomAtsBoardUrl('https://apply.workable.com/example/')).toMatchObject({ats:'workable',slug:'example'});
    expect(parseCustomAtsBoardUrl('https://sample.recruitee.com/o/analyst')).toMatchObject({ats:'recruitee',slug:'sample'});
    expect(parseCustomAtsBoardUrl('javascript:alert(1)')).toBeNull();
    expect(parseCustomAtsBoardUrl('https://example.com/careers')).toBeNull();
  });

  it('defaults to incremental pages of twenty jobs',()=>{
    const items=Array.from({length:25},(_,index)=>index);
    expect(paginateAtsJobs(items)).toMatchObject({page:1,totalPages:2,total:25,jobs:items.slice(0,20)});
  });

  it('strips company-overview and benefits sections before retaining qualification sections',()=>{
    const clean=htmlToPlainText('About the Company\nWe build a global culture of innovation.\nRequirements\n• Payroll reconciliation\nBenefits & Perks\n• Paid time off');
    expect(clean).toContain('Payroll reconciliation');
    expect(clean).not.toContain('global culture');
    expect(clean).not.toContain('Paid time off');
  });

  it('removes inline non-evaluative sections and extracts requirement phrases structurally',()=>{
    const clean=htmlToPlainText('About the Company: We are a global culture.\nRequirements: Experience with payroll reconciliation and Excel reporting.\nWe are looking for enthusiastic people.\nApplication Form Fields: Enter your name.\nFollow us: Social channels.');
    expect(clean).toContain('Requirements');
    expect(clean).toContain('payroll reconciliation');
    expect(clean).not.toMatch(/global culture|Enter your name|Social channels/i);
    expect(extractQualificationPills(clean)).toEqual(['payroll reconciliation','Excel reporting']);
  });

  it('decodes nested HTML entities across multiple passes and preserves list breaks',()=>{
    expect(htmlToPlainText('&amp;lt;p&amp;gt;Required&amp;nbsp;skills&amp;lt;/p&amp;gt; &amp;lt;ul&amp;gt;&amp;lt;li&amp;gt;Payroll&amp;lt;/li&amp;gt;&amp;lt;/ul&amp;gt;'))
      .toBe('Required skills\n• Payroll');
  });

  it('splits JD requirement, preferred and responsibility sections and excludes perks',()=>{
    const sections=structureJobDescription('Requirements:\n• AML screening\nPreferred Skills:\n• SQL\nResponsibilities:\n• Investigate alerts\nSenior role\nBenefits:\n• Free lunch\nEqual Opportunity Employer');
    expect(sections.mustHaveSkills).toContain('AML screening');
    expect(sections.preferredSkills).toContain('SQL');
    expect(sections.coreResponsibilities).toContain('Investigate alerts');
    expect(sections.scoringText).not.toMatch(/Free lunch|Equal Opportunity/i);
    expect(sections.seniorityLevel).toBe('senior');
  });

  it('extracts concise qualification phrases instead of generic description words',()=>{
    const pills=extractQualificationPills([
      'Role overview: Join the team and work with partners.',
      'Requirements:',
      '• Payroll reconciliation',
      '• Customer service',
      '• Excel and reporting',
      '• Strong communication skills',
      '• Communication skills',
      '• Interpersonal skills',
      '• Team player',
      'Responsibilities:',
      'Manage routine workflows and support colleagues.'
    ].join('\n'));
    expect(pills).toContain('Payroll reconciliation');
    expect(pills).toContain('Customer service');
    expect(pills).toContain('Excel and reporting');
    expect(pills).not.toContain('Strong communication skills');
    expect(pills).not.toContain('Communication skills');
    expect(pills).not.toContain('Interpersonal skills');
    expect(pills).not.toContain('Team player');
    expect(pills).not.toContain('Team player');
  });

  it('extracts competencies from full-sentence qualification clauses without narrative tokenization',()=>{
    expect(extractQualificationPills('Requirements:\nExperience with payroll reconciliation and Excel reporting.'))
      .toEqual(['payroll reconciliation','Excel reporting']);
  });

  it('matches generic role tokens across title and full description while ignoring seniority filler',()=>{
    expect(matchAtsRole(job('Data Analyst','Chennai',''), 'Senior Data Analyst')).toBe(100);
    expect(matchAtsRole(job('Operations Associate','Mumbai','Coordinate supply chain operations and vendor coordination'), 'Supply Chain')).toBe(25);
  });

  it('expands equivalent occupation titles and domain terminology locally without widening generic role nouns',()=>{
    expect(expandOccupationSearchTermsLocally('Customer Service Representative')).toEqual(expect.arrayContaining(['customer support agent','client services associate','contact center representative']));
    expect(expandOccupationSearchTermsLocally('AML Analyst')).toEqual(expect.arrayContaining(['fraud investigator','financial crime analyst','kyc analyst']));
    expect(expandOccupationSearchTermsLocally('Analyst')).toEqual([]);
    expect(matchAtsRole(job('Customer Support Agent','Chennai','Resolve client queries'),'Customer Service Representative')).toBeGreaterThan(0);
  });

  it('requires an occupation qualifier instead of matching generic role nouns alone',()=>{
    expect(expandOccupationSearchTermsLocally('Senior Fraud Analyst')).toEqual(expect.arrayContaining(['fraud','fraud detection','financial crime']));
    expect(expandOccupationSearchTermsLocally('Analyst')).toEqual([]);
    expect(matchAtsRole(job('Business Analyst','Chennai','General reporting responsibilities'),'Analyst')).toBe(0);
    expect(matchAtsRole(job('Fraud Operations Specialist','Chennai','Investigate financial crime and suspicious transactions'),'Fraud Analyst')).toBeGreaterThan(0);
  });

  it('stops qualification pills before benefits and removes section headings and employee perks',()=>{
    const pills=extractQualificationPills('Requirements:\n• Payroll reconciliation\n• Required Skills\n• Excel\nBenefits & Perks:\n• Meal allowance\n• Paid time off\nAbout Us\n• Team culture');
    expect(pills).toContain('Payroll reconciliation');
    expect(pills).toContain('Excel');
    expect(pills).not.toContain('Required Skills');
    expect(pills).not.toContain('Meal allowance');
    expect(pills).not.toContain('Paid time off');
    expect(pills).not.toContain('Team culture');
  });

  it('uses role relevance and recency as tie-breakers after ATS score, not preferred city',()=>{
    const ranked=rankAtsJobs([
      {...job('Business Analyst','Chennai','reporting'),fitScore:75,postedDate:'2026-11-20'},
      {...job('Fraud Analyst','Remote','fraud investigation'),fitScore:75,postedDate:'2026-11-29'},
      {...job('Fraud Analyst','Chennai','fraud investigation'),fitScore:75,postedDate:'2026-11-25'}
    ],'Fraud Analyst','Chennai');
    expect(ranked.map(item=>item.title)).toEqual(['Fraud Analyst','Fraud Analyst','Business Analyst']);
    expect(ranked[0].postedDate).toBe('2026-11-29');
  });

  it('ranks full-profile fit before preferred-city and role-title tie-breakers',()=>{
    const ranked=rankAtsJobs([
      {...job('Fraud Analyst','Chennai','fraud'),fitScore:62},
      {...job('Fraud Analyst','Remote','fraud'),fitScore:91}
    ],'Fraud Analyst','Chennai');
    expect(ranked[0].location).toBe('Remote');

    const tied=rankAtsJobs([
      {...job('Business Analyst','Chennai','reporting'),fitScore:80},
      {...job('Fraud Analyst','Chennai','fraud investigation'),fitScore:80}
    ],'Fraud Analyst','Chennai');
    expect(tied[0].title).toBe('Fraud Analyst');
  });

  it('paginates at ten jobs per page',()=>{
    const items=Array.from({length:25},(_,index)=>index);
    expect(paginateAtsJobs(items,1,10)).toMatchObject({page:1,totalPages:3,total:25,jobs:items.slice(0,10)});
    expect(paginateAtsJobs(items,2,10)).toMatchObject({page:2,totalPages:3,jobs:items.slice(10,20)});
    expect(paginateAtsJobs(items,99,10).page).toBe(3);
  });

  it('emits Wave 1 results before Wave 2 and reports all 31 boards when complete',async()=>{
    const progress: {wave:string;completedBoards:number;jobs:JobPosting[]}[]=[];
    const result=await searchMultiAtsJobs('accountant','Chennai',null,event=>progress.push(event));
    expect(progress.map(item=>item.wave)).toEqual(['wave1','wave2']);
    expect(progress[0].completedBoards).toBe(19);
    expect(progress[1].completedBoards).toBe(32);
    expect(result.loadedBoards).toBe(32);
    expect(result.totalBoards).toBe(32);
  });
});
