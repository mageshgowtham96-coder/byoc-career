import { describe, expect, it, vi } from 'vitest';
import { extractJobPostingFromHtml, parseReaderMarkdown, importJobFromUrl, parsePastedJobDescription, decodeHtmlEntities } from '../jobUrlImporter';

const longDescription = ('Responsibilities include designing, building, testing and maintaining reliable services. ' +
  'Required qualifications include communication, documentation, collaboration and problem solving. ').repeat(3);

describe('job URL extraction trust guards', () => {
  it('extracts JSON-LD JobPosting data from @graph and cleans HTML paragraphs and bullets', () => {
    const html = `<script type="application/ld+json">${JSON.stringify({'@context':'https://schema.org','@graph':[{'@type':'Organization',name:'Example'},{'@type':'JobPosting',title:'QA Engineer',hiringOrganization:{name:'Acme'},jobLocation:{address:{addressLocality:'Chennai',addressRegion:'TN',addressCountry:'IN'}},description:'<p>Responsibilities include testing systems.</p><ul><li>Write tests</li><li>Report defects</li></ul>'+longDescription}]})}</script>`;
    const result = extractJobPostingFromHtml(html);
    expect(result?.title).toBe('QA Engineer');
    expect(result?.company).toBe('Acme');
    expect(result?.location).toContain('Chennai');
    expect(result?.jobDescriptionRaw).toContain('• Write tests');
    expect(result?.jobDescriptionRaw).not.toContain('<p>');
    expect(result?.extractionSource).toBe('structured-json-ld');
  });
  it('keeps evaluative role sections while discarding company overview and benefit prose', () => {
    const description = [
      '<h2>About the Company</h2><p>We are a global organization with a vibrant culture and exciting story.</p>',
      '<h2>Responsibilities</h2><p>Coordinate payroll reconciliation and maintain accurate operational records. Ensure timely reporting, audit-ready documentation, accurate handoffs, and monthly controls for confidential employee data.</p>',
      '<h2>Benefits &amp; Perks</h2><p>Enjoy paid time off, free meals and team events.</p>',
      '<h2>Requirements</h2><p>Experience with payroll reconciliation and Excel reporting.</p>'
    ].join('');
    const html = `<script type="application/ld+json">${JSON.stringify({'@type':'JobPosting',title:'Payroll Specialist',hiringOrganization:{name:'Example Employer'},description})}</script>`;
    const result = extractJobPostingFromHtml(html);
    expect(result?.jobDescriptionRaw).toContain('Coordinate payroll reconciliation');
    expect(result?.jobDescriptionRaw).toContain('Excel reporting');
    expect(result?.skillsRequired).toEqual(expect.arrayContaining(['payroll reconciliation', 'Excel reporting']));
    expect(result?.jobDescriptionRaw).not.toContain('global organization');
    expect(result?.jobDescriptionRaw).not.toContain('paid time off');
  });

  it('strips inline company, alert, application and social sections while extracting requirement phrases', () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      '@type':'JobPosting', title:'Operations Specialist', hiringOrganization:{name:'Example Employer'},
      description:'About the Company: We are a global culture focused on exciting stories.\nRequirements: Experience with payroll reconciliation and Excel reporting.\nWe are looking for enthusiastic people.\nResponsibilities: Coordinate daily operations and maintain records. Ensure timely reporting, audit-ready documentation, and accurate handoffs across teams.\nBenefits & Perks: Enjoy paid time off and free meals.\nApplication Form Fields: Enter your name and email.\nFollow us: Join our social channels.\nJob Alert Prompts: Subscribe for updates.'
    })}</script>`;
    const result = extractJobPostingFromHtml(html);
    expect(result?.jobDescriptionRaw).toContain('payroll reconciliation');
    expect(result?.jobDescriptionRaw).not.toMatch(/global culture|paid time off|enter your name|social channels|subscribe for updates/i);
    expect(result?.skillsRequired).toEqual(expect.arrayContaining(['payroll reconciliation', 'Excel reporting']));
  });

  it('uses sanitized DOM description fallback after structured data and hydration are absent',()=>{
    const html=`<html><head><title>Data Analyst - Example</title><meta property="og:site_name" content="Example Corp"></head><body>
      <nav>Home Jobs Cookie Preferences</nav><header>Global navigation</header><div class="cookie-banner">Accept cookies</div>
      <main><h1>Data Analyst</h1><article class="job-description"><h2>Responsibilities</h2><p>${longDescription}</p><h2>Benefits</h2><p>Free meals and paid time off.</p></article><form id="application-form"><input name="email"></form><footer>Privacy policy</footer></main>
    </body></html>`;
    const result=extractJobPostingFromHtml(html);
    expect(result?.title).toBe('Data Analyst');
    expect(result?.company).toBe('Example Corp');
    expect(result?.jobDescriptionRaw.length).toBeGreaterThanOrEqual(180);
    expect(result?.jobDescriptionRaw).not.toMatch(/Cookie Preferences|Accept cookies|Free meals|Privacy policy|application-form/i);
    expect(result?.extractionSource).toBe('reader-markdown');
  });

  it('recursively extracts hydrated job fields from window.__INITIAL_STATE__',()=>{
    const state={job:{title:'AML Analyst',company:'Example Compliance',description:longDescription,location:'Chennai'}};
    const html=`<script>window.__INITIAL_STATE__ = ${JSON.stringify(state)};</script>`;
    const result=extractJobPostingFromHtml(html);
    expect(result?.title).toBe('AML Analyst');
    expect(result?.company).toBe('Example Compliance');
    expect(result?.extractionSource).toBe('hydrated-json');
  });

  it('extracts long job descriptions from Next.js __NEXT_DATA__ hydrated payloads', () => {
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({props:{pageProps:{job:{job_title:'Operations Manager',company_name:'Veho Tech Inc',job_description:'<p>'+longDescription+'</p>',responsibilities:'Lead ground operations.'}}}})}</script>`;
    const result = extractJobPostingFromHtml(html);
    expect(result?.title).toBe('Operations Manager');
    expect(result?.company).toBe('Veho Tech Inc');
    expect(result?.jobDescriptionRaw).toContain('Responsibilities include');
    expect(result?.extractionSource).toBe('hydrated-json');
  });
  it('extracts JSON-LD descriptions even when the visible page body is empty', () => {
    const html = `<div id="__next"></div><script type="application/ld+json">${JSON.stringify({'@type':'JobPosting',title:'Operations Manager',hiringOrganization:{name:'Veho Tech Inc'},description:'<p>'+longDescription+'</p>'})}</script>`;
    expect(extractJobPostingFromHtml(html)?.jobDescriptionRaw.length).toBeGreaterThanOrEqual(180);
  });
  it('reads nested JSON-LD arrays and TELECOMMUTE', () => {
    const html = `<script type="application/ld+json">${JSON.stringify([{'@graph':[{'@type':'JobPosting',title:'Remote Analyst',hiringOrganization:{name:'Acme'},jobLocationType:'TELECOMMUTE',description:longDescription}]}])}</script>`;
    expect(extractJobPostingFromHtml(html)?.workplaceType).toBe('Remote');
  });
  it('strips reader boilerplate and accepts clean job markdown', () => {
    const result = parseReaderMarkdown('# QA Engineer\nCompany: Acme\nLocation: Chennai\nHome\nSign in\nCookie Preferences\n' + longDescription);
    expect(result?.company).toBe('Acme');
    expect(result?.jobDescriptionRaw).not.toMatch(/Cookie Preferences|Sign in/);
    expect(result?.extractionSource).toBe('reader-markdown');
  });
  it('rejects descriptions shorter than 180 characters and generic titles', () => {
    expect(parseReaderMarkdown('# QA Engineer\nCompany: Acme\nResponsibilities: too short')).toBeNull();
    expect(parseReaderMarkdown('# Login\n' + longDescription)).toBeNull();
  });
  it('rejects login-wall and Cloudflare text', () => {
    expect(parseReaderMarkdown('# QA Engineer\nSign in to view\n' + longDescription)).toBeNull();
    expect(parseReaderMarkdown('# Just a moment...\nEnable JavaScript and cookies')).toBeNull();
    expect(parseReaderMarkdown('# QA Engineer\nAccess Denied\n' + longDescription)).toBeNull();
  });
  it('uses the Jina Reader when embedded job metadata has a short description', async () => {
    const html = `<script type="application/ld+json">${JSON.stringify({'@type':'JobPosting',title:'Operations Manager',hiringOrganization:{name:'Veho Tech Inc'},description:'Short summary only.'})}</script>`;
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(html, {status:200}))
      .mockResolvedValueOnce(new Response('# Operations Manager\nCompany: Veho Tech Inc\n' + longDescription, {status:200}));
    const result = await importJobFromUrl('https://example.test/job');
    expect(result.jobDescriptionRaw.length).toBeGreaterThanOrEqual(180);
    expect(result.extractionSource).toBe('reader-markdown');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockRestore();
  });
  it('falls back to r.jina.ai without invoking any AI endpoint', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('<html><body>No schema</body></html>', {status:200})).mockResolvedValueOnce(new Response('# QA Engineer\nCompany: Acme\n' + longDescription, {status:200}));
    const result = await importJobFromUrl('https://example.test/job-no-schema');
    expect(result.extractionSource).toBe('reader-markdown');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain('r.jina.ai/');
    fetchMock.mockRestore();
  });
});

