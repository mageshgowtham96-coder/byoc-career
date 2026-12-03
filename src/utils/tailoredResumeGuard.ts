import type { MasterResume, TailoredBullet } from '../types';

export interface TailoredStructureCheck { valid: boolean; issues: string[]; }
const normalize = (value: string): string => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
const numbers = (value: string): string[] => value.match(/(?:₹|\$)?\b\d[\d,]*(?:\.\d+)?\s*%?/g) || [];
const CLICHES = ['spearheaded','mastered','facilitated seamless','orchestrated','leveraged','synergized','cutting-edge','results-driven','game-changer','holistic','dynamic professional','synergy','rockstar','ninja','guru','thought leader','leverage my expertise'];
const DOMAIN_TERMS = ['Chargebacks','Chargeback','AML','anti-money laundering','KYC','know your customer','sanctions screening','wire transfers','loan underwriting','credit underwriting','customer due diligence','SAR filings'];
const TOOL_TERMS = ['Microsoft Access','Power BI','Power Query','Tableau','Salesforce','SAP','Oracle','Jira','ServiceNow','Splunk','SAS','Alteryx','QuickBooks','Python','JavaScript','TypeScript','Java','C#','C++','SQL','Excel','Google Analytics','AWS','Azure','Google Cloud','Kubernetes','Docker','GitHub','Git','Figma','MATLAB','Workday','Zendesk','HubSpot','Confluence','SharePoint','Visio','Outlook','PowerPoint','Word'];
const hasPhrase = (text: string, phrase: string): boolean => {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\const hasPhrase = (text: string, phrase: string): boolean => text.toLocaleLowerCase().includes(phrase.toLocaleLowerCase());');
  const startsWithWord = /^[\\p{L}\\p{N}]/u.test(phrase);
  const endsWithWord = /[\\p{L}\\p{N}]$/u.test(phrase);
  const pattern = `${startsWithWord ? '\\b' : ''}${escaped}${endsWithWord ? '\\b' : ''}`;
  return new RegExp(pattern, 'iu').test(text);
};
function hasUnsupportedNumber(source: string, candidate: string): boolean { const allowed = new Set(numbers(source).map(v => v.replace(/\s+/g, ''))); return numbers(candidate).some(v => !allowed.has(v.replace(/\s+/g, ''))); }
function hasUnsupportedTool(source: string, candidate: string): boolean { return TOOL_TERMS.some(tool => hasPhrase(candidate, tool) && !hasPhrase(source, tool)) || DOMAIN_TERMS.some(term => hasPhrase(candidate, term) && !hasPhrase(source, term)); }

/** Keep only skills already explicitly recorded in the Master Resume. */
export function filterVerifiedTailoredSkills(masterResume: MasterResume, skills: unknown): string[] {
  const source = [...masterResume.skills.technical, ...masterResume.skills.soft, ...masterResume.skills.tools, ...masterResume.skills.domains];
  const verified = new Map(source.map(skill => [skill.trim().toLocaleLowerCase(), skill.trim()]));
  if (!Array.isArray(skills)) return [];
  const result: string[] = [];
  for (const value of skills) { if (typeof value !== 'string') continue; const match = verified.get(value.trim().toLocaleLowerCase()); if (match && !result.some(item => normalize(item) === normalize(match))) result.push(match); }
  return result;
}

