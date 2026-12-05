export type OwnershipTier = 'owner_builder' | 'contributor_executor' | 'passive_participant';
export type RecencyTier = 'current_role' | 'recent_3yr' | 'older';
export type DimensionRecencyTier = 'active' | 'aging' | 'stale';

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


export type DimensionAgencyTier = 'architected' | 'led' | 'executed' | 'assisted';

export interface ParsedCredentialItem {
  title: string;
  institution: string;
  year: string;
  level: 'doctorate' | 'masters' | 'bachelors' | 'diploma' | 'certification' | 'license' | 'coursework';
  verifiedInText: boolean;
}

export interface ExternalArtifactItem {
  type: 'github' | 'portfolio' | 'linkedin' | 'publication' | 'patent' | 'case_study' | 'other';
  urlOrReference: string;
  evidenceSnippet: string;
}

export interface BulletImpactCalibrationItem {
  roleTitle: string;
  company: string;
  bulletText: string;
  hasMetric: boolean;
  hasCausality: boolean;
  ownershipTier: DimensionAgencyTier;
  impactScore: number;
  suggestedRewrite: string;
}

export interface VerifiedSkillDetailedItem {
  skill: string;
  category: 'technical' | 'domain' | 'leadership' | 'tooling' | 'compliance';
  evidenceCount: number;
  recencyTier: DimensionRecencyTier;
  verifiedInExperience: boolean;
  matchedRoles: Array<string>;
}

export interface IntegratedSkillClusterItem {
  clusterName: string;
  skills: Array<string>;
  coOccurrenceCount: number;
  strengthScore: number;
}

export interface RoleTransitionDeltaItem {
  fromRole: string;
  toRole: string;
  seniorityDelta: number;
  skillOverlapRatio: number;
  transitionType: 'promotion' | 'lateral' | 'pivot' | 'step_down';
}

export interface RoleQualityBreakdownItem {
  roleTitle: string;
  company: string;
  durationMonths: number;
  seniorityLabel: string;
  bulletCount: number;
  quantifiedBulletCount: number;
  qualityScore: number;
}

export interface ClaimVerificationPromptItem {
  claimText: string;
  sourceSection: string;
  riskLevel: 'high' | 'medium' | 'low';
  verificationQuestion: string;
}

export interface ConsistencyIssueItem {
  issueType: 'date_overlap' | 'date_gap' | 'title_mismatch' | 'unsubstantiated_skill' | 'metric_ambiguity';
  severity: 'high' | 'medium' | 'low';
  description: string;
  affectedSnippet: string;
}

export interface RewritePriorityQueueItem {
  priorityRank: number;
  targetSection: string;
  originalText: string;
  recommendedText: string;
  expectedScoreGain: number;
  rationale: string;
}

export interface ResumeDimensions24 {
  d01_experienceTimeline: {
    totalMonths: number;
    totalYears: number;
    roleCount: number;
    earliestStartYear: number;
    latestEndYear: number;
    careerArcSummary: string;
  };
  d02_careerVelocityAndProgression: {
    promotionCount: number;
    lateralMoveCount: number;
    pivotCount: number;
    averageMonthsPerRole: number;
    velocityScore: number;
  };
  d03_tenureAndGapDiagnostics: {
    shortestTenureMonths: number;
    longestTenureMonths: number;
    gapCountOver3Months: number;
    totalGapMonths: number;
    tenureStabilityScore: number;
  };
  d04_employmentContinuityScore: {
    continuityScore: number;
    activeEmploymentRatio: number;
    hasCurrentRole: boolean;
  };
  d05_educationAndAcademicDepth: {
    highestLevel: 'doctorate' | 'masters' | 'bachelors' | 'diploma' | 'none';
    items: Array<ParsedCredentialItem>;
    educationScore: number;
  };
  d06_certificationsAndLicenses: {
    count: number;
    items: Array<ParsedCredentialItem>;
    certificationScore: number;
  };
  d07_continuingLearningVelocity: {
    recentCredentialCount: number;
    learningSignals: Array<string>;
    velocityScore: number;
  };
  d08_portfolioAndExternalArtifacts: {
    artifactCount: number;
    items: Array<ExternalArtifactItem>;
    artifactImpactSummary: string;
    artifactScore: number;
  };
  d09_bulletImpactCalibration: {
    totalBullets: number;
    highImpactBullets: number;
    averageBulletScore: number;
    items: Array<BulletImpactCalibrationItem>;
    topRewrites: Array<string>;
  };
  d10_quantificationDensity: {
    quantifiedBullets: number;
    totalBullets: number;
    densityPercentage: number;
    extractedMetrics: Array<string>;
  };
  d11_ownershipAndAgencyTier: {
    dominantTier: DimensionAgencyTier;
    architectedCount: number;
    ledCount: number;
    executedCount: number;
    assistedCount: number;
    agencyScore: number;
  };
  d12_actionVerbStrength: {
    strongVerbCount: number;
    weakVerbCount: number;
    strongVerbRatio: number;
    topStrongVerbs: Array<string>;
  };
  d13_verifiedSkillEvidence: {
    totalListedSkills: number;
    verifiedSkillCount: number;
    unverifiedSkillCount: number;
    verificationRatio: number;
    items: Array<VerifiedSkillDetailedItem>;
  };
  d14_skillRecencyAndDecay: {
    activeSkillsCount: number;
    agingSkillsCount: number;
    staleSkillsCount: number;
    freshnessScore: number;
  };
  d15_integratedSkillClusters: {
    clusterCount: number;
    clusters: Array<IntegratedSkillClusterItem>;
  };
  d16_domainAndIndustryDepth: {
    primaryDomain: string;
    secondaryDomains: Array<string>;
    domainKeywords: Array<string>;
    domainDepthScore: number;
    domainNarrative: string;
  };
  d17_leadershipAndScopeIndex: {
    peopleManagementSignals: number;
    crossTeamScopeSignals: number;
    budgetOrPnlSignals: number;
    leadershipScore: number;
  };
  d18_crossFunctionalCollaboration: {
    stakeholderKeywords: Array<string>;
    collaborationCount: number;
    collaborationScore: number;
  };
  d19_roleTransitionReadiness: {
    transitions: Array<RoleTransitionDeltaItem>;
    readinessScore: number;
  };
  d20_roleQualityAndSeniorityFit: {
    inferredSeniority: string;
    averageRoleQuality: number;
    roleBreakdowns: Array<RoleQualityBreakdownItem>;
  };
  d21_atsParseabilityAndStructure: {
    hasContactEmail: boolean;
    hasPhone: boolean;
    hasSummary: boolean;
    hasExperienceSection: boolean;
    hasSkillsSection: boolean;
    hasEducationSection: boolean;
    parseabilityScore: number;
  };
  d22_recruiterObjections: {
    objectionCount: number;
    objections: Array<RecruiterObjection>;
  };
  d23_claimVerificationPrompts: {
    promptCount: number;
    prompts: Array<ClaimVerificationPromptItem>;
  };
  d24_consistencyAndRewriteQueue: {
    consistencyScore: number;
    issues: Array<ConsistencyIssueItem>;
    priorityQueue: Array<RewritePriorityQueueItem>;
  };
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
  dimensions: ResumeDimensions24;
  verifiedDimensionCount: 24;
}
