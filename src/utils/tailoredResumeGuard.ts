import type { MasterResume, TailoredBullet } from '../types';

export interface TailoredStructureCheck {
  valid: boolean;
  issues: string[];
}

const normalize = (value: string): string => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
const numbers = (value: string): string[] => value.match(/\b\d+(?:[.,]\d+)?%?\b/g) || [];
const CLICHES = [
  'results-driven', 'dynamic professional', 'synergy', 'rockstar',
  'ninja', 'guru', 'thought leader', 'leverage my expertise'
];

/** Verify exact 1:1 bullet mapping and prevent newly introduced numeric claims or clichés. */
export function validateTailoredResumeStructure(
  masterResume: MasterResume,
  bullets: TailoredBullet[],
  narratives: string[] = []
): TailoredStructureCheck {
  const issues: string[] = [];
  const expected = masterResume.experiences.flatMap((experience) =>
    experience.bullets.map((originalBullet) => ({ experience, originalBullet }))
  );
  const consumed = new Set<TailoredBullet>();

  for (const item of expected) {
    const matches = bullets.filter((bullet) =>
      bullet.experienceId === item.experience.id &&
      normalize(bullet.originalBullet) === normalize(item.originalBullet)
    );
    if (matches.length !== 1) {
      issues.push(`${item.experience.role}: expected one tailored match for each original bullet; found ${matches.length}.`);
      continue;
    }
    const match = matches[0];
    consumed.add(match);
    if (normalize(match.company) !== normalize(item.experience.company) ||
        normalize(match.role) !== normalize(item.experience.role)) {
      issues.push(`${item.experience.role}: a company or role label changed.`);
    }
    const sourceNumbers = new Set(numbers(item.originalBullet));
    for (const value of numbers(match.tailoredBullet)) {
      if (!sourceNumbers.has(value)) {
        issues.push(`${item.experience.role}: a new numeric claim (${value}) was introduced.`);
      }
    }
    const lowered = match.tailoredBullet.toLocaleLowerCase();
    if (CLICHES.some((phrase) => lowered.includes(phrase))) {
      issues.push(`${item.experience.role}: a generic resume cliché was introduced.`);
    }
  }

  if (bullets.some((bullet) => !consumed.has(bullet))) {
    issues.push('The tailored output contains bullets that do not map to an original experience bullet.');
  }

  const sourceNumbers = new Set(numbers(JSON.stringify(masterResume)));
  for (const narrative of narratives) {
    for (const value of numbers(narrative)) {
      if (!sourceNumbers.has(value)) issues.push(`A new numeric claim (${value}) was introduced in the summary or cover letter.`);
    }
    const lowered = narrative.toLocaleLowerCase();
    if (CLICHES.some((phrase) => lowered.includes(phrase))) {
      issues.push('A generic resume cliché was introduced in the summary or cover letter.');
    }
  }
  return { valid: issues.length === 0, issues: [...new Set(issues)] };
}
