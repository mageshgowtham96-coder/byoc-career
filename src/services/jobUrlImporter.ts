import type { JobPosting } from '../types';

export type JobExtractionSource = 'structured-json-ld' | 'reader-markdown' | 'manual';
export interface ParsedJobDetails {
  title: string;
  company: string;
  location: string;
  workplaceType: JobPosting['workplaceType'];
  skillsRequired: string[];
  jobDescriptionRaw: string;
  extractionSource: Exclude<JobExtractionSource, 'manual'>;
}
const SKILLS = ['JavaScript','TypeScript','Python','Java','SQL','Excel','Communication','Sales','Customer Service','Accounting','Nursing','Project Management','Logistics','Marketing','Leadership','React','Node.js','AWS','Healthcare','Teaching','Risk Management','Compliance','Human Resources','Recruiting','Operations','Customer Support','Quality Assurance','Data Analysis','Power BI','Tableau','SAP','CRM','Microsoft Office','Financial Analysis','Audit','Documentation','Research','Scheduling','Inventory','Procurement','Cybersecurity','Cloud','Linux','Git'];
const BLOCKED = /sign in to view|join now to see|access denied|just a moment\.\.\.|enable javascript and cookies|login required|captcha|verify you are human/i;
const GENERIC_TITLE = /^(login|log in|404|not found|just a moment|access denied|job listing|careers?)$/i;

function htmlToReadableText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/section|\/article|\/tr)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
function meaningful(text: string): string {
  return text.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !/^(home|jobs|careers|sign in|log in|join now|cookie settings|privacy policy|terms of use|all rights reserved|follow us|share this job|apply now)$/i.test(line))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
