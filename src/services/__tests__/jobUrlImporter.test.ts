import { describe, expect, it, vi } from 'vitest';
import { extractJobPostingFromHtml, parseReaderMarkdown, importJobFromUrl } from '../jobUrlImporter';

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
  it('falls back to r.jina.ai without invoking any AI endpoint', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('<html><body>No schema</body></html>', {status:200})).mockResolvedValueOnce(new Response('# QA Engineer\nCompany: Acme\n' + longDescription, {status:200}));
    const result = await importJobFromUrl('https://example.test/job');
    expect(result.extractionSource).toBe('reader-markdown');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain('r.jina.ai/');
    fetchMock.mockRestore();
  });
});
