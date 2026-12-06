import { afterEach, describe, expect, it, vi } from 'vitest';
import { importJobFromUrl, parseReaderMarkdown } from './jobUrlImporter';

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});

describe('automatic job URL extraction',()=>{
 const markdown=`# Senior Nurse
Company: Care Example
Location: Chennai, India

## Responsibilities
Provide patient care and coordinate clinical services. Required skills include communication and nursing experience. This is a hybrid position with several responsibilities and qualifications described in this detailed job posting. Candidates should demonstrate patient care, documentation, teamwork, clinical assessment and collaboration. This role requires relevant education and licensure.`;
 it('parses the reader markdown and local fallback details',()=>{
  const parsed=parseReaderMarkdown(markdown);
  expect(parsed?.title).toBe('Senior Nurse');
  expect(parsed?.company).toBe('Care Example');
  expect(parsed?.skillsRequired.some(skill => skill.toLowerCase().includes('nursing'))).toBe(true);
  expect(parsed?.jobDescriptionRaw.length).toBeGreaterThan(200);
 });
 it('extracts Jina Reader Title metadata and Markdown headings',()=>{
  const metadata=parseReaderMarkdown(`Title: Senior Nurse
Company: Care Example
Location: Chennai, India

${markdown.replace(/^# Senior Nurse/m,'Senior Nurse')}`);
  expect(metadata?.title).toBe('Senior Nurse');
  const heading=parseReaderMarkdown(markdown);
  expect(heading?.title).toBe('Senior Nurse');
 });
 it('rejects login-wall and too-short content to trigger manual fallback',()=>{
  expect(parseReaderMarkdown('Sign in to continue. Login required.')).toBeNull();
  expect(parseReaderMarkdown('Short page')).toBeNull();
 });
 it('retrieves reader text and returns an unscored job awaiting resume calculation',async()=>{
  const fetchMock=vi.fn().mockResolvedValue({ok:true,status:200,text:async()=>markdown});
  vi.stubGlobal('fetch',fetchMock);
  const job=await importJobFromUrl('https://jobs.example.com/posting/123');
  expect(fetchMock).toHaveBeenNthCalledWith(2,'https://r.jina.ai/https%3A%2F%2Fjobs.example.com%2Fposting%2F123',expect.objectContaining({signal:expect.anything(),headers:{Accept:'text/plain, application/json, text/html'}}));
  expect(job.jobDescriptionRaw).toContain('Provide patient care');
  expect(job.fitScore).toBeNull();
  expect(job.source).toBe('URL Auto-Import');
 });
 it('reuses cached extracted jobs for repeated identical URLs',async()=>{
  const fetchMock=vi.fn().mockResolvedValue({ok:true,status:200,text:async()=>markdown});vi.stubGlobal('fetch',fetchMock);
  const first=await importJobFromUrl('https://jobs.example.com/posting/cache-test');
  const second=await importJobFromUrl('https://jobs.example.com/posting/cache-test');
  expect(second.id).toBe(first.id);expect(fetchMock).toHaveBeenCalledTimes(2);
 });
 it('throws a manual paste fallback error for blocked Jina responses',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,status:200,text:async()=> 'Sign in to continue. Login required.'}));
  await expect(importJobFromUrl('https://linkedin.com/jobs/view/1')).rejects.toThrow(/paste the full JD Text or use Share from the original job app/i);
 });
});
