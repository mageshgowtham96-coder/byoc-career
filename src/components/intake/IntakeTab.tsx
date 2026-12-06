import React, { useEffect, useState, useRef } from 'react';
import { useWizardStore } from '../../store/useWizardStore';
import { useIndianLanguage } from '../../i18n/indianLanguages';
import {
  extractResumeFile,
  parseRawResumeToStructured,
  applyResumeAccountFallback,
  validateExtractedSchema
} from '../../services/extractionService';
import { formatGeminiError, parseResumeWithGemini } from '../../services/geminiService';
import { safeRemoveItem, wipeCachedFormData } from '../../utils/storagePersistence';
import { ExtractionLoadingSkeleton } from './ExtractionLoadingSkeleton';
import { copyTextToClipboard } from '../../utils/clipboard';
import { ChakraLogo } from '../ChakraLogo';
import type { MasterResume, ExperienceItem, TailoredArtifact } from '../../types';
import type { ResumeIntelligenceProfile } from '../../types/resumeIntelligence';
import { analyzeResumeIntelligence, createResumeContentHash, createResumeId } from '../../services/resumeIntelligence';
import {
  UploadCloud,
  FileText,
  Download,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Edit3,
  Sparkles,
  ClipboardCheck,
  FileCode,
  Layers,
  ArrowRight,
  PlusCircle,
  Wrench,
  Gauge,
  Eye,
  Copy
} from 'lucide-react';


type IntelligenceMetric = { label: string; value: string | number };
type IntelligenceDimension = { id: string; title: string; metrics: IntelligenceMetric[] };
type IntelligencePillar = { id: number; range: string; title: string; score: number; dimensions: IntelligenceDimension[] };