/** Rebuild exact Master Resume bullet slots; unsafe replacements revert to the source bullet. */
export function sanitizeTailoredResumeBullets(masterResume: MasterResume, rawBullets: unknown): TailoredBullet[] {
  const candidates = Array.isArray(rawBullets) ? rawBullets.filter(item => item && typeof item === 'object') as Record<string, unknown>[] : [];
  const sourceEvidence = JSON.stringify(masterResume);
  const used = new Set<number>();
  return masterResume.experiences.flatMap(experience => experience.bullets.map(originalBullet => {
    const candidateIndex = candidates.findIndex((candidate, index) => {
      if (used.has(index) || typeof candidate.originalBullet !== 'string' || normalize(candidate.originalBullet) !== normalize(originalBullet)) return false;
      if (candidate.experienceId && candidate.experienceId !== experience.id) return false;
      if (candidate.company && normalize(String(candidate.company)) !== normalize(experience.company)) return false;
      if (candidate.role && normalize(String(candidate.role)) !== normalize(experience.role)) return false;
      return true;
    });
    let tailoredBullet = originalBullet; let matchRationale = 'Original Master Resume wording retained.';
    if (candidateIndex >= 0) {
      used.add(candidateIndex); const candidate = candidates[candidateIndex];
      const proposed = typeof candidate.tailoredBullet === 'string' ? candidate.tailoredBullet.trim() : '';
      const unsafe = !proposed || hasUnsupportedNumber(originalBullet, proposed) || hasUnsupportedTool(sourceEvidence, proposed) || CLICHES.some(phrase => proposed.toLocaleLowerCase().includes(phrase));
      if (!unsafe) { tailoredBullet = proposed; matchRationale = typeof candidate.matchRationale === 'string' && candidate.matchRationale.trim() ? candidate.matchRationale.trim() : 'Reworded using evidence from the Master Resume.'; }
    }
    return { experienceId: experience.id, company: experience.company, role: experience.role, originalBullet, tailoredBullet, matchRationale, verified: true };
  }));
}

export function validateTailoredResumeStructure(masterResume: MasterResume, bullets: TailoredBullet[], narratives: string[] = [], skills: string[] = []): TailoredStructureCheck {
  const issues: string[] = []; const expected = masterResume.experiences.flatMap(experience => experience.bullets.map(originalBullet => ({ experience, originalBullet }))); const consumed = new Set<TailoredBullet>();
  const verifiedSkills = new Set([...masterResume.skills.technical, ...masterResume.skills.soft, ...masterResume.skills.tools, ...masterResume.skills.domains].map(normalize));
  for (const item of expected) {
    const matches = bullets.filter(bullet => bullet.experienceId === item.experience.id && normalize(bullet.originalBullet) === normalize(item.originalBullet));
    if (matches.length !== 1) { issues.push(`${item.experience.role}: expected one tailored match for each original bullet; found ${matches.length}.`); continue; }
    const match = matches[0]; consumed.add(match);
    if (normalize(match.company) !== normalize(item.experience.company) || normalize(match.role) !== normalize(item.experience.role)) issues.push(`${item.experience.role}: a company or role label changed.`);
    if (hasUnsupportedNumber(item.originalBullet, match.tailoredBullet)) issues.push(`${item.experience.role}: a new numeric claim was introduced.`);
    if (hasUnsupportedTool(JSON.stringify(masterResume), match.tailoredBullet)) issues.push(`${item.experience.role}: an unverified software tool was introduced.`);
    if (CLICHES.some(phrase => match.tailoredBullet.toLocaleLowerCase().includes(phrase))) issues.push(`${item.experience.role}: a generic resume cliché was introduced.`);
  }
  if (bullets.some(bullet => !consumed.has(bullet))) issues.push('The tailored output contains bullets that do not map to an original experience bullet.');
  for (const skill of skills) if (!verifiedSkills.has(normalize(skill))) issues.push(`An unverified skill was introduced: ${skill}.`);
  const sourceNumbers = new Set(numbers(JSON.stringify(masterResume)).map(value => value.replace(/\s+/g, '')));
  for (const narrative of narratives) { for (const value of numbers(narrative)) if (!sourceNumbers.has(value.replace(/\s+/g, ''))) issues.push(`A new numeric claim (${value}) was introduced in the summary or cover letter.`); if (CLICHES.some(phrase => narrative.toLocaleLowerCase().includes(phrase))) issues.push('A generic resume cliché was introduced in the summary or cover letter.'); }
  return { valid: issues.length === 0, issues: [...new Set(issues)] };
}