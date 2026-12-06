export interface StructuredJobDescription {
  mustHaveSkills: string[];
  preferredSkills: string[];
  coreResponsibilities: string[];
  seniorityLevel: 'junior' | 'mid' | 'senior' | 'lead' | 'unspecified';
  scoringText: string;
}

const EXCLUDED_HEADING = /^(?:about (?:the )?(?:company|us|team|role overview)|company overview|who we are|benefits|perks|compensation|what we offer|equal opportunity|eeo|diversity|privacy|how to apply|application instructions|follow us|our culture|why join us)\s*:?$/i;
const PREFERRED_HEADING = /^(?:preferred(?: skills| qualifications| experience)?|nice to have|desired(?: qualifications| skills)?|bonus(?: skills| points)?|good to have|plus)\s*:?$/i;
const RESP_HEADING = /^(?:responsibilities|key responsibilities|core responsibilities|primary responsibilities|what you(?:'|’)ll do|what you will do|in this role you will|your role|duties|day to day|day-to-day)\s*:?$/i;
const MUST_HEADING = /^(?:required(?: skills| qualifications| experience)?|requirements|minimum qualifications|basic qualifications|must[- ]have(?:s| skills)?|essential(?: criteria| skills| qualifications)?|qualifications|technical skills|skills(?: &| and)? experience|experience|education|certifications|skills|what you bring|who you are)\s*:?$/i;

function normalizeHeadingCandidate(line: string): string {
  return line
    .replace(/^#{1,6}\s*/, '')
    .replace(/^\*\*|\*\*$/g, '')
    .replace(/^__+|__+$/g, '')
    .replace(/:+\s*$/, '')
    .trim();
}

function classifyHeading(heading: string): 'must' | 'preferred' | 'resp' | 'excluded' | null {
  const normalized = normalizeHeadingCandidate(heading);
  if (!normalized || normalized.length > 64) return null;
  if (EXCLUDED_HEADING.test(normalized)) return 'excluded';
  if (PREFERRED_HEADING.test(normalized)) return 'preferred';
  if (RESP_HEADING.test(normalized)) return 'resp';
  if (MUST_HEADING.test(normalized)) return 'must';
  return null;
}

function detectSeniority(
  text: string,
  current: StructuredJobDescription['seniorityLevel']
): StructuredJobDescription['seniorityLevel'] {
  if (/\b(?:vp|vice president|head of|director|principal|staff|distinguished|lead)\b/i.test(text)) {
    return 'lead';
  }
  if (/\b(?:senior|sr\.?|7\+\s*years|8\+\s*years|10\+\s*years)\b/i.test(text) && current !== 'lead') {
    return 'senior';
  }
  if (/\b(?:junior|jr\.?|entry[- ]level|graduate|new grad|intern|internship|0[-–]2\s*years)\b/i.test(text) && current === 'unspecified') {
    return 'junior';
  }
  if (/\b(?:mid[- ]level|intermediate|3[-–]5\s*years|4[-–]6\s*years)\b/i.test(text) && current === 'unspecified') {
    return 'mid';
  }
  return current;
}

function pushCleanedItems(target: string[], value: string): void {
  const parts = value
    .split(/;\s*/)
    .map(part => part.replace(/^[-•*▪◦‣–—]\s*/, '').replace(/\s+/g, ' ').trim())
    .filter(part => part.length >= 2 && part.length <= 280);
  target.push(...parts);
}

const structuredCache = new Map<string, StructuredJobDescription>();

export function structureJobDescription(raw: string): StructuredJobDescription {
  const source = raw || '';
  const cached = structuredCache.get(source);
  if (cached) {
    return {
      mustHaveSkills: [...cached.mustHaveSkills],
      preferredSkills: [...cached.preferredSkills],
      coreResponsibilities: [...cached.coreResponsibilities],
      seniorityLevel: cached.seniorityLevel,
      scoringText: cached.scoringText
    };
  }

  const clean = source
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .trim();

  let bucket: 'must' | 'preferred' | 'resp' | 'other' = 'other';
  const mustList: string[] = [];
  const preferredList: string[] = [];
  const respList: string[] = [];
  const unbucketedBullets: string[] = [];
  let seniority: StructuredJobDescription['seniorityLevel'] = 'unspecified';

  for (const rawLine of clean.split(/\r?\n/)) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine) continue;

    const standaloneHeading = classifyHeading(trimmedLine);
    if (standaloneHeading !== null) {
      bucket = standaloneHeading === 'excluded' ? 'other' : standaloneHeading;
      continue;
    }

    let content = trimmedLine.replace(/^[-•*▪◦‣–—]\s*/, '').trim();
    if (!content) continue;

    const inlineMatch = content.match(/^([^:]{2,55}):\s+(.+)$/);
    if (inlineMatch) {
      const headingPart = inlineMatch[1] || '';
      const valuePart = inlineMatch[2] || '';
      const inlineHeading = classifyHeading(headingPart);
      if (inlineHeading !== null) {
        if (inlineHeading === 'excluded') {
          bucket = 'other';
          continue;
        }
        bucket = inlineHeading;
        content = valuePart.trim();
      }
    }

    seniority = detectSeniority(content, seniority);

    if (bucket === 'must') {
      pushCleanedItems(mustList, content);
    } else if (bucket === 'preferred') {
      pushCleanedItems(preferredList, content);
    } else if (bucket === 'resp') {
      pushCleanedItems(respList, content);
    } else if (
      /^(?:[-•*▪◦‣–—]|\d+[.)])\s+/.test(trimmedLine) ||
      /\b(?:experience|proficient|knowledge|skills?|degree|bachelor|master|build|design|develop|manage|lead|collaborate|architect|implement)\b/i.test(content)
    ) {
      pushCleanedItems(unbucketedBullets, content);
    }
  }

  if (mustList.length === 0 && respList.length === 0 && unbucketedBullets.length > 0) {
    for (const item of unbucketedBullets) {
      if (/\b(?:experience|proficient|knowledge|skills?|degree|bachelor|master|years?|familiarity|strong)\b/i.test(item)) {
        mustList.push(item);
      } else {
        respList.push(item);
      }
    }
  }

  const dedupe = (items: string[], limit: number): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of items) {
      const key = item.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(item);
        if (out.length >= limit) break;
      }
    }
    return out;
  };

  const mustHaveSkills = dedupe(mustList, 60);
  const preferredSkills = dedupe(preferredList, 40);
  const coreResponsibilities = dedupe(respList, 60);
  const scoringText = [...mustHaveSkills, ...preferredSkills, ...coreResponsibilities]
    .join('\n')
    .slice(0, 10000) || clean.slice(0, 10000);

  const result: StructuredJobDescription = {
    mustHaveSkills,
    preferredSkills,
    coreResponsibilities,
    seniorityLevel: seniority,
    scoringText
  };

  if (structuredCache.size >= 200) {
    const firstKey = structuredCache.keys().next().value;
    if (firstKey !== undefined) structuredCache.delete(firstKey);
  }
  structuredCache.set(source, result);

  return {
    mustHaveSkills: [...result.mustHaveSkills],
    preferredSkills: [...result.preferredSkills],
    coreResponsibilities: [...result.coreResponsibilities],
    seniorityLevel: result.seniorityLevel,
    scoringText: result.scoringText
  };
}