function valid(title: string, description: string): boolean {
  const clean = meaningful(description);
  return !GENERIC_TITLE.test(title.trim()) && clean.length >= 180 && !BLOCKED.test(clean);
}
function flattenJsonLd(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(flattenJsonLd);
  if (!value || typeof value !== 'object') return [];
  const obj = value as Record<string, unknown>;
  const out = [obj];
  if (Array.isArray(obj['@graph'])) out.push(...flattenJsonLd(obj['@graph']));
  return out;
}
function hasType(obj: Record<string, unknown>, wanted: string): boolean {
  const t = obj['@type'];
  return (Array.isArray(t) ? t : [t]).some(x => String(x || '').toLowerCase() === wanted.toLowerCase());
}
function textValue(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return String(obj.name || obj['@id'] || '').trim();
  }
  return '';
}
function locationValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(locationValue).filter(Boolean).join(' / ');
  if (!value || typeof value !== 'object') return '';
  const obj = value as Record<string, unknown>;
  const address = (obj.address && typeof obj.address === 'object' ? obj.address : {}) as Record<string, unknown>;
  return [address.addressLocality, address.addressRegion, address.addressCountry, obj.name]
    .map(textValue).filter(Boolean).join(', ');
}
function jobPostingToDetails(job: Record<string, unknown>): ParsedJobDetails | null {
  const title = textValue(job.title);
  const company = textValue(job.hiringOrganization);
  const description = meaningful(htmlToReadableText(String(job.description || '')));
  const remote = String(job.jobLocationType || '').toUpperCase() === 'TELECOMMUTE';
  const location = remote ? 'Remote (TELECOMMUTE)' : locationValue(job.jobLocation) || 'Location unspecified';
  if (!valid(title, description) || !company) return null;
  const lower = description.toLowerCase();
  return {
    title, company, location,
    workplaceType: remote ? 'Remote' : /\bremote\b/i.test(location) ? 'Remote' : /\bhybrid\b/i.test(description) ? 'Hybrid' : 'Unspecified',
    skillsRequired: SKILLS.filter(skill => lower.includes(skill.toLowerCase())),
    jobDescriptionRaw: description,
    extractionSource: 'structured-json-ld'
  };
}
export function extractJobPostingFromHtml(html: string): ParsedJobDetails | null {
  const scripts = html.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || [];
  for (const script of scripts) {
    const body = script.replace(/^<[\s\S]*?>/i, '').replace(/<\/script>\s*$/i, '').trim();
    try {
      const parsed = JSON.parse(body) as unknown;
      const posting = flattenJsonLd(parsed).find(item => hasType(item, 'JobPosting'));
      if (posting) {
        const details = jobPostingToDetails(posting);
        if (details) return details;
      }
    } catch { /* malformed JSON-LD is ignored; reader fallback remains available */ }
  }
  return null;
}
const BOILERPLATE = /^(home|menu|navigation|skip to content|sign in|log in|join now|create account|cookie preferences|accept cookies|privacy policy|terms of use|all rights reserved|follow us|share this job|apply now|related jobs|recommended jobs|you may also like)(\b|\s*[:|])/i;
export function parseReaderMarkdown(markdown: string): ParsedJobDetails | null {
  if (BLOCKED.test(markdown)) return null;
  const lines = markdown.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !BOILERPLATE.test(line) && !/^[-*_]{3,}$/.test(line));
  const clean = (line: string) => line.replace(/^#{1,6}\s*/, '').replace(/^\*\*|\*\*$/g, '').trim();
  const titleLine = lines.find(line => /^#{1,2}\s+/.test(line)) || lines.find(line => /^(job title|title)\s*:/i.test(line));
  const title = titleLine ? clean(titleLine).replace(/^(job title|title)\s*:\s*/i, '') : '';
  const companyLine = lines.find(line => /^(company|employer|hiring organization)\s*:/i.test(line));
  const company = companyLine?.replace(/^[^:]+:\s*/, '').trim() || '';
  const locationLine = lines.find(line => /^(location|job location|work location)\s*:/i.test(line));
  const location = locationLine?.replace(/^[^:]+:\s*/, '').trim() || 'Location unspecified';
  const description = meaningful(lines.filter(line => line !== titleLine && line !== companyLine && line !== locationLine)
    .map(clean).join('\n'));
  if (!valid(title, description)) return null;
  const lower = description.toLowerCase();
  return {
    title, company: company || 'Company not listed', location,
    workplaceType: /\bremote\b/i.test(location + ' ' + description) ? 'Remote' : /\bhybrid\b/i.test(description) ? 'Hybrid' : 'Unspecified',
    skillsRequired: SKILLS.filter(skill => lower.includes(skill.toLowerCase())),
    jobDescriptionRaw: description,
    extractionSource: 'reader-markdown'
  };
}
export async function importJobFromUrl(url: string): Promise<JobPosting> {
  const parsedUrl = new URL(url);
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error('Please enter a valid HTTP(S) job listing URL.');
  let details: ParsedJobDetails | null = null;
  try {
    const direct = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { Accept: 'text/html' } });
    if (direct.ok) details = extractJobPostingFromHtml(await direct.text());
  } catch { /* Cross-origin restrictions are expected; use the reader fallback. */ }
  if (!details) {
    const reader = await fetch('https://r.jina.ai/' + encodeURIComponent(url), {
      signal: AbortSignal.timeout(20000), headers: { Accept: 'text/plain' }
    });
    if (!reader.ok) throw new Error('We could only read part of this page. Please paste the full job description below so your match score is accurate.');
    details = parseReaderMarkdown(await reader.text());
  }
  if (!details) throw new Error('We could only read part of this page. Please paste the full job description below so your match score is accurate.');
  return {
    id: 'url-import-' + Date.now(), title: details.title, company: details.company,
    location: details.location, workplaceType: details.workplaceType, salary: 'Undisclosed',
    postedDate: 'Imported just now', jobDescriptionRaw: details.jobDescriptionRaw, url,
    source: 'URL Auto-Import', extractionSource: details.extractionSource,
    skillsRequired: details.skillsRequired, fitScore: null, matchedKeywords: [],
    missingKeywords: [], experienceLevel: 'Unspecified'
  };
}
