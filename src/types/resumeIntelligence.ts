export type OwnershipTier = 'owner_builder' | 'contributor_executor' | 'passive_participant';
export type RecencyTier = 'current_role' | 'recent_3yr' | 'older';

export interface CausalityBullet {
  bulletId: string;
  originalText: string;
  roleTitle: string;
  recencyTier: RecencyTier;
  problemBottleneck: string;
  mechanismAction: string;
  measurableDelta: string | null;
  hasQuantifiedMetric: boolean;
  ownershipTier: OwnershipTier;
}

export interface VerifiedSkill {
  skill: string;
  status: 'proven' | 'claimed_only';
  supportingBulletIds: string[];
  recencyTier: RecencyTier;
  evidenceScore: number;
}

export interface RecruiterObjection {
  objection: string;
  severity: 'high' | 'medium' | 'low';
  honestCounterEvidence: string;
}

export interface ResumeIntelligenceProfile {
  resumeId: string;
  contentHash: string;
  analyzedAt: string;
  analysisSource: 'gemini_structured' | 'deterministic_fallback';
  layer1_structural: {
    verifiedExperienceYears: number;
    roleCount: number;
    progressionPattern: 'upward' | 'lateral' | 'pivot' | 'early_career';
    fluffPhrasesRemoved: string[];
    signalToNoiseRatio: number;
  };
  layer2_causality: CausalityBullet[];
  layer3_ownership: {
    ownerBuilderCount: number;
    contributorCount: number;
    passiveCount: number;
    agencyScore: number;
  };
  layer4_skills: VerifiedSkill[];
  layer5_archetype: {
    coreOperatingArchetype: string;
    primaryRoleTracks: string[];
    adjacentTransferableTracks: string[];
  };
  layer6_swot: {
    strengths: string[];
    weaknesses: string[];
    opportunities: string[];
    threats: string[];
  };
  layer7_objections: RecruiterObjection[];
  layer8_readability: {
    tenSecondClarityScore: number;
    topThirdValueProposition: string;
    structuralWarnings: string[];
  };
}
