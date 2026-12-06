import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { JobPosting } from '../types';
import { extractWorkAuthorizationEligibility } from './jobSearchService';
import { structureJobDescription } from './jobDescriptionStructure';
export { structureJobDescription } from './jobDescriptionStructure';

export type JobExtractionSource = 'structured-json-ld' | 'hydrated-json' | 'reader-markdown' | 'manual';
export interface ParsedJobDetails {
  title: string;
  company: string;
  location: string;
  workplaceType: JobPosting['workplaceType'];
  skillsRequired: string[];
  jobSections?: ReturnType<typeof structureJobDescription>;
  jobDescriptionRaw: string;
  extractionSource: Exclude<JobExtractionSource, 'manual'>;
}
const BLOCKED = /sign in to view|join now to see|access denied|just a moment\.\.\.|enable javascript and cookies|login required|captcha|verify you are human/i;
const GENERIC_TITLE = /^(login|log in|404|not found|just a moment|access denied|job listing|careers?)$/i;
const MIN_DESCRIPTION_LENGTH = 180;

export function decodeHtmlEntities(value: string): string {
  let decoded = value;
  for (let pass = 0; pass < 3; pass += 1) {
    decoded = decoded
      .replace(/&nbsp;|&#160;|\\u00a0|\u00a0/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_match, decimal: string) => String.fromCodePoint(Number(decimal)));
  }
  return decoded;
}

function htmlToReadableText(html: string): string {
  if (typeof DOMParser !== 'undefined') {
    const document = new DOMParser().parseFromString(html, 'text/html');
    document.querySelectorAll('nav,header,footer,aside,script,style,noscript,form,[role="navigation"],[aria-label*="cookie" i],[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[class*="banner" i],[id*="banner" i],[class*="application-form" i],[id*="application-form" i]').forEach(node => node.remove());
    const walk = (node: Node): string => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
      if (!(node instanceof Element)) return Array.from(node.childNodes).map(walk).join('');
      const tag = node.tagName.toLowerCase();
      if (tag === 'br') return '\n';
      const content = Array.from(node.childNodes).map(walk).join('');
      if (tag === 'li') return '\n• ' + content.trim() + '\n';
      if (/^(p|div|section|article|main|h[1-6]|tr|ul|ol)$/.test(tag)) return '\n' + content + '\n';
      return content;
    };
    const decoded=decodeHtmlEntities(walk(document.body));
    const readable=decoded.replace(/<li\b[^>]*>/gi,'\n• ').replace(/<\/(?:p|div|li|h[1-6]|section|article|tr|ul|ol)\s*>/gi,'\n').replace(/<[^>]+>/g,' ');
    return meaningful(readable).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  const stripped = html.replace(/<(nav|header|footer|aside|form|script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/section|\/article|\/tr)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ').replace(/<[^>]+>/g, ' ');
  return meaningful(decodeHtmlEntities(stripped)).replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const NON_EVALUATIVE_SECTION = /^(?:about (?:(?:the|our) )?(?:company|us|team)|company (?:overview|profile|background)|employer (?:overview|profile)|who we are|our company|our story|our culture|culture|benefits(?: and perks| & perks)?|perks|what we offer|why join us|job alerts?(?: prompts?)?|similar jobs|related jobs|recommended jobs|equal opportunity(?: employer)?|eeo(?: statement)?|privacy(?: notice| policy)?|application (?:form(?: fields?)?|questions|instructions)|how to apply|follow us(?: on social media)?|connect with us|social links|social media)$/i;
const EVALUATIVE_SECTION = /^(?:required skills|preferred skills|technical skills|core competencies|key qualifications|must-have qualifications|job (?:description|overview|summary)|role overview|position overview|responsibilities|what you(?:'|’)ll do|what you will do|duties|qualifications|requirements|required qualifications|minimum qualifications|preferred qualifications|what you bring|skills|experience|education|certifications|knowledge and skills|essential criteria|about the role)$/i;
function stripNonEvaluativeSections(value: string): string {
  let excluded = false;
  const output: string[] = [];
  for (const raw of value.split(/\r?\n/)) {
    const line = raw.trim().replace(/^#{1,6}\s*/, '').replace(/^\*\*(.*?)\*\*:?$/, '$1').trim();
    if (!line) { if (!excluded) output.push(''); continue; }
    const inline = line.match(/^(.{1,80}?):\s+(.+)$/);
    const heading = (inline?.[1] || line).replace(/:$/, '').trim();
    const isHeading = heading.length <= 90 && !/[.!?]$/.test(heading);
    if (isHeading && NON_EVALUATIVE_SECTION.test(heading)) { excluded = true; continue; }
    if (isHeading && EVALUATIVE_SECTION.test(heading)) {
      excluded = false;
      output.push(heading);
      if (inline?.[2]) output.push(inline[2].trim());
      continue;
    }
    if (!excluded) output.push(raw);
  }
  return output.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
function extractQualificationPhrases(description: string): string[] {
  const candidates: string[] = [];
  const addRequirement = (value: string) => {
    let phrase = value.trim().replace(/[.!?]+$/,'').trim();
    phrase = phrase.replace(/^(?:(?:candidates?|applicants?)\s+)?(?:must|should|will|have to)\s+(?:have\s+)?/i,'');
    const hasQualificationPrefix = /^(?:experience|proficiency|knowledge|familiarity|expertise|ability)\s+(?:with|in|of|to)\s+/i.test(phrase);
    phrase = phrase.replace(/^(?:experience|proficiency|knowledge|familiarity|expertise|ability)\s+(?:with|in|of|to)\s+/i,'');
    const pieces = hasQualificationPrefix ? phrase.split(/\s+(?:and|or)\s+/i) : [phrase];
    candidates.push(...pieces.map(item => item.trim()));
  };
  const genericWords = new Set(['and','the','with','from','this','that','are','was','will','must','have','has','our','your','their','you','we','for','of','in','to','a','an','is','be','as','on','by','or','at','experience','years','responsibilities','requirements','qualifications','skills','knowledge','ability','strong','excellent','good','preferred','required','role','job','team','candidate','company','position','work','working','including','communication','interpersonal','teamwork','player','problem','solving','equal','opportunity','employer']);
  let inRequirements = false;
  for (const raw of stripNonEvaluativeSections(description).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const heading = line.replace(/^#{1,6}\s*/,'').replace(/^\*\*(.*?)\*\*:?$/,'$1').replace(/:$/,'').trim();
    const isHeading = heading.length <= 80 && !/[.!?]$/.test(heading) && !/^[-•*]\s/.test(line) && !/:\s+\S/.test(line) && !/[,;|]/.test(line);
    if (isHeading) {
      if (/(?:qualif|require|skill|competenc|experience|education|certification|knowledge|what you bring|what you need)/i.test(heading)) inRequirements = true;
      else if (/(?:responsibilit|duties|job description|job overview|role overview|position overview|about|company|benefit|perk|culture|application|how to apply|equal opportunity|privacy|social|job alert|compensation)/i.test(heading)) inRequirements = false;
      continue;
    }
    const explicitLabel = line.match(/\b(?:required|preferred|technical|core)?\s*(?:skills|competencies|qualifications|requirements)(?:\s*:\s*|\s+(include|are)\s+)([^.!?]+)(?:[.!?]|$)/i);
    if (explicitLabel) {
      const labelledText=explicitLabel[2].trim();
      if(/^(?:experience|proficiency|knowledge|familiarity|expertise|ability)\s+(?:with|in|of|to)\s+/i.test(labelledText)){
        addRequirement(labelledText);
      }else{
        candidates.push(...labelledText.split(/[,;|]|\s+(?:and|or)\s+/i).map(item=>item.trim()));
      }
      inRequirements = true;
      continue;
    }
    if (!inRequirements) continue;
    const bullet = line.match(/^(?:[-*•▪◦]|\d+[.)])\s+(.+)$/);
    if (bullet) addRequirement(bullet[1].trim());
    else if (/[,;|]/.test(line)) candidates.push(...line.split(/[,;|]/).map(item => item.trim()));
    else if (/^(?:experience|proficiency|knowledge|familiarity|expertise|ability)\s+(?:with|in|of|to)\s+/i.test(line) || /^(?:(?:candidates?|applicants?)\s+)?(?:must|should|will|have to)\s+/i.test(line)) addRequirement(line);
  }
  return [...new Map(candidates
    .map(value => value.replace(/^[\s•*\-–—]+/,'').replace(/[.!]+$/,'').replace(/\s+/g,' ').trim())
    .filter(value => value.length >= 2 && value.length <= 56 && value.split(/\s+/).length <= 6)
    .filter(value => {
      const words = value.toLowerCase().match(/[\p{L}\p{N}+#.-]+/gu) || [];
      return words.some(word => !genericWords.has(word));
    })
    .map(value => [value.toLowerCase(), value])
  ).values()].slice(0, 16);
}

function meaningful(text: string): string {
  text = stripNonEvaluativeSections(text);
  return text.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !/^(home|jobs|careers|sign in|log in|join now|cookie settings|privacy policy|terms of use|all rights reserved|follow us|share this job|apply now)$/i.test(line))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
export function cleanJobDescriptionHtml(value: string): string { return meaningful(htmlToReadableText(value)); }
function validTitle(title: string): boolean {
  return !!title.trim() && !GENERIC_TITLE.test(title.trim());
}
function valid(title: string, description: string): boolean {
  const clean = meaningful(description);
  return validTitle(title) && clean.length >= MIN_DESCRIPTION_LENGTH && !BLOCKED.test(clean);
}
function flattenJsonLd(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(flattenJsonLd);
  if (!value || typeof value !== 'object') return [];
  const obj = value as Record<string, unknown>;
  return [obj, ...flattenJsonLd(obj['@graph']), ...flattenJsonLd(obj.mainEntity), ...flattenJsonLd(obj.mainEntityOfPage)];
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
  return [address.addressLocality, address.addressRegion, address.addressCountry, obj.name].map(textValue).filter(Boolean).join(', ');
}
function makeDetails(title: string, company: string, location: string, description: string, source: ParsedJobDetails['extractionSource'], remote = false): ParsedJobDetails | null {
  const clean = meaningful(description), sections=structureJobDescription(clean);
  if (!validTitle(title) || clean.length < MIN_DESCRIPTION_LENGTH || BLOCKED.test(clean)) return null;
  return {
    title: title.trim(), company: company.trim() || 'Company not listed', location: location || 'Location unspecified',
    workplaceType: remote ? 'Remote' : /\bremote\b/i.test(location + ' ' + clean) ? 'Remote' : /\bhybrid\b/i.test(clean) ? 'Hybrid' : 'Unspecified',
    jobSections:sections, skillsRequired: [...new Set([...sections.mustHaveSkills,...sections.preferredSkills,...extractQualificationPhrases(clean).filter(x=>!x.includes(';'))])].slice(0,50),
    jobDescriptionRaw: clean, extractionSource: source
  };
}
function jobPostingToDetails(job: Record<string, unknown>): ParsedJobDetails | null {
  const org = job.hiringOrganization;
  const company = textValue(org) || (org && typeof org === 'object' ? textValue((org as Record<string, unknown>).name) : '');
  const remote = String(job.jobLocationType || '').toUpperCase() === 'TELECOMMUTE';
  return makeDetails(textValue(job.title), company, remote ? 'Remote (TELECOMMUTE)' : locationValue(job.jobLocation) || 'Location unspecified',
    htmlToReadableText(String(job.description || '')), 'structured-json-ld', remote);
}
function extractNextFlightText(html: string): string {
  const chunks: string[] = [];
  const flightPattern = /self\.__next_f\.push\(\s*\[\s*\d+\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\s*\)/g;
  let match: RegExpExecArray | null = flightPattern.exec(html);
  while (match !== null) {
    try {
      const decoded: unknown = JSON.parse(match[1]);
      if (typeof decoded === 'string' && decoded.trim().length > 0) chunks.push(decoded);
    } catch {
      // Ignore malformed flight payload chunk.
    }
    match = flightPattern.exec(html);
  }
  return chunks.join('\n');
}

function parseEmbeddedJson(html: string): unknown[] {
  const structuredPayloads: unknown[] = [];
  const hydrationPayloads: unknown[] = [];
  const scripts = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) || [];
  for (const script of scripts) {
    const attributes = script.slice(0, script.indexOf('>'));
    const body = script.replace(/^<[\s\S]*?>/i, '').replace(/<\/script>\s*$/i, '').trim();
    const structured = /application\/ld\+json/i.test(attributes);
    const hydration = /id\s*=\s*["'](?:__NEXT_DATA__|__INITIAL_STATE__|__NUXT_DATA__)["']/i.test(attributes);
    const assignment = body.match(/(?:window\.)?(?:__INITIAL_STATE__|__NEXT_DATA__)\s*=\s*([\s\S]*?);?\s*$/);
    for (const candidate of [structured || hydration ? body : '', assignment?.[1] || ''].filter(Boolean)) {
      try {
        const parsed = JSON.parse(candidate.trim().replace(/;\s*$/, ''));
        (structured ? structuredPayloads : hydrationPayloads).push(parsed);
      } catch {
        // Ignore malformed/non-JSON script data.
      }
    }
  }
  const flightText = extractNextFlightText(html);
  if (flightText.length >= MIN_DESCRIPTION_LENGTH) {
    const jsonMatches = flightText.match(/\{[^{}]*"(?:jobTitle|job_title|jobDescription|job_description|responsibilities|qualifications|requirements)"[\s\S]{80,12000}?\}/g) || [];
    for (const snippet of jsonMatches) {
      try {
        hydrationPayloads.push(JSON.parse(snippet));
      } catch {
        // Ignore partial flight JSON slice.
      }
    }
  }
  return [...structuredPayloads, ...hydrationPayloads];
}

function flattenTextBlock(value: unknown, depth = 0): string {
  if (depth > 6 || value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(item => flattenTextBlock(item, depth + 1)).filter(Boolean).join('\n');
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return [obj.text, obj.content, obj.value, obj.children, obj.items, obj.bullets]
      .map(item => flattenTextBlock(item, depth + 1)).filter(Boolean).join('\n');
  }
  return '';
}

function collectHydratedCandidates(
  value: unknown,
  out: Array<{ title: string; company: string; location: string; description: string }>,
  depth = 0
): void {
  if (depth > 18 || !value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectHydratedCandidates(item, out, depth + 1);
    return;
  }
  const obj = value as Record<string, unknown>;
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const found = obj[key];
      if (typeof found === 'string' && found.trim()) return found;
      if (found && typeof found === 'object' && !Array.isArray(found)) {
        const nested = textValue(found);
        if (nested) return nested;
      }
    }
    return '';
  };
  const pickRich = (...keys: string[]) => {
    for (const key of keys) {
      const text = flattenTextBlock(obj[key]);
      if (text) return text;
    }
    return '';
  };
  const description = [
    pickRich('job_description', 'jobDescription', 'description', 'descriptionHtml', 'description_html', 'overview', 'summary', 'body'),
    pickRich('responsibilities', 'job_responsibilities', 'duties'),
    pickRich('requirements', 'qualifications', 'job_requirements', 'mustHave', 'preferredQualifications')
  ].filter(Boolean).join('\n\n');
  const title = pick('job_title', 'jobTitle', 'title', 'roleTitle', 'position', 'name');
  const company = pick('company_name', 'companyName', 'employer_name', 'employer', 'hiringOrganization', 'company', 'organization');
  if (description || title || company) {
    out.push({ title, company, location: pick('location', 'job_location', 'locationName', 'city'), description });
  }
  for (const child of Object.values(obj)) collectHydratedCandidates(child, out, depth + 1);
}

function extractDomJobPosting(html: string): ParsedJobDetails | null {
  if (typeof DOMParser === 'undefined') return null;
  const document = new DOMParser().parseFromString(html, 'text/html');
  document.querySelectorAll('nav,header,footer,aside,script,style,noscript,form,[role="navigation"],[aria-label*="cookie" i],[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[class*="banner" i],[id*="banner" i],[class*="application-form" i],[id*="application-form" i]').forEach(node => node.remove());
  const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() || '';
  const docTitle = document.title.trim().split(/\s+[|–—-]\s+/)[0] || '';
  const headingCandidate = Array.from(document.querySelectorAll('h1, h2'))
    .map(el => el.textContent?.trim() || '')
    .find(text => validTitle(text) && text.length <= 120) || '';
  const title = headingCandidate || (validTitle(ogTitle) ? ogTitle.split(/\s+[|–—-]\s+/)[0].trim() : '') || docTitle;
  const company = document.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim()
    || document.querySelector('[itemprop="hiringOrganization"] [itemprop="name"]')?.textContent?.trim()
    || (ogTitle.includes(' at ') ? ogTitle.split(/\s+at\s+/i)[1].split(/\s+[|–—-]\s+/)[0].trim() : '')
    || '';
  const location = document.querySelector('[itemprop="jobLocation"]')?.textContent?.trim()
    || document.querySelector('[class*="location" i]')?.textContent?.trim()
    || 'Location unspecified';
  const targetedNodes = Array.from(document.querySelectorAll('main,article,[class*="description" i],[id*="job-description" i],[id*="jobDescription" i],[class*="content" i],[class*="posting" i]'));
  const candidateNodes = targetedNodes.length > 0 ? targetedNodes : (document.body ? [document.body] : []);
  const descriptions = candidateNodes.map(node => htmlToReadableText(node.innerHTML))
    .filter(text => text.length >= MIN_DESCRIPTION_LENGTH && !BLOCKED.test(text));
  const bodyFallback = document.body ? htmlToReadableText(document.body.innerHTML) : '';
  const description = descriptions.sort((left, right) => right.length - left.length)[0]
    || (bodyFallback.length >= MIN_DESCRIPTION_LENGTH && !BLOCKED.test(bodyFallback) ? bodyFallback : '');
  if (!validTitle(title || '') || description.length < MIN_DESCRIPTION_LENGTH) return null;
  return makeDetails(title || '', company || '', location, description, 'reader-markdown');
}

export function extractJobPostingFromHtml(html: string): ParsedJobDetails | null {
  const payloads = parseEmbeddedJson(html);
  for (const payload of payloads) {
    const posting = flattenJsonLd(payload).find(item => hasType(item, 'JobPosting'));
    if (posting) {
      const details = jobPostingToDetails(posting);
      if (details) return details;
    }
  }
  const hydrated: Array<{ title: string; company: string; location: string; description: string }> = [];
  for (const payload of payloads) collectHydratedCandidates(payload, hydrated);
  const candidate = hydrated.sort((a, b) => b.description.length - a.description.length)
    .find(item => item.description.length >= MIN_DESCRIPTION_LENGTH && validTitle(item.title));
  if (candidate) {
    const details = makeDetails(candidate.title, candidate.company, candidate.location,
      htmlToReadableText(candidate.description), 'hydrated-json');
    if (details) return details;
  }
  const domDetails = extractDomJobPosting(html);
  if (domDetails) return domDetails;
  const flightText = extractNextFlightText(html);
  if (flightText.length >= MIN_DESCRIPTION_LENGTH) return parseReaderMarkdown(flightText);
  return null;
}

const BOILERPLATE = /^(home|menu|navigation|skip to content|sign in|log in|join now|create account|cookie preferences|accept cookies|privacy policy|terms of use|all rights reserved|follow us|share this job|apply now|related jobs|recommended jobs|you may also like|url source|published time|markdown content)(\b|\s*[:|])/i;

export function parseReaderMarkdown(markdown: string): ParsedJobDetails | null {
  if (!markdown || BLOCKED.test(markdown)) return null;
  const rawLines = markdown.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const jinaTitleLine = rawLines.find(line => /^title\s*:/i.test(line));
  const lines = rawLines.filter(line => !BOILERPLATE.test(line) && !/^[-*_]{3,}$/.test(line));
  const clean = (line: string) => line.replace(/^#{1,6}\s*/, '').replace(/^\*\*|\*\*$/g, '').trim();
  const titleLine = jinaTitleLine
    || lines.find(line => /^(job title|title|role|position)\s*:/i.test(line))
    || lines.find(line => /^#{1,2}\s+/.test(line))
    || lines.find(line => {
      const cleaned = clean(line);
      return cleaned.length >= 4 && cleaned.length <= 120 && !/[.!?]$/.test(cleaned) && validTitle(cleaned);
    });
  const rawTitle = titleLine ? clean(titleLine).replace(/^(job title|title|role|position)\s*:\s*/i, '') : '';
  const title = rawTitle.split(/\s+[|–—]\s+/)[0].trim() || rawTitle;
  const companyLine = lines.find(line => /^(company|employer|hiring organization|organization)\s*:/i.test(line));
  const company = companyLine?.replace(/^[^:]+:\s*/, '').trim()
    || (rawTitle.includes(' at ') ? rawTitle.split(/\s+at\s+/i)[1].split(/\s+[|–—]\s+/)[0].trim() : '')
    || '';
  const locationLine = lines.find(line => /^(location|job location|work location|based in)\s*:/i.test(line));
  const location = locationLine?.replace(/^[^:]+:\s*/, '').trim() || 'Location unspecified';
  const description = meaningful(lines
    .filter(line => line !== titleLine && line !== jinaTitleLine && line !== companyLine && line !== locationLine)
    .map(clean).join('\n'));
  if (!valid(title, description)) return null;
  return makeDetails(title, company || 'Company not listed', location, description, 'reader-markdown');
}

async function fetchText(url: string, accept: string): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.get({
      url,
      headers: {
        Accept: accept,
        'Accept-Language': 'en-US,en;q=0.9',
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
      },
      connectTimeout: 15000,
      readTimeout: 15000,
      responseType: 'text'
    });
    if (response.status < 200 || response.status >= 300) throw new Error('HTTP ' + response.status);
    return typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
  }
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15000),
    headers: { Accept: accept }
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.text();
}

async function fetchWorkdayPosting(parsed: URL): Promise<ParsedJobDetails | null> {
  const host = parsed.hostname.toLowerCase();
  if (!host.includes('myworkdayjobs.com') && !host.includes('myworkdaysite.com')) return null;
  const tenant = host.split('.')[0] || '';
  if (!tenant) return null;
  const rawParts = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const parts = rawParts.length > 0 && /^[a-z]{2}-[A-Z]{2}$/i.test(rawParts[0]) ? rawParts.slice(1) : rawParts;
  if (parts.length < 2) return null;
  const site = parts[0];
  const jobMarkerIndex = parts.findIndex(segment => ['job', 'details'].includes(segment.toLowerCase()));
  const jobPathParts = jobMarkerIndex >= 0 ? parts.slice(jobMarkerIndex + 1) : parts.slice(1);
  if (jobPathParts.length === 0) return null;
  const candidatePaths = Array.from(new Set([
    jobPathParts.join('/'),
    jobPathParts[jobPathParts.length - 1]
  ].filter(Boolean)));
  for (const jobPath of candidatePaths) {
    const apiUrl = 'https://' + parsed.hostname + '/wday/cxs/' + encodeURIComponent(tenant)
      + '/' + encodeURIComponent(site) + '/job/'
      + jobPath.split('/').map(encodeURIComponent).join('/');
    try {
      const payload = JSON.parse(await fetchText(apiUrl, 'application/json')) as Record<string, any>;
      const info = (payload.jobPostingInfo || payload) as Record<string, unknown>;
      const title = String(info.title || '').trim();
      const rawDescription = String(info.jobDescription || info.description || '').trim();
      if (!title || !rawDescription) continue;
      const company = String(info.companyName || (payload.hiringOrganization as any)?.name || tenant).trim();
      const location = String(info.location || info.primaryLocation || 'Location unspecified').trim();
      const isRemote = String(info.remoteType || '').toLowerCase().includes('remote');
      const details = makeDetails(title, company, location, htmlToReadableText(rawDescription), 'hydrated-json', isRemote);
      if (details) return details;
    } catch {
      // Try the next Workday CXS path variant.
    }
  }
  return null;
}

async function fetchAtsPosting(parsed: URL): Promise<ParsedJobDetails | null> {
  const workdayDetails = await fetchWorkdayPosting(parsed);
  if (workdayDetails) return workdayDetails;
  const parts = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const host = parsed.hostname.toLowerCase();
  let api = '';
  let ats: 'greenhouse' | 'lever' | 'ashby' | 'smartrecruiters' | '' = '';
  if (host.includes('greenhouse.io') && parts.length >= 2) {
    ats = 'greenhouse';
    const jobsIndex = parts.findIndex(segment => segment.toLowerCase() === 'jobs');
    const boardToken = jobsIndex > 0 ? parts[jobsIndex - 1] : parts[0];
    const jobId = jobsIndex >= 0 && parts[jobsIndex + 1] ? parts[jobsIndex + 1] : parts[parts.length - 1];
    api = 'https://boards-api.greenhouse.io/v1/boards/' + encodeURIComponent(boardToken) + '/jobs/' + encodeURIComponent(jobId) + '?content=true';
  } else if (host === 'jobs.lever.co' && parts.length >= 2) {
    ats = 'lever';
    api = 'https://api.lever.co/v0/postings/' + encodeURIComponent(parts[0]) + '/' + encodeURIComponent(parts[1]) + '?mode=json';
  } else if (host.includes('ashbyhq.com') && parts.length >= 2) {
    ats = 'ashby';
    api = 'https://api.ashbyhq.com/posting-api/job-board/' + encodeURIComponent(parts[0]);
  } else if (host.includes('smartrecruiters.com') && parts.length >= 2) {
    ats = 'smartrecruiters';
    const companyIdentifier = parts[0];
    const numericIdSegment = parts.find(segment => /^\d{6,}/.test(segment));
    const rawPostingSegment = numericIdSegment || parts[parts.length - 1];
    const numericIdMatch = rawPostingSegment.match(/^(\d{6,})/);
    const postingId = numericIdMatch ? numericIdMatch[1] : rawPostingSegment;
    api = 'https://api.smartrecruiters.com/v1/companies/' + encodeURIComponent(companyIdentifier)
      + '/postings/' + encodeURIComponent(postingId);
  }
  if (!ats) return null;
  try {
    const payload = JSON.parse(await fetchText(api, 'application/json, text/html')) as Record<string, any>;
    const item = ats === 'ashby'
      ? (payload.jobs || []).find((job: Record<string, unknown>) => String(job.jobUrl || job.applyUrl || job.id || '').includes(parts[1]))
      : payload;
    if (!item) return null;
    const title = String(item.title || item.text || item.name || '');
    const company = String(item.company?.name || item.companyName || item.organization?.name || (ats === 'smartrecruiters' ? parts[0] : ''));
    const location = String(
      item.location?.fullLocation
      || [item.location?.city, item.location?.region, item.location?.country].filter(Boolean).join(', ')
      || item.location?.name
      || item.categories?.location
      || (typeof item.location === 'string' ? item.location : '')
      || 'Location unspecified'
    );
    const sections = item.jobAd?.sections || {};
    const description = ats === 'greenhouse'
      ? String(item.content || '')
      : ats === 'lever'
        ? [item.description, item.descriptionPlain, ...(item.lists || []).map((list: { text?: string; content?: string }) => [list.text, list.content].filter(Boolean).join('\n'))].filter(Boolean).join('\n\n')
        : ats === 'ashby'
          ? String(item.descriptionHtml || item.description || '')
          : [
              sections.jobDescription?.text,
              sections.responsibilities?.text,
              sections.qualifications?.text,
              sections.additionalInformation?.text
            ].filter(Boolean).join('\n\n');
    return makeDetails(title, company, location, htmlToReadableText(description), 'hydrated-json', Boolean(item.location?.remote));
  } catch {
    return null;
  }
}

const urlImportCache = new Map<string, Promise<JobPosting>>();

function normalizeIncomingJobUrl(rawInput: string): URL {
  const trimmed = (rawInput || '').trim();
  const extractedMatch = trimmed.match(/https?:\/\/[^\s<>"')]+/i);
  const candidate = extractedMatch ? extractedMatch[0].replace(/[.,;:!?]+$/, '') : trimmed;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(candidate);
  } catch {
    throw new Error('Please enter a valid HTTP(S) job listing URL.');
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new Error('Please enter a valid HTTP(S) job listing URL.');
  }
  return parsedUrl;
}

const urlImportCache = new Map<string, Promise<JobPosting>>();

export async function importJobFromUrl(url: string): Promise<JobPosting> {
  const parsedUrl = normalizeIncomingJobUrl(url);
  const cleanUrl = parsedUrl.toString();
  const cached = urlImportCache.get(cleanUrl);
  if (cached) return { ...(await cached) };
  const pending = importJobFromUrlUncached(cleanUrl);
  urlImportCache.set(cleanUrl, pending);
  try {
    return { ...(await pending) };
  } catch (error) {
    if (urlImportCache.get(cleanUrl) === pending) urlImportCache.delete(cleanUrl);
    throw error;
  }
}

async function importJobFromUrlUncached(url: string): Promise<JobPosting> {
  const parsedUrl = normalizeIncomingJobUrl(url);
  let details: ParsedJobDetails | null = await fetchAtsPosting(parsedUrl);
  try {
    const html = await fetchText(url, 'application/json, text/html');
    const htmlDetails = extractJobPostingFromHtml(html);
    if (htmlDetails && (!details || htmlDetails.jobDescriptionRaw.length > details.jobDescriptionRaw.length)) {
      details = htmlDetails;
    }
  } catch {
    // Cross-origin restrictions are expected on web; Android uses CapacitorHttp.
  }
  if (!details || details.jobDescriptionRaw.length < MIN_DESCRIPTION_LENGTH) {
    try {
      const readerText = await fetchText('https://r.jina.ai/' + parsedUrl.toString(), 'text/plain, application/json, text/html');
      const readerDetails = parseReaderMarkdown(readerText);
      if (readerDetails && (!details || readerDetails.jobDescriptionRaw.length > details.jobDescriptionRaw.length)) {
        details = readerDetails;
      }
    } catch {
      // Preserve embedded metadata and let the manual-paste gate explain the limitation.
    }
  }
  if (!details || details.jobDescriptionRaw.length < MIN_DESCRIPTION_LENGTH) {
    throw new Error('This page is login-walled, blocked, or returned less than 180 characters of job requirements. BYOC did not save it or calculate a score. Paste the full JD Text or use Share from the original job app.');
  }
  return {
    id: 'url-import-' + Date.now(),
    title: details.title,
    company: details.company,
    location: details.location,
    workplaceType: details.workplaceType,
    salary: 'Undisclosed',
    postedDate: 'Imported just now',
    jobDescriptionRaw: details.jobDescriptionRaw,
    url,
    source: 'URL Auto-Import',
    extractionSource: details.extractionSource,
    skillsRequired: details.skillsRequired,
    jobSections: details.jobSections,
    fitScore: null,
    eligibility: extractWorkAuthorizationEligibility(details.jobDescriptionRaw),
    matchedKeywords: [],
    missingKeywords: [],
    experienceLevel: 'Unspecified'
  };
}

/** Deterministic extraction from user-provided clipboard/share text; never invokes an AI provider. */
export type ParsedPastedJobDescription = {
  jobSections: ReturnType<typeof structureJobDescription>;
  title: string;
  company: string;
  location: string;
  skills: string[];
  workplaceType: JobPosting['workplaceType'];
};

export function parsePastedJobDescription(text: string): ParsedPastedJobDescription {
  const normalized = text.toLowerCase();
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const labeled = (pattern: RegExp) => lines.find(line => pattern.test(line))?.replace(/^[^:–—]+[:–—]\s*/, '').trim() || '';
  const titleLine = lines.find(line => line.length < 120 && !/^(company|location|job type|employment type|salary|skills)\s*[:–—]/i.test(line));
  const title = labeled(/^(job title|position|role)\s*[:–—]/i) || titleLine?.replace(/^#+\s*/, '').trim().split(/\s+at\s+/i)[0] || '';
  const labeledCompany = labeled(/^(company|employer|organization|hiring company)\s*[:–—]/i);
  const labeledLocation = labeled(/^(location|job location|work location|based in)\s*[:–—]/i);
  const contextLine = lines.find(line => line !== titleLine && /[·|]/.test(line));
  const contextParts = contextLine?.split(/[·|]/).map(part => part.trim()).filter(Boolean) || [];
  const company = labeledCompany || titleLine?.match(/\s+at\s+(.+)$/i)?.[1]?.trim() || contextParts[0] || '';
  const location = labeledLocation || contextParts.slice(1).join(', ') || '';
  const sec=structureJobDescription(text);const skills=[...new Set([...sec.mustHaveSkills,...sec.preferredSkills,...extractQualificationPhrases(text).filter(x=>!x.includes(';'))])].slice(0,50);
  // Prefer explicit remote/hybrid phrases before on-site synonyms because postings
  // often mention an office address alongside a remote or hybrid work arrangement.
  const workplaceType: JobPosting['workplaceType'] =
    /\b(remote(?:[- ]first)?|fully remote|100\s*%\s*remote|work(?:ing)? from home|wfh|telecommut(?:e|ing)|home[- ]based)\b/i.test(normalized)
      ? 'Remote'
      : /\bhybrid(?:[- ](?:work|schedule|model))?\b/i.test(normalized)
        ? 'Hybrid'
        : /\b(on[- ]?site|in[- ]office|office[- ]based|in person|work(?:ing)? at (?:the )?office)\b/i.test(normalized)
          ? 'On-site'
          : 'Unspecified';
  return { title, company, location, skills, workplaceType, jobSections:sec };
}