describe('ATS and Next.js URL import regressions', () => {
  it('resolves Workday postings through the tenant CXS endpoint', async () => {
    const apiPayload = {
      jobPostingInfo: {
        title: 'Operations Analyst',
        companyName: 'Acme Corporation',
        location: 'Chennai, India',
        jobDescription: longDescription
      }
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify(apiPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response('<html><body>Workday posting</body></html>', { status: 200 }));

    const result = await importJobFromUrl('https://acme.myworkdayjobs.com/en-US/External/job/Operations_Analyst_R123');
    expect(result.title).toBe('Operations Analyst');
    expect(result.company).toBe('Acme Corporation');
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'https://acme.myworkdayjobs.com/wday/cxs/acme/External/job/Operations_Analyst_R123'
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockRestore();
  });

  it('extracts the numeric SmartRecruiters posting ID and joins all evaluative sections', async () => {
    const sectionText = {
      jobDescription: { text: 'JOB DESCRIPTION\n' + longDescription },
      responsibilities: { text: 'RESPONSIBILITIES\n' + longDescription },
      qualifications: { text: 'QUALIFICATIONS\n' + longDescription }
    };
    const payload = {
      name: 'Business Operations Analyst',
      company: { name: 'Acme Corporation' },
      location: { fullLocation: 'Chennai, India' },
      jobAd: { sections: sectionText }
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }))
      .mockResolvedValueOnce(new Response('<html><body>SmartRecruiters posting</body></html>', { status: 200 }));

    const result = await importJobFromUrl('https://careers.smartrecruiters.com/Acme/jobs/744000012345678');
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'https://api.smartrecruiters.com/v1/companies/Acme/postings/744000012345678'
    );
    expect(result.jobDescriptionRaw).toContain('JOB DESCRIPTION');
    expect(result.jobDescriptionRaw).toContain('RESPONSIBILITIES');
    expect(result.jobDescriptionRaw).toContain('QUALIFICATIONS');
    expect(result.jobDescriptionRaw.length).toBeGreaterThan(longDescription.length);
    fetchMock.mockRestore();
  });

  it('imports jjenna.ai job data serialized in Next.js App Router Flight chunks', async () => {
    const flightPayload = {
      jobTitle: 'Customer Success Manager',
      companyName: 'Jjenna AI',
      location: 'Remote',
      jobDescription: longDescription
    };
    const serializedChunk = JSON.stringify(JSON.stringify(flightPayload));
    const html = '<html><body><div id="__next"></div><script>self.__next_f.push([1,' + serializedChunk + '])</script></body></html>';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(html, { status: 200 }));

    const result = await importJobFromUrl('https://jjenna.ai/jobs/customer-success-manager');
    expect(result.title).toBe('Customer Success Manager');
    expect(result.company).toBe('Jjenna AI');
    expect(result.jobDescriptionRaw).toContain('Responsibilities include');
    expect(result.extractionSource).toBe('hydrated-json');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockRestore();
  });

  it('uses the Jina Reader URL without encoding the original target URL', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('<html><body>No embedded job metadata</body></html>', { status: 200 }))
      .mockResolvedValueOnce(new Response('# QA Engineer\nCompany: Acme\n' + longDescription, { status: 200 }));

    const result = await importJobFromUrl('https://example.test/job-path?source=mobile');
    expect(result.extractionSource).toBe('reader-markdown');
    expect(String(fetchMock.mock.calls[1][0])).toBe(
      'https://r.jina.ai/https://example.test/job-path?source=mobile'
    );
    fetchMock.mockRestore();
  });
});