export const MasterResumeIntelligenceInspector: React.FC<{ profile: ResumeIntelligenceProfile }> = ({ profile }) => {
  const [expandedPillar, setExpandedPillar] = useState(1);
  const d = profile.dimensions;
  const ratio = (value: number) => Math.round(value * 100) + '%';
  const average = (...scores: number[]) => Math.max(0, Math.min(100, Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length)));
  const pillars: IntelligencePillar[] = [
    { id: 1, range: 'D01–D04', title: 'Timeline & Career Velocity', score: average(d.d02_careerVelocityAndProgression.velocityScore, d.d03_tenureAndGapDiagnostics.tenureStabilityScore, d.d04_employmentContinuityScore.continuityScore), dimensions: [
      { id: 'D01', title: 'Experience Timeline', metrics: [{ label: 'Total years', value: d.d01_experienceTimeline.totalYears + ' yrs' }, { label: 'Roles', value: d.d01_experienceTimeline.roleCount }, { label: 'Career arc', value: d.d01_experienceTimeline.careerArcSummary }] },
      { id: 'D02', title: 'Career Velocity & Progression', metrics: [{ label: 'Velocity score', value: d.d02_careerVelocityAndProgression.velocityScore }, { label: 'Promotions', value: d.d02_careerVelocityAndProgression.promotionCount }, { label: 'Average months per role', value: d.d02_careerVelocityAndProgression.averageMonthsPerRole }] },
      { id: 'D03', title: 'Tenure & Gap Diagnostics', metrics: [{ label: 'Tenure stability', value: d.d03_tenureAndGapDiagnostics.tenureStabilityScore }, { label: 'Gaps over 3 months', value: d.d03_tenureAndGapDiagnostics.gapCountOver3Months }, { label: 'Total gap months', value: d.d03_tenureAndGapDiagnostics.totalGapMonths }] },
      { id: 'D04', title: 'Employment Continuity', metrics: [{ label: 'Continuity score', value: d.d04_employmentContinuityScore.continuityScore }, { label: 'Active employment ratio', value: ratio(d.d04_employmentContinuityScore.activeEmploymentRatio) }] }
    ]},
    { id: 2, range: 'D05–D08', title: 'Education & External Proof', score: average(d.d05_educationAndAcademicDepth.educationScore, d.d06_certificationsAndLicenses.certificationScore, d.d07_continuingLearningVelocity.velocityScore, d.d08_portfolioAndExternalArtifacts.artifactScore), dimensions: [
      { id: 'D05', title: 'Education & Academic Depth', metrics: [{ label: 'Highest level', value: d.d05_educationAndAcademicDepth.highestLevel }, { label: 'Education score', value: d.d05_educationAndAcademicDepth.educationScore }] },
      { id: 'D06', title: 'Certifications & Licenses', metrics: [{ label: 'Credentials', value: d.d06_certificationsAndLicenses.count }, { label: 'Certification score', value: d.d06_certificationsAndLicenses.certificationScore }] },
      { id: 'D07', title: 'Continuing Learning Velocity', metrics: [{ label: 'Recent credentials', value: d.d07_continuingLearningVelocity.recentCredentialCount }, { label: 'Velocity score', value: d.d07_continuingLearningVelocity.velocityScore }] },
      { id: 'D08', title: 'Portfolio & External Artifacts', metrics: [{ label: 'Artifacts', value: d.d08_portfolioAndExternalArtifacts.artifactCount }, { label: 'Artifact score', value: d.d08_portfolioAndExternalArtifacts.artifactScore }, { label: 'Impact summary', value: d.d08_portfolioAndExternalArtifacts.artifactImpactSummary }] }
    ]},
    { id: 3, range: 'D09–D12', title: 'Bullet Impact & Ownership', score: average(d.d09_bulletImpactCalibration.averageBulletScore, d.d10_quantificationDensity.densityPercentage, d.d11_ownershipAndAgencyTier.agencyScore, d.d12_actionVerbStrength.strongVerbRatio * 100), dimensions: [
      { id: 'D09', title: 'Bullet Impact Calibration', metrics: [{ label: 'Average bullet score', value: d.d09_bulletImpactCalibration.averageBulletScore }, { label: 'High-impact bullets', value: d.d09_bulletImpactCalibration.highImpactBullets }, { label: 'Total bullets', value: d.d09_bulletImpactCalibration.totalBullets }] },
      { id: 'D10', title: 'Quantification Density', metrics: [{ label: 'Density', value: d.d10_quantificationDensity.densityPercentage + '%' }, { label: 'Quantified bullets', value: d.d10_quantificationDensity.quantifiedBullets }] },
      { id: 'D11', title: 'Ownership & Agency Tier', metrics: [{ label: 'Dominant tier', value: d.d11_ownershipAndAgencyTier.dominantTier }, { label: 'Agency score', value: d.d11_ownershipAndAgencyTier.agencyScore }] },
      { id: 'D12', title: 'Action Verb Strength', metrics: [{ label: 'Strong verb ratio', value: ratio(d.d12_actionVerbStrength.strongVerbRatio) }, { label: 'Strong verbs', value: d.d12_actionVerbStrength.strongVerbCount }, { label: 'Weak verbs', value: d.d12_actionVerbStrength.weakVerbCount }] }
    ]},
    { id: 4, range: 'D13–D16', title: 'Skills Evidence & Clusters', score: average(d.d13_verifiedSkillEvidence.verificationRatio * 100, d.d14_skillRecencyAndDecay.freshnessScore, Math.min(100, d.d15_integratedSkillClusters.clusterCount * 20), d.d16_domainAndIndustryDepth.domainDepthScore), dimensions: [
      { id: 'D13', title: 'Verified Skill Evidence', metrics: [{ label: 'Verified skills', value: d.d13_verifiedSkillEvidence.verifiedSkillCount }, { label: 'Listed skills', value: d.d13_verifiedSkillEvidence.totalListedSkills }, { label: 'Verification ratio', value: ratio(d.d13_verifiedSkillEvidence.verificationRatio) }] },
      { id: 'D14', title: 'Skill Recency & Decay', metrics: [{ label: 'Freshness score', value: d.d14_skillRecencyAndDecay.freshnessScore }, { label: 'Active skills', value: d.d14_skillRecencyAndDecay.activeSkillsCount }, { label: 'Aging skills', value: d.d14_skillRecencyAndDecay.agingSkillsCount }, { label: 'Stale skills', value: d.d14_skillRecencyAndDecay.staleSkillsCount }] },
      { id: 'D15', title: 'Integrated Skill Clusters', metrics: [{ label: 'Clusters', value: d.d15_integratedSkillClusters.clusterCount }] },
      { id: 'D16', title: 'Domain & Industry Depth', metrics: [{ label: 'Primary domain', value: d.d16_domainAndIndustryDepth.primaryDomain }, { label: 'Domain depth score', value: d.d16_domainAndIndustryDepth.domainDepthScore }, { label: 'Domain narrative', value: d.d16_domainAndIndustryDepth.domainNarrative }] }
    ]},
    { id: 5, range: 'D17–D20', title: 'Leadership & Role Transition', score: average(d.d17_leadershipAndScopeIndex.leadershipScore, d.d18_crossFunctionalCollaboration.collaborationScore, d.d19_roleTransitionReadiness.readinessScore, d.d20_roleQualityAndSeniorityFit.averageRoleQuality), dimensions: [
      { id: 'D17', title: 'Leadership & Scope Index', metrics: [{ label: 'Leadership score', value: d.d17_leadershipAndScopeIndex.leadershipScore }, { label: 'People management signals', value: d.d17_leadershipAndScopeIndex.peopleManagementSignals }, { label: 'Cross-team scope signals', value: d.d17_leadershipAndScopeIndex.crossTeamScopeSignals }] },
      { id: 'D18', title: 'Cross-Functional Collaboration', metrics: [{ label: 'Collaboration score', value: d.d18_crossFunctionalCollaboration.collaborationScore }, { label: 'Collaboration signals', value: d.d18_crossFunctionalCollaboration.collaborationCount }] },
      { id: 'D19', title: 'Role Transition Readiness', metrics: [{ label: 'Readiness score', value: d.d19_roleTransitionReadiness.readinessScore }] },
      { id: 'D20', title: 'Role Quality & Seniority Fit', metrics: [{ label: 'Inferred seniority', value: d.d20_roleQualityAndSeniorityFit.inferredSeniority }, { label: 'Average role quality', value: d.d20_roleQualityAndSeniorityFit.averageRoleQuality }] }
    ]},
    { id: 6, range: 'D21–D24', title: 'ATS Hygiene & Rewrite Queue', score: average(d.d21_atsParseabilityAndStructure.parseabilityScore, Math.max(0, 100 - d.d22_recruiterObjections.objectionCount * 15), Math.max(0, 100 - d.d23_claimVerificationPrompts.promptCount * 10), d.d24_consistencyAndRewriteQueue.consistencyScore), dimensions: [
      { id: 'D21', title: 'ATS Parseability & Structure', metrics: [{ label: 'Parseability score', value: d.d21_atsParseabilityAndStructure.parseabilityScore }] },
      { id: 'D22', title: 'Recruiter Objections', metrics: [{ label: 'Objections', value: d.d22_recruiterObjections.objectionCount }] },
      { id: 'D23', title: 'Claim Verification Prompts', metrics: [{ label: 'Prompts', value: d.d23_claimVerificationPrompts.promptCount }] },
      { id: 'D24', title: 'Consistency & Rewrite Queue', metrics: [{ label: 'Consistency score', value: d.d24_consistencyAndRewriteQueue.consistencyScore }, { label: 'Issues', value: d.d24_consistencyAndRewriteQueue.issues.length }, { label: 'Rewrite queue', value: d.d24_consistencyAndRewriteQueue.priorityQueue.length }] }
    ]}
  ];
  return (
    <section data-testid="master-resume-intelligence-inspector" className="rounded-2xl border border-[#F59E0B]/35 bg-[#060812] p-3 sm:p-4 space-y-3 shadow-[0_0_24px_rgba(245,158,11,0.08)]">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div><h4 className="text-sm font-bold text-[#FBBF24]">24-Dimension Master Resume Intelligence</h4><p className="text-[11px] text-slate-400">Six evidence pillars · 24 deterministic dimensions · read-only</p></div>
        <span className="rounded-full border border-[#EA580C]/40 bg-[#0B0F24] px-2.5 py-1 text-[10px] font-bold text-[#FBBF24]">24 / 24 verified</span>
      </header>
      <div className="grid grid-cols-1 gap-2">
        {pillars.map(pillar => {
          const expanded = expandedPillar === pillar.id;
          const contentId = 'master-intelligence-pillar-' + pillar.id;
          return (
            <section key={pillar.id} className="overflow-hidden rounded-xl border border-[#F59E0B]/20 bg-[#0B0F24]">
              <button type="button" aria-expanded={expanded} aria-controls={contentId} onClick={() => setExpandedPillar(expanded ? 0 : pillar.id)} className="flex min-h-12 w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-[#F59E0B]/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F59E0B]">
                <span className="min-w-0"><span className="block text-[10px] font-bold tracking-wide text-[#F59E0B]">PILLAR {pillar.id} · {pillar.range}</span><span className="block text-xs font-semibold text-slate-100">{pillar.title}</span></span>
                <span className="flex shrink-0 items-center gap-2"><span className="rounded-full border border-[#F59E0B]/35 bg-[#060812] px-2 py-1 text-[10px] font-bold tabular-nums text-[#FBBF24]">{pillar.score}/100</span><span aria-hidden="true" className="text-sm text-[#F59E0B]">{expanded ? '−' : '+'}</span></span>
              </button>
              {expanded && <div id={contentId} className="grid grid-cols-1 gap-2 border-t border-[#F59E0B]/15 p-2 md:grid-cols-2">
                {pillar.dimensions.map(dimension => <article key={dimension.id} data-dimension-card={dimension.id} className="rounded-lg border border-slate-700/70 bg-[#060812] p-3">
                  <h5 className="min-w-0 break-words [overflow-wrap:anywhere] text-xs font-bold text-slate-100"><span className="mr-1 text-[#F59E0B]">{dimension.id}</span>{dimension.title}</h5>
                  <dl className="mt-2 space-y-1.5">{dimension.metrics.map(metric => <div key={metric.label} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-0.5 text-[11px]"><dt className="min-w-0 break-words [overflow-wrap:anywhere] text-slate-400">{metric.label}</dt><dd className="min-w-0 max-w-[65%] break-words [overflow-wrap:anywhere] text-right font-medium text-slate-200">{String(metric.value)}</dd></div>)}</dl>
                </article>)}
              </div>}
            </section>
          );
        })}
      </div>
    </section>
  );
};

export const IntakeTab: React.FC = () => {
  const { t } = useIndianLanguage();
  const {
    masterResume,
    savedResumeProfiles,
    activeResumeId,
    selectResumeProfile,
    user,
    geminiApiKey,
    stagedParsedResume,
    setStagedParsedResume,
    confirmStagedResume,
    clearMasterResume,
    updateMasterResume,
    addExperienceMilestone,
    removeExperienceMilestone,
    hasMasterResume,
    setActiveTab,
    addToast
  } = useWizardStore();

  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingFileName, setProcessingFileName] = useState('Resume_Document.pdf');
  const [scannedFallbackActive, setScannedFallbackActive] = useState(false);
  const [manualPasteText, setManualPasteText] = useState('');
  const [editableStagedSummary, setEditableStagedSummary] = useState('');
  const [editableHeadline, setEditableHeadline] = useState('');
  const [editableName, setEditableName] = useState('');
  const [editableEmail, setEditableEmail] = useState('');
  const [localStagedProfile, setLocalStagedProfile] = useState<MasterResume | null>(stagedParsedResume);
  const [isAiStructuring, setIsAiStructuring] = useState(false);
  const [aiStructuringError, setAiStructuringError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const manualPasteRef = useRef<HTMLTextAreaElement>(null);

  // Clear Master Resume Confirmation State
  const [inspectResumeId, setInspectResumeId] = useState<string | null>(null);
  const inspectedProfile = savedResumeProfiles.find(profile => profile.id === inspectResumeId) || null;
  const inspectedProfileCacheKey = inspectedProfile ? inspectedProfile.id + ':' + createResumeContentHash(inspectedProfile.resume) : '';
  const [intelligenceProfiles, setIntelligenceProfiles] = useState<Record<string, ResumeIntelligenceProfile>>({});
  const [intelligenceLoading, setIntelligenceLoading] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const candidates = new Map<string, { resumeId: string; resume: MasterResume }>();
    savedResumeProfiles.forEach(profile => {
      const profileCacheKey = profile.id + ':' + createResumeContentHash(profile.resume);
      candidates.set(profileCacheKey, { resumeId: profile.id, resume: profile.resume });
    });
    if (stagedParsedResume) {
      const resumeId = createResumeId(stagedParsedResume);
      const profileCacheKey = resumeId + ':' + createResumeContentHash(stagedParsedResume);
      candidates.set(profileCacheKey, { resumeId, resume: stagedParsedResume });
    }
    candidates.forEach(({ resumeId, resume }, profileCacheKey) => {
      if (intelligenceProfiles[profileCacheKey] || intelligenceLoading[profileCacheKey]) return;
      setIntelligenceLoading(current => ({ ...current, [profileCacheKey]: true }));
      void analyzeResumeIntelligence(resumeId, resume).then(result => {
        setIntelligenceProfiles(current => ({ ...current, [profileCacheKey]: result }));
      }).catch((err) => {
        console.warn('Deterministic resume intelligence skipped:', err);
      }).finally(() => {
        setIntelligenceLoading(current => ({ ...current, [profileCacheKey]: false }));
      });
    });
  }, [savedResumeProfiles, stagedParsedResume, intelligenceProfiles, intelligenceLoading]);

  const handleReanalyzeIntelligence = async () => {
    if (!inspectedProfile) return;
    const profileCacheKey = inspectedProfile.id + ':' + createResumeContentHash(inspectedProfile.resume);
    setIntelligenceLoading(current => ({ ...current, [profileCacheKey]: true }));
    try {
      const result = await analyzeResumeIntelligence(inspectedProfile.id, inspectedProfile.resume, undefined, { force: true });
      setIntelligenceProfiles(current => ({ ...current, [profileCacheKey]: result }));
      addToast({ type: 'success', title: 'Resume analysis refreshed', message: 'Deterministic analysis saved on this device.' });
    } catch {
      addToast({ type: 'warning', message: 'Resume analysis could not be saved. Please retry.' });
    } finally {
      setIntelligenceLoading(current => ({ ...current, [profileCacheKey]: false }));
    }
  };

  const handleCopyIntelligenceJson = async () => {
    if (!inspectedProfile) return;
    const profileCacheKey = inspectedProfile.id + ':' + createResumeContentHash(inspectedProfile.resume);
    const intelligence = intelligenceProfiles[profileCacheKey];
    const copied = await copyTextToClipboard(JSON.stringify({ resume: inspectedProfile.resume, intelligence: intelligence || null }, null, 2));
    addToast({ type: copied ? 'success' : 'warning', message: copied ? 'Resume intelligence JSON copied.' : 'Clipboard unavailable; please retry.' });
  };
  const [showClearConfirmModal, setShowClearConfirmModal] = useState(false);
  const [showReplaceMasterConfirm, setShowReplaceMasterConfirm] = useState(false);
  const [showUploadReplace, setShowUploadReplace] = useState(false);

  // Add Work Experience State
  const [showBuilderModal, setShowBuilderModal] = useState(false);
  const [isExportingMaster, setIsExportingMaster] = useState(false);
  const [newRole, setNewRole] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newDates, setNewDates] = useState('');
  const [newBullet1, setNewBullet1] = useState('');
  const [newBullet2, setNewBullet2] = useState('');
  const [newSkillInput, setNewSkillInput] = useState('');

  // Transactional Clear Master Resume Action Handler
  const handleClearMasterResume = () => {
    // 1. Execute deep structural reset in store & force persistent storage sync
    clearMasterResume();
    safeRemoveItem('byoc_career_form_draft');
    wipeCachedFormData({ wipeAllKeys: true });

    // 2. Clean out local input, upload ref, and form draft states
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setManualPasteText('');
    setScannedFallbackActive(false);
    setEditableStagedSummary('');
    setEditableHeadline('');
    setEditableName('');
    setEditableEmail('');
    setLocalStagedProfile(null);
    setAiStructuringError(null);
    setShowReplaceMasterConfirm(false);
    setShowBuilderModal(false);
    setShowClearConfirmModal(false);
    setNewRole('');
    setNewCompany('');
    setNewDates('');
    setNewBullet1('');
    setNewBullet2('');
    setNewSkillInput('');

    // 3. Verify that global readiness selector flags immediately shift to false
    const stillHasResume = hasMasterResume();
    if (stillHasResume) {
      console.warn('Readiness check: hasMasterResume is still reporting true after purge');
    }

    // 4. Dynamically trigger prominent real-time visual success toast
    addToast({
      type: 'success',
      title: 'Resume Cleared',
      message: 'Your saved resume details and draft documents were cleared from this device.',
      duration: 5000
    });
  };

  // Calculate completeness score for the half-built resume detector
  const hasSavedResume = hasMasterResume();


  const handleFileDrop = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];

    setIsProcessing(true);
    setProcessingFileName(file.name);
    setScannedFallbackActive(false);

    try {
      const result = await extractResumeFile(file);

      if (!result.success || result.isScannedImage || result.wordCount < 10) {
        setScannedFallbackActive(true);
        addToast({
          type: 'warning',
          title: result.isScannedImage ? 'Scanned Document Detected' : 'Resume Upload Notice',
          message: result.error || 'No selectable text stream was found. Please paste your resume text below in the manual fallback.'
        });
      } else if (result.parsedProfile) {
        const profileWithAccount = applyResumeAccountFallback(result.parsedProfile, user?.name, user?.email);
        setStagedParsedResume(profileWithAccount);
        setLocalStagedProfile(profileWithAccount);
        setShowReplaceMasterConfirm(false);
        setAiStructuringError(null);
        setEditableStagedSummary(profileWithAccount.summary);
        setEditableHeadline(profileWithAccount.headline);
        setEditableName(profileWithAccount.contactInfo.name || '');
        setEditableEmail(profileWithAccount.contactInfo.email || '');
        addToast({
          type: 'info',
          title: 'Review Required',
          message: `Parsed ${result.wordCount} words. Review & approve before saving to Master Profile.`
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to parse file';
      addToast({
        type: 'error',
        title: 'Parsing Error',
        message: msg
      });
      setScannedFallbackActive(true);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleManualPasteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (manualPasteText.trim().length < 30) {
      addToast({ type: 'warning', message: 'Please paste a complete resume with at least 30 characters.' });
      return;
    }
    setIsProcessing(true);
    setProcessingFileName('Manual_Text_Paste.txt');
    try {
      const words = manualPasteText.trim().split(/\s+/).filter(Boolean);
      const wordCount = words.length;
      const pages = Math.max(1, Math.ceil(wordCount / 450));
      const parsed = parseRawResumeToStructured(manualPasteText, 'Manual_Text_Paste.txt', wordCount, pages, manualPasteText.length);
      const profileWithAccount = applyResumeAccountFallback(parsed, user?.name, user?.email);
      setStagedParsedResume(profileWithAccount);
      setLocalStagedProfile(profileWithAccount);
      setShowReplaceMasterConfirm(false);
      setAiStructuringError(null);
      setEditableStagedSummary(profileWithAccount.summary);
      setEditableHeadline(profileWithAccount.headline);
      setEditableName(profileWithAccount.contactInfo.name || '');
      setEditableEmail(profileWithAccount.contactInfo.email || '');
      setScannedFallbackActive(false);
      setManualPasteText('');
      addToast({ type: 'info', title: 'Manual Text Parsed', message: 'Parsed ' + wordCount + ' words. Please review in the Confirmation slab below.' });
    } catch (error) {
      addToast({ type: 'error', title: 'Parsing Error', message: error instanceof Error ? error.message : 'Could not parse pasted resume text.' });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleAiStructureResume = async () => {
    if (!stagedParsedResume || !geminiApiKey || isAiStructuring) return;
    setIsAiStructuring(true);
    setAiStructuringError(null);
    try {
      const structured = applyResumeAccountFallback(await parseResumeWithGemini(localStagedProfile || stagedParsedResume, geminiApiKey), user?.name, user?.email);
      setStagedParsedResume(structured);
      setEditableStagedSummary(structured.summary);
      setEditableHeadline(structured.headline);
      setEditableName(structured.contactInfo.name || '');
      setEditableEmail(structured.contactInfo.email || '');
      addToast({
        type: 'info',
        title: 'AI Structure Ready for Review',
        message: 'Your local parse is preserved. Compare every field with the original resume before approving.'
      });
    } catch (err: unknown) {
      const message = formatGeminiError(err, 'AI resume structuring failed.');
      setAiStructuringError(message);
      addToast({ type: 'error', title: 'AI Structuring Failed', message });
    } finally {
      setIsAiStructuring(false);
    }
  };

  const handleRevertToLocalParse = () => {
    if (!localStagedProfile) return;
    setStagedParsedResume(localStagedProfile);
    setEditableStagedSummary(localStagedProfile.summary);
    setEditableHeadline(localStagedProfile.headline);
    setEditableName(localStagedProfile.contactInfo.name || '');
    setEditableEmail(localStagedProfile.contactInfo.email || '');
    setAiStructuringError(null);
  };

  const commitStagedResume = async () => {
    if (!stagedParsedResume) return;

    const finalStaged: MasterResume = {
      ...stagedParsedResume,
      contactInfo: {
        ...stagedParsedResume.contactInfo,
        name: editableName.trim() || stagedParsedResume.contactInfo.name,
        email: editableEmail.trim() || stagedParsedResume.contactInfo.email
      },
      headline: editableHeadline || stagedParsedResume.headline,
      summary: editableStagedSummary || stagedParsedResume.summary
    };

    useWizardStore.setState({ stagedParsedResume: finalStaged });
    await confirmStagedResume();
    setShowReplaceMasterConfirm(false);
  };

  const handleMasterResumeExport = async (format:'pdf'|'docx') => {
    if(!masterResume){addToast({type:'warning',message:'Save your resume first.'});return;}
    setIsExportingMaster(true);
    try{
      const artifact:TailoredArtifact={
        id:'master-resume-export-'+Date.now(),
        jobId:'master-resume',
        jobTitle:'Master Resume',
        company:'BYOC',
        selectedVariantId:'master-baseline',
        variants:[],
        tailoredSummary:masterResume.summary||'',
        highlightedSkills:masterResume.skills.technical||[],
        optimizedBullets:[],
        coverLetter:'',
        interviewPrepQuestions:[],
        generationTimestamp:new Date().toISOString(),
        authenticityGuaranteed:true,
        exportedMaterials:[]
      };
      const {generatePdfResume,generateDocxResume,dispatchExportFile}=await import('../../services/exporterService');
      const blob=format==='pdf'?await generatePdfResume(artifact,masterResume):await generateDocxResume(artifact,masterResume);
      const ext=format==='pdf'?'pdf':'docx';
      const mime=format==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const safeName=(masterResume.contactInfo.name||'Candidate').replace(/[^a-zA-Z0-9]/g,'_');
      const saved=await dispatchExportFile(blob,`${safeName}_Master_Resume.${ext}`,mime);
      if(saved)addToast({type:'success',message:`Master resume downloaded as ${ext.toUpperCase()}.`});
    }catch(err){addToast({type:'error',message:err instanceof Error?err.message:'Could not export your resume.'});}
    finally{setIsExportingMaster(false);}
  };

  const handleApproveStaged = () => {
    if (!stagedParsedResume) return;
    if (masterResume) {
      setShowReplaceMasterConfirm(true);
      return;
    }
    commitStagedResume();
  };

  const handleAddMilestone = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRole.trim() || !newCompany.trim()) {
      addToast({ type: 'warning', message: 'Role and Company are required.' });
      return;
    }

    const bullets: string[] = [];
    if (newBullet1.trim()) bullets.push(newBullet1.trim());
    if (newBullet2.trim()) bullets.push(newBullet2.trim());

    if (bullets.length === 0) {
      addToast({ type: 'warning', message: 'Enter at least one impact bullet from your actual experience.' });
      return;
    }

    const [rawStart = '', rawEnd = ''] = newDates.split('-').map((s) => s.trim());

    addExperienceMilestone({
      company: newCompany.trim(),
      role: newRole.trim(),
      startDate: rawStart,
      endDate: rawEnd,
      location: masterResume?.contactInfo.location || '',
      bullets
    });

    setNewRole('');
    setNewCompany('');
    setNewDates('');
    setNewBullet1('');
    setNewBullet2('');
    setShowBuilderModal(false);
  };

  const handleAddSkill = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSkillInput.trim() || !masterResume) return;

    const skillsToAdd = newSkillInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    updateMasterResume((prev) => ({
      ...prev,
      skills: {
        ...prev.skills,
        technical: Array.from(new Set([...prev.skills.technical, ...skillsToAdd]))
      }
    }));

    setNewSkillInput('');
    addToast({ type: 'success', message: `Added ${skillsToAdd.join(', ')} to verified skills.` });
  };

  return (
    <div className="space-y-6 pb-20">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight flex items-center gap-2">
            <FileText className="w-6 h-6 text-amber-400" />
            <span>My Resume</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            Upload PDF, Word, Text, or Markdown files up to 10 MB.
          </p>
        </div>

        {masterResume && (
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              onClick={() => setShowBuilderModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-semibold transition cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Add Work Experience</span>
            </button>
            <button
              onClick={() => setShowClearConfirmModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 text-xs font-semibold transition cursor-pointer"
              title="Clear saved resume and draft documents"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Master Resume</span>
            </button>
          </div>
        )}
      </div>

      {/* Saved resume profiles are encrypted in the local vault. */}
      {savedResumeProfiles.length > 0 && (
        <section className="rounded-2xl border border-amber-500/20 bg-[#0B0F24]/70 p-4 space-y-3">
          <div><h3 className="text-sm font-bold text-white">Saved Resume Profiles ({savedResumeProfiles.length})</h3><p className="text-xs text-slate-400">Choose the profile used by Find Jobs, Vetting and Tailoring.</p></div>
          <div className="grid gap-2 sm:grid-cols-2">
            {savedResumeProfiles.map(profile => (
              <article key={profile.id} className={`rounded-xl border p-3 ${profile.id === activeResumeId ? 'border-emerald-500/50 bg-emerald-500/5' : 'border-slate-700 bg-slate-900/50'}`}>
                <div className="font-semibold text-sm text-white">{profile.resume.contactInfo.name || profile.resume.headline || 'Resume Profile'}</div>
                <p className="text-xs text-amber-300 mt-1">{profile.resume.headline || profile.resume.experiences[0]?.role || 'Role not extracted'}</p>
                <p className="text-[11px] text-slate-400 mt-1">{profile.resume.experiences.length} roles · {[...profile.resume.skills.technical,...profile.resume.skills.tools,...profile.resume.skills.domains].length} skills</p>
                <div className="flex flex-wrap gap-2 mt-3">
                  {profile.id !== activeResumeId ? <button type="button" onClick={() => selectResumeProfile(profile.id)} className="rounded-lg bg-amber-500/15 border border-amber-500/30 px-3 py-2 text-xs font-semibold text-amber-200">Use Profile</button> : <span className="rounded-lg border border-emerald-500/30 px-3 py-2 text-xs font-semibold text-emerald-300">Active Profile</span>}
                  <button type="button" onClick={() => setInspectResumeId(profile.id)} className="inline-flex items-center gap-1 rounded-lg border border-slate-600 px-3 py-2 text-xs text-slate-200"><Eye className="w-3.5 h-3.5"/> Inspect Parsed Resume</button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Mandatory Review Gate (If Staged File Exists) */}
      {stagedParsedResume && (
        <div className="rounded-2xl border-2 border-amber-500 bg-[#0B0F24]/80 p-5 sm:p-6 shadow-2xl relative overflow-hidden animate-in fade-in slide-in-from-top-4">
          <div className="flex items-center gap-2 text-amber-400 font-bold text-xs uppercase tracking-wider mb-2">
            <ClipboardCheck className="w-4 h-4 text-amber-400" />
            <span>{t('Review Your Extracted Resume')}</span>
          </div>

          <h3 className="text-lg font-bold text-white">
            Review Extracted Resume Details
          </h3>
          <p className="text-xs text-slate-400 mt-0.5 mb-4">
            Verify parsed metrics and layout bounds before committing to your master store.
          </p>

          {/* Quick Metrics Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
            <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-700/80">
              <span className="text-[10px] text-slate-400 uppercase font-mono">Word Count</span>
              <p className="text-lg font-bold text-white mt-0.5">{stagedParsedResume.stats.wordCount}</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-700/80">
              <span className="text-[10px] text-slate-400 uppercase font-mono">Est. Pages</span>
              <p className="text-lg font-bold text-white mt-0.5">{stagedParsedResume.stats.pageCount}</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-700/80">
              <span className="text-[10px] text-slate-400 uppercase font-mono">Milestones</span>
              <p className="text-lg font-bold text-amber-400 mt-0.5">{stagedParsedResume.experiences.length}</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-700/80">
              <span className="text-[10px] text-slate-400 uppercase font-mono">Source File</span>
              <p className="text-xs font-semibold text-slate-300 mt-1 truncate">{stagedParsedResume.stats.sourceFileName}</p>
            </div>
          </div>

          <div className="mb-5 rounded-2xl border border-slate-700 bg-slate-900/70 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-amber-200">Extracted Work Experience ({stagedParsedResume.experiences.length})</h4>
              <span className="text-[10px] text-slate-400">Review before saving</span>
            </div>
            {stagedParsedResume.experiences.length ? stagedParsedResume.experiences.map((experience) => (
              <div key={experience.id} className="rounded-xl border border-slate-700 bg-slate-950/60 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-white">{experience.role || 'Role not detected'}</p>
                    <p className="text-[11px] text-slate-400">{experience.company || 'Company not detected'} · {[experience.startDate, experience.endDate].filter(Boolean).join(' – ') || 'Dates not detected'}</p>
                  </div>
                </div>
                {experience.bullets.length > 0 && <ul className="mt-2 space-y-1">{experience.bullets.map((bullet, index) => <li key={index} className="text-[11px] text-slate-300">• {bullet}</li>)}</ul>}
              </div>
            )) : <p className="text-[11px] text-slate-400">No work experience entries were confidently detected. You can add them after reviewing the source text.</p>}
          </div>

          {/* Missing Mandatory Fields Alert Banner */}
          {(() => {
            const validation = validateExtractedSchema(stagedParsedResume);
            if (validation.missingMandatoryFields.length === 0) return null;
            return (
              <div className="mb-5 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-left space-y-2 animate-in fade-in">
                <div className="flex items-center gap-2 text-amber-300 font-bold text-xs">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>Mandatory Application Schema Fields Missing ({validation.missingMandatoryFields.length})</span>
                </div>
                <p className="text-[11px] text-amber-200/90 leading-relaxed">
                  The document extraction stream could not detect: <strong>{validation.missingMandatoryFields.join(', ')}</strong>. You can manually enter or edit these values below before confirming to your Master Profile.
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {validation.missingMandatoryFields.map((field, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-200 border border-amber-500/30 text-[10px] font-mono"
                    >
                      Missing: {field}
                    </span>
                  ))}
                </div>
              </div>
            );
          })()}

          <div className="mb-5 rounded-2xl border border-amber-500/25 bg-slate-900/70 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <h4 className="text-xs font-bold text-amber-200">Optional AI Resume Structuring (Gemini)</h4>
                <p className="mt-1 max-w-3xl text-[11px] leading-relaxed text-slate-400">
                  Local extraction already ran. Nothing is sent automatically. If you click this, the extracted resume text (up to 24,000 characters) is sent to Gemini using your API key to propose structured fields. AI can misread or invent details: compare everything with the source below before approving. The local parse remains available to restore.
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleAiStructureResume()}
                  disabled={!geminiApiKey || isAiStructuring || isProcessing || stagedParsedResume.rawText.length > 24000}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {isAiStructuring ? 'Structuring…' : 'Structure with Gemini'}
                </button>
                {localStagedProfile && stagedParsedResume !== localStagedProfile && (
                  <button
                    type="button"
                    onClick={handleRevertToLocalParse}
                    disabled={isAiStructuring}
                    className="rounded-xl border border-slate-600 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                  >
                    Restore Local Parse
                  </button>
                )}
              </div>
            </div>
            {!geminiApiKey && <p className="text-[11px] text-amber-300">Add a Gemini key in Settings to enable this optional action. The local parser works without an AI key.</p>}
            {stagedParsedResume.rawText.length > 24000 && <p className="text-[11px] text-amber-300">This extracted resume is over the AI structuring limit. Continue with the local parse.</p>}
            {aiStructuringError && <p role="alert" className="text-[11px] text-rose-300">{aiStructuringError}</p>}
            <details className="rounded-xl border border-slate-700 bg-slate-950/60 px-3 py-2">
              <summary className="cursor-pointer text-[11px] font-semibold text-slate-300">View extracted source text locally</summary>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-slate-400">{stagedParsedResume.rawText}</pre>
            </details>
          </div>

          {/* Editable Fields in Review Gate */}
          <div className="space-y-4 mb-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Candidate Full Name
                </label>
                <input
                  type="text"
                  value={editableName}
                  onChange={(e) => setEditableName(e.target.value)}
                  placeholder="Candidate Full Name"
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs font-bold focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  value={editableEmail}
                  onChange={(e) => setEditableEmail(e.target.value)}
                  placeholder="candidate@domain.com"
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Headline / Title
              </label>
              <input
                type="text"
                value={editableHeadline}
                onChange={(e) => setEditableHeadline(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Professional Summary (Review & Edit)
              </label>
              <textarea
                rows={3}
                value={editableStagedSummary}
                onChange={(e) => setEditableStagedSummary(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs leading-relaxed focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Extracted Skills & Competencies ({stagedParsedResume.skills.technical.length})
              </label>
              <div className="flex flex-wrap gap-1.5 p-3 rounded-xl bg-slate-900/60 border border-slate-700">
                {stagedParsedResume.skills.technical.map((skill, i) => (
                  <span
                    key={i}
                    className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[11px] font-mono"
                  >
                    {skill}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Action Buttons for Review Gate */}
          {showReplaceMasterConfirm && masterResume ? (
            <div role="alert" className="mb-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
              <p className="text-xs font-semibold text-amber-100">A Master Resume already exists. Replacing it will make this reviewed profile the active Master Resume; BYOC will not merge the two profiles automatically.</p>
              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowReplaceMasterConfirm(false)}
                  className="rounded-xl border border-slate-600 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                >
                  Keep Current Master
                </button>
                <button
                  type="button"
                  onClick={commitStagedResume}
                  className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-500"
                >
                  Replace Master Resume
                </button>
              </div>
            </div>
          ) : null}

          <div className="flex flex-col sm:flex-row items-center gap-3">
            {!showReplaceMasterConfirm && (
              <button
                onClick={handleApproveStaged}
                className="w-full sm:w-auto flex-1 py-3 px-5 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 transition cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4 text-white" />
                <span>{masterResume ? 'Review Master Resume Replacement' : 'Approve & Save to Master Profile'}</span>
              </button>
            )}
            <button
              onClick={() => {
                setStagedParsedResume(null);
                setLocalStagedProfile(null);
                setShowReplaceMasterConfirm(false);
              }}
              className="w-full sm:w-auto py-3 px-4 rounded-xl border border-slate-700 bg-slate-800 text-slate-400 hover:text-white text-xs font-semibold transition cursor-pointer"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* Active Document Extraction Loading Skeleton & Progress Indicator */}
      {isProcessing && (
        <ExtractionLoadingSkeleton
          fileName={processingFileName}
          isProcessing={isProcessing}
        />
      )}

      {/* Saved resume strip or upload/update zone */}
      {hasSavedResume&&!showUploadReplace&&<div className="byoc-glass rounded-2xl p-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0"><CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0"/><span className="text-sm font-semibold text-emerald-200">{t('Master Resume Saved ✓')}</span></div>
        <button type="button" onClick={()=>setShowUploadReplace(true)} className="rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-200 px-3 py-2 text-xs font-semibold whitespace-nowrap">{t('Update / Replace')}</button>
      </div>}
      {(!hasSavedResume||showUploadReplace)&&<div className="grid grid-cols-1 md:grid-cols-12 gap-5">
        {hasSavedResume&&showUploadReplace&&<button type="button" onClick={()=>setShowUploadReplace(false)} className="md:col-span-12 justify-self-start rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300">{t('Cancel Update')}</button>}
        {/* Upload Dropzone */}
        <div className="md:col-span-7">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!isProcessing) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (!isProcessing) handleFileDrop(e.dataTransfer.files);
            }}
            className={`relative border-2 border-dashed rounded-3xl p-8 text-center transition-all flex flex-col items-center justify-center min-h-[220px] ${
              isProcessing
                ? 'border-amber-500/70 bg-amber-950/30 cursor-wait shadow-xl shadow-amber-500/10'
                : isDragging
                ? 'border-amber-400 bg-amber-500/10 scale-[1.01] cursor-pointer'
                : 'border-slate-700/80 bg-[#0B0F24]/80 hover:bg-[#0B0F24]/80 hover:border-slate-600 cursor-pointer'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.txt,.md"
              aria-label="Upload resume file"
              title="Upload resume file"
              className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 focus-visible:opacity-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400"
              disabled={isProcessing}
              onChange={(e) => handleFileDrop(e.target.files)}
            />

            {isProcessing ? (
              <div className="flex flex-col items-center justify-center py-2 space-y-3 animate-in fade-in">
                <div className="relative flex items-center justify-center">
                  <div className="w-16 h-16 rounded-full border-4 border-amber-500/20 border-t-amber-400 animate-spin" />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <ChakraLogo size={28} spin={true} glow={true} />
                  </div>
                </div>
                <div className="text-center space-y-1">
                  <h4 className="text-sm font-bold text-white flex items-center justify-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-amber-400 animate-bounce" />
                    <span>Extracting Document Structure...</span>
                  </h4>
                  <p className="text-xs text-amber-300 font-mono font-semibold truncate max-w-xs mx-auto">
                    {processingFileName}
                  </p>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {t('Reading your experience, skills, and contact details...')}
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-3 shadow-inner">
                  <UploadCloud className="w-7 h-7" />
                </div>

                <h3 className="text-sm sm:text-base font-bold text-white mb-1">
                  Tap to Upload or Drag Resume File
                </h3>
                <p className="text-xs text-slate-400 max-w-xs mb-3">
                  Accepts .docx, .txt, .md, and basic selectable-text .pdf files up to 10MB (100% local, no raster OCR).
                </p>

                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-slate-700/60 text-slate-300 text-[10px] font-mono">
                    PDF
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-700/60 text-slate-300 text-[10px] font-mono">
                    DOCX
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-700/60 text-slate-300 text-[10px] font-mono">
                    TXT
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-700/60 text-slate-300 text-[10px] font-mono">
                    MD
                  </span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Manual Paste Fallback / Scanned Image Window */}
        <div className="md:col-span-5">
          <div className={`rounded-3xl border p-5 h-full flex flex-col justify-between ${
            scannedFallbackActive
              ? 'border-amber-500 bg-amber-500/10'
              : 'border-slate-700/80 bg-[#0B0F24]/80'
          }`}>
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <FileCode className="w-4 h-4 text-amber-400" />
                  <span>Paste Resume Text</span>
                </span>
                {scannedFallbackActive && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" />
                    Extraction Unsupported
                  </span>
                )}
              </div>

              <p className="text-xs text-slate-400 mb-3 leading-relaxed">
                If your PDF is image-scanned, encrypted, or uses custom font encoding (raster OCR is not included), paste raw resume text here directly.
              </p>

              <textarea
                ref={manualPasteRef}
                rows={5}
                value={manualPasteText}
                onChange={(e) => setManualPasteText(e.target.value)}
                placeholder="Paste full resume text here (Name, Experience bullets, Skills, Education)..."
                className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs leading-relaxed focus:outline-none focus:border-amber-500 resize-none font-mono"
              />
            </div>

            <button
              type="button"
              onClick={handleManualPasteSubmit}
              disabled={!manualPasteText.trim()}
              className="mt-3 w-full py-2.5 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs transition cursor-pointer flex items-center justify-center gap-1.5"
            >
              <span>Parse Pasted Content</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>}

      {/* Active Master Resume Profile Slab */}
      {masterResume ? (
        <div className="rounded-3xl border border-slate-700 bg-[#0B0F24]/80 p-5 sm:p-6 shadow-xl space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-700/80">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold text-white">{masterResume.contactInfo.name}</h3>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 text-[10px] font-mono font-bold">
                  Resume Saved
                </span>
              </div>
              <p className="text-xs text-amber-400 font-medium mt-0.5">{masterResume.headline}</p>
              <div className="text-xs text-slate-400 mt-1 flex flex-wrap gap-x-3 gap-y-1">
                {[masterResume.contactInfo.email, masterResume.contactInfo.phone, masterResume.contactInfo.location]
                  .filter((v): v is string => Boolean(v && v.trim()))
                  .map((val, idx, arr) => (
                    <React.Fragment key={`${val}-${idx}`}>
                      <span>{val}</span>
                      {idx < arr.length - 1 && <span>•</span>}
                    </React.Fragment>
                  ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowBuilderModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition"
              >
                <PlusCircle className="w-3.5 h-3.5 text-amber-400" />
                <span>Add Experience</span>
              </button>
              <button type="button" onClick={()=>void handleMasterResumeExport('docx')} disabled={isExportingMaster} className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-200 text-xs font-semibold disabled:opacity-50">
                <Download className="w-3.5 h-3.5"/><span>{isExportingMaster?'Preparing…':t('Download Master Word (.DOCX)')}</span>
              </button>
              <button type="button" onClick={()=>void handleMasterResumeExport('pdf')} disabled={isExportingMaster} className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-200 text-xs font-semibold disabled:opacity-50">
                <Download className="w-3.5 h-3.5"/><span>{t('Download Master PDF')}</span>
              </button>
              <button
                onClick={() => setActiveTab('sourcing')}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] text-xs font-bold transition shadow-sm cursor-pointer"
              >
                <span>{t('Continue to Find Jobs')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Summary */}
          <div>
            <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
              Executive Summary
            </h4>
            <p className="text-xs text-slate-300 leading-relaxed bg-slate-900/60 p-3.5 rounded-xl border border-amber-500/20">
              {masterResume.summary}
            </p>
          </div>

          {/* Experience Milestones */}
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                Verified Experience Milestones ({masterResume.experiences.length})
              </h4>
              <button
                onClick={() => setShowBuilderModal(true)}
                className="text-[11px] text-amber-400 hover:text-amber-300 font-semibold"
              >
                + Add Experience
              </button>
            </div>
            <div className="space-y-3">
              {masterResume.experiences.map((exp) => (
                <div key={exp.id} className="p-3.5 rounded-xl bg-slate-900/60 border border-amber-500/20 relative">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2">
                    <span className="text-sm font-bold text-white">{exp.role} — <span className="text-slate-400">{exp.company}</span></span>
                    <div className="flex items-center gap-2"><span className="text-[11px] font-mono text-slate-400">{exp.startDate} - {exp.endDate}</span><button type="button" aria-label={`Remove ${exp.role} experience`} onClick={() => removeExperienceMilestone(exp.id)} className="rounded-lg px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/10">Delete</button></div>
                  </div>
                  <ul className="space-y-1 text-xs text-slate-300">
                    {exp.bullets.map((b, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="text-amber-400 mt-0.5">•</span>
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>

          {/* Skills Badges & Quick Skill Adder */}
          <div>
            <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">
              Verified Technical Skills ({masterResume.skills.technical.length})
            </h4>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {masterResume.skills.technical.map((s, i) => (
                <span key={i} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700/80 text-amber-300 text-xs font-mono">{s}<button type="button" aria-label={`Remove ${s}`} onClick={() => updateMasterResume(prev => ({...prev, skills: {...prev.skills, technical: prev.skills.technical.filter(skill => skill !== s)}}))} className="text-slate-400 hover:text-rose-300" title={`Remove ${s}`}>×</button></span>
              ))}
            </div>

            <form onSubmit={handleAddSkill} className="flex gap-2 max-w-md">
              <input
                type="text"
                value={newSkillInput}
                onChange={(e) => setNewSkillInput(e.target.value)}
                placeholder="Add a skill"
                className="flex-1 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold"
              >
                Add Skill
              </button>
            </form>
          </div>
        </div>
      ) : (
        <div className="p-6 sm:p-8 rounded-3xl bg-[#0B0F24]/80 border border-slate-700/60 text-center space-y-3 animate-in fade-in">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center mx-auto">
            <FileText className="w-6 h-6" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-white">No Saved Resume</h4>
            <p className="text-xs text-slate-400 max-w-md mx-auto mt-1 leading-relaxed">
              Your candidate profile is currently cleared. Drop your resume file in the upload zone above, or paste raw text in the manual fallback slab to begin.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              manualPasteRef.current?.focus();
              manualPasteRef.current?.scrollIntoView({ behavior: 'smooth' });
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition cursor-pointer"
          >
            <span>Focus Manual Paste Fallback</span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
          </button>
        </div>
      )}

      {/* Clear Master Resume Confirmation Modal */}
      {showClearConfirmModal && (
        <div data-byoc-modal="true" className="fixed inset-0 z-[110] flex items-start sm:items-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in">
          <div className="w-full max-w-md bg-slate-800 border border-rose-500/40 rounded-3xl p-6 shadow-2xl relative text-left">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  Clear your saved resume?
                </h3>
                <p className="text-xs text-rose-300/80 font-mono">
                  Clear Saved Resume
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-300 mb-5 leading-relaxed">
              This removes your saved resume and the details used to prepare applications. Your previously recorded applications will stay saved.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-700/80">
              <button
                type="button"
                data-byoc-modal-close="true" onClick={() => setShowClearConfirmModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-700 bg-slate-900 text-slate-300 hover:text-white text-xs font-semibold transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleClearMasterResume}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-lg shadow-rose-600/30 transition cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Resume</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Work Experience Modal */}
      {showBuilderModal && (
        <div data-byoc-modal="true" className="fixed inset-0 z-[110] flex items-start sm:items-center bg-black/80 backdrop-blur-md p-4 overflow-y-auto">
          <div className="w-full max-w-lg bg-slate-800 border border-slate-700 rounded-3xl p-6 shadow-2xl relative text-left my-8">
            <h3 className="text-lg font-bold text-white mb-1 flex items-center gap-2">
              <Wrench className="w-5 h-5 text-amber-400" />
              <span>Add Work Experience Panel</span>
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Add a role, company, dates, and achievements from your work history.
            </p>

            <form onSubmit={handleAddMilestone} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Job Title *</label>
                  <input
                    type="text"
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                    placeholder="Job title"
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Company *</label>
                  <input
                    type="text"
                    value={newCompany}
                    onChange={(e) => setNewCompany(e.target.value)}
                    placeholder="Company name"
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Timeframe (Start - End)</label>
                <input
                  type="text"
                  value={newDates}
                  onChange={(e) => setNewDates(e.target.value)}
                  placeholder="Start and end dates"
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Achievement #1</label>
                <textarea
                  rows={2}
                  value={newBullet1}
                  onChange={(e) => setNewBullet1(e.target.value)}
                  placeholder="Describe what you did and the result"
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs leading-relaxed focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Achievement #2</label>
                <textarea
                  rows={2}
                  value={newBullet2}
                  onChange={(e) => setNewBullet2(e.target.value)}
                  placeholder="Describe another achievement"
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs leading-relaxed focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-700">
                <button
                  type="button"
                  data-byoc-modal-close="true" onClick={() => setShowBuilderModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-700 text-slate-300 hover:text-white text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] text-xs font-bold"
                >
                  Save Experience
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {inspectedProfile && (
        <div data-byoc-modal="true" className="fixed inset-0 z-[130] bg-black/80 backdrop-blur-sm p-3 sm:p-6 flex items-center justify-center">
          <section role="dialog" aria-modal="true" aria-labelledby="inspect-resume-title" className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl border border-amber-500/30 bg-[#0B0F24] p-4 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div><h3 id="inspect-resume-title" className="text-lg font-bold text-white">Inspect Parsed Resume</h3><p className="text-xs text-amber-300">{inspectedProfile.resume.contactInfo.name} · {inspectedProfile.resume.headline}</p></div>
              <button type="button" onClick={() => setInspectResumeId(null)} className="rounded-lg border border-slate-600 px-3 py-2 text-xs text-slate-200">Close</button>
            </div>
            {intelligenceLoading[inspectedProfileCacheKey] && <p role="status" className="text-xs text-amber-200">Analyzing resume evidence…</p>}
            {intelligenceProfiles[inspectedProfileCacheKey] ? (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="rounded-lg bg-slate-900 p-2"><p className="text-[10px] text-slate-400">Experience</p><p className="text-lg font-bold text-white">{intelligenceProfiles[inspectedProfileCacheKey].layer1_structural.verifiedExperienceYears} yrs</p></div>
                  <div className="rounded-lg bg-slate-900 p-2"><p className="text-[10px] text-slate-400">Roles</p><p className="text-lg font-bold text-white">{intelligenceProfiles[inspectedProfileCacheKey].layer1_structural.roleCount}</p></div>
                  <div className="rounded-lg bg-slate-900 p-2"><p className="text-[10px] text-slate-400">Agency</p><p className="text-lg font-bold text-white">{intelligenceProfiles[inspectedProfileCacheKey].layer3_ownership.agencyScore}/100</p></div>
                  <div className="rounded-lg bg-slate-900 p-2"><p className="text-[10px] text-slate-400">Clarity</p><p className="text-lg font-bold text-white">{intelligenceProfiles[inspectedProfileCacheKey].layer8_readability.tenSecondClarityScore}/100</p></div>
                </div>
                <details open className="rounded-xl border border-slate-700 p-3">
                  <summary className="cursor-pointer text-sm font-bold text-amber-200">1. Causality &amp; Ownership</summary>
                  <p className="mt-2 text-xs text-slate-400">Signal-to-noise {intelligenceProfiles[inspectedProfileCacheKey].layer1_structural.signalToNoiseRatio}% · Owner/builders {intelligenceProfiles[inspectedProfileCacheKey].layer3_ownership.ownerBuilderCount} · Contributors {intelligenceProfiles[inspectedProfileCacheKey].layer3_ownership.contributorCount} · Passive {intelligenceProfiles[inspectedProfileCacheKey].layer3_ownership.passiveCount}</p>
                  <div className="mt-3 space-y-3">{intelligenceProfiles[inspectedProfileCacheKey].layer2_causality.map(item => <article key={item.bulletId} className="border-l-2 border-amber-500/50 pl-3"><p className="text-xs font-semibold text-white">{item.roleTitle} · {item.ownershipTier.replace(/_/g, ' ')}</p><p className="mt-1 text-sm text-slate-200">{item.originalText}</p>{item.problemBottleneck && <p className="mt-1 text-xs text-slate-400">Problem: {item.problemBottleneck}</p>}<p className="mt-1 text-xs text-slate-300">Action: {item.mechanismAction}</p>{item.measurableDelta && <p className="mt-1 text-xs text-emerald-300">Evidence: {item.measurableDelta}</p>}</article>)}</div>
                </details>
                <details className="rounded-xl border border-slate-700 p-3">
                  <summary className="cursor-pointer text-sm font-bold text-amber-200">2. Proven vs Claimed Skills</summary>
                  <div className="mt-3 flex flex-wrap gap-2">{intelligenceProfiles[inspectedProfileCacheKey].layer4_skills.map(item => <span key={item.skill} className={`rounded-full border px-2 py-1 text-xs ${item.status === 'proven' ? 'border-emerald-500/40 text-emerald-200' : 'border-amber-500/40 text-amber-200'}`}>{item.skill} · {item.status.replace('_', ' ')} · {item.evidenceScore}</span>)}</div>
                </details>
                <details className="rounded-xl border border-slate-700 p-3">
                  <summary className="cursor-pointer text-sm font-bold text-amber-200">3. SWOT</summary>
                  <div className="mt-3 grid sm:grid-cols-2 gap-3">{(['strengths','weaknesses','opportunities','threats'] as const).map(key => <div key={key}><h5 className="text-xs font-semibold capitalize text-slate-300">{key}</h5><ul className="list-disc pl-4 text-xs text-slate-200">{intelligenceProfiles[inspectedProfileCacheKey].layer6_swot[key].map((item,index) => <li key={index}>{item}</li>)}</ul></div>)}</div>
                  <p className="mt-3 text-xs text-slate-300">Operating archetype: {intelligenceProfiles[inspectedProfileCacheKey].layer5_archetype.coreOperatingArchetype || 'Not identified'}</p>
                  <p className="text-xs text-slate-400">Primary tracks: {intelligenceProfiles[inspectedProfileCacheKey].layer5_archetype.primaryRoleTracks.join(', ') || 'Not identified'}</p>
                </details>
                <details className="rounded-xl border border-slate-700 p-3">
                  <summary className="cursor-pointer text-sm font-bold text-amber-200">4. Recruiter Objections &amp; Readability</summary>
                  <div className="mt-3 space-y-2">{intelligenceProfiles[inspectedProfileCacheKey].layer7_objections.map((item,index) => <article key={index} className="rounded-lg bg-slate-900 p-2"><p className="text-xs font-semibold text-white">{item.objection} · {item.severity}</p><p className="mt-1 text-xs text-slate-300">{item.honestCounterEvidence}</p></article>)}</div>
                  <p className="mt-3 text-sm text-slate-200">{intelligenceProfiles[inspectedProfileCacheKey].layer8_readability.topThirdValueProposition}</p>
                  <ul className="mt-2 list-disc pl-4 text-xs text-amber-200">{intelligenceProfiles[inspectedProfileCacheKey].layer8_readability.structuralWarnings.map((item,index) => <li key={index}>{item}</li>)}</ul>
                </details>
                {inspectedProfile.id === activeResumeId && <MasterResumeIntelligenceInspector profile={intelligenceProfiles[inspectedProfileCacheKey]} />}
                <p className="text-[10px] text-slate-500">Source: {intelligenceProfiles[inspectedProfileCacheKey].analysisSource.replace('_', ' ')} · Analyzed {new Date(intelligenceProfiles[inspectedProfileCacheKey].analyzedAt).toLocaleString()}</p>
              </>
            ) : <p className="text-xs text-slate-400">Resume intelligence is being prepared. The analysis is stored locally on this device.</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={Boolean(intelligenceLoading[inspectedProfileCacheKey])} onClick={handleReanalyzeIntelligence} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-bold text-slate-950 disabled:opacity-50"><Sparkles className="w-4 h-4"/> Re-analyze</button>
              <button type="button" onClick={handleCopyIntelligenceJson} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-200"><Copy className="w-4 h-4"/> Copy JSON</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