describe('clipboard text parsing (no AI calls)', () => {
  it('extracts unfamiliar qualification phrases from structure without a hard-coded skill dictionary', () => {
    const parsed = parsePastedJobDescription(`Job Title: Operations Specialist
Company: Example Corp
Location: Chennai
Required Skills: Payroll reconciliation; vendor onboarding; inventory controls
About the Company: We are a global team with a vibrant culture.`);
    expect(parsed.skills).toEqual(['Payroll reconciliation', 'vendor onboarding', 'inventory controls']);
  });

  it('detects remote, hybrid, on-site, and unspecified workplace types', () => {
    const parse = (workplace: string) => parsePastedJobDescription(
      `Job Title: Operations Specialist
Company: Example Corp
Location: Chennai, Tamil Nadu
Work Arrangement: ${workplace}
Responsibilities include coordinating daily operations, supporting customers, documenting procedures, and working with cross-functional teams.`
    ).workplaceType;

    expect(parse('Fully remote - work from home')).toBe('Remote');
    expect(parse('Hybrid work model with three office days')).toBe('Hybrid');
    expect(parse('On-site, office-based role')).toBe('On-site');
    expect(parse('')).toBe('Unspecified');
  });

  it('extracts labeled job fields and skills deterministically', () => {
    const parsed = parsePastedJobDescription(`Job Title: Support Engineer
Company: Example Corp
Location: Chennai, Tamil Nadu
Required Skills: Python, SQL, Customer Support

Responsibilities include troubleshooting user issues, documenting solutions, and collaborating with engineering teams.`);
    expect(parsed.title).toBe('Support Engineer');
    expect(parsed.company).toBe('Example Corp');
    expect(parsed.location).toBe('Chennai, Tamil Nadu');
    expect(parsed.skills).toContain('Python');
    expect(parsed.skills).toContain('SQL');
    expect(parsed.skills).toContain('Customer Support');
  });
});


describe('HTML entity decoding', () => {
  it('decodes up to three layers of nested entities', () => {
    expect(decodeHtmlEntities('&amp;amp;#39;')).toBe("'");
    expect(decodeHtmlEntities('&amp;lt;strong&amp;gt;Verified&amp;lt;/strong&amp;gt;')).toBe('<strong>Verified</strong>');
    expect(decodeHtmlEntities('A&amp;amp;B')).toBe('A&B');
    expect(decodeHtmlEntities('A\\u00a0B')).toBe('A B');
    expect(decodeHtmlEntities('A\u00a0B')).toBe('A B');
  });
});
