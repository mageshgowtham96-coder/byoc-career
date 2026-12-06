import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type {
  MasterResume,
  JobPosting,
  TailoredArtifact,
  ApplicationRecord,
  UserWorkspace,
  AppToast,
  ActiveTab,
  ApplicationStatus,
  UnsavedApplicationCandidate,
  ExperienceItem,
  CandidatePreferences,
  CareerApplicationFormState,
  EmailInteraction,
  PortalShortcut,
  ExportedMaterialRecord,
  SavedResumeProfile
} from '../types';
import { clearResumeIntelligenceCache } from '../services/resumeIntelligence';
import {
  configureEncryptedEmailVault,
  syncAndProcessIncomingEmails
} from '../services/emailSyncService';
import {
  DEFAULT_PORTAL_SHORTCUTS,
  mergePortalShortcuts,
  sanitizeExternalHttpUrl
} from '../services/jobSearchService';
import {
  VAULT_STORAGE_KEY,
  hasActiveVaultKey,
  lockVaultSession,
  sanitizeStoredVaultEnvelopeMetadata,
  stripDemoWorkspaceEmail,
  stripDemoWorkspaceName,
  syncUnlockedVault,
  writeStoredVaultEnvelope,
  type DecryptedVaultData,
  type VaultEnvelope
} from '../utils/cryptoVault';
import { compactRejectedApplication, getApplicationCheckInStage, matchesApplicationIdentity, matchesRejectedApplication } from '../utils/applicationLifecycle';
import {
  WORKSPACE_STORE_KEY,
  extractLegacyPlaintextFromRawStore,
  mergeWorkspaceStoreState,
  migrateWorkspaceStoreState,
  sanitizeStoredWorkspaceStoreMetadata,
  sanitizeWorkspaceUser,
  scrubAndVerifyStoredWorkspace,
  type LegacyPlaintextCapture
} from '../utils/vaultMigration';

export const DEFAULT_CANDIDATE_PREFERENCES: CandidatePreferences = {
  country: 'IN',
  preferredLocations: [],
  portals: ['User Import'],
  portalShortcuts: DEFAULT_PORTAL_SHORTCUTS,
  customCareerBoardUrls: [],
  noticePeriod: '',
  expectedCtc: '',
  currentCtc: '',
  totalExperienceYears: null,
  profession: '',
  targetRole: '',
  seniority: '',
  workplaceTypePreference: 'All'
};

function makeSavedResumeProfile(resume: MasterResume, savedAt = new Date().toISOString()): SavedResumeProfile {
  let hash = 2166136261;
  const source = JSON.stringify({
    rawText: resume.rawText,
    contactInfo: resume.contactInfo,
    headline: resume.headline,
    summary: resume.summary,
    skills: {
      technical: Array.isArray(resume.skills?.technical) ? resume.skills.technical : [],
      soft: Array.isArray(resume.skills?.soft) ? resume.skills.soft : [],
      tools: Array.isArray(resume.skills?.tools) ? resume.skills.tools : [],
      domains: Array.isArray(resume.skills?.domains) ? resume.skills.domains : []
    },
    experiences: Array.isArray(resume.experiences) ? resume.experiences : [],
    education: Array.isArray(resume.education) ? resume.education : [],
    projects: Array.isArray(resume.projects) ? resume.projects : [],
    certifications: Array.isArray(resume.certifications) ? resume.certifications : []
  }) || '';
  for (let index = 0; index < source.length; index += 1) hash = Math.imul(hash ^ source.charCodeAt(index), 16777619);
  return { id: 'resume-' + (hash >>> 0).toString(36), resume, savedAt };
}

export function sanitizeUserMetadata(user: UserWorkspace | null): UserWorkspace | null {
  return sanitizeWorkspaceUser(user);
}

function captureAndSanitizeLegacyStore(): LegacyPlaintextCapture | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      sanitizeStoredVaultEnvelopeMetadata(window.localStorage, VAULT_STORAGE_KEY);
      let raw = window.localStorage.getItem(WORKSPACE_STORE_KEY);
      const storeClean = sanitizeStoredWorkspaceStoreMetadata(window.localStorage, WORKSPACE_STORE_KEY);
      if (storeClean.status === 'updated' || storeClean.status === 'clean') {
        raw = storeClean.raw;
      }
      const capture = extractLegacyPlaintextFromRawStore(raw);
      return capture.detected ? capture : null;
    }
  } catch {
    // Ignore storage read restrictions
  }
  return null;
}

// Capture any unmigrated legacy plaintext store BEFORE Zustand partialize can overwrite it
let pendingLegacyCapture: LegacyPlaintextCapture | null = captureAndSanitizeLegacyStore();

export function getPendingLegacyCapture(): LegacyPlaintextCapture | null {
  return pendingLegacyCapture;
}

export function hasSensitiveLegacyData(capture: LegacyPlaintextCapture | null = pendingLegacyCapture): boolean {
  if (!capture || !capture.detected) return false;
  return Object.keys(capture.sensitiveData).length > 0;
}

export function refreshPendingLegacyCapture(): LegacyPlaintextCapture | null {
  const refreshed = captureAndSanitizeLegacyStore();
  if (refreshed !== null || typeof window !== 'undefined') {
    pendingLegacyCapture = refreshed;
  }
  return pendingLegacyCapture;
}

export function completeLegacyMigrationScrub(): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const ok = scrubAndVerifyStoredWorkspace(window.localStorage, WORKSPACE_STORE_KEY);
      if (!ok) {
        return false;
      }
    }
    pendingLegacyCapture = null;
    return true;
  } catch {
    return false;
  }
}

interface ActionGateResult {
  allowed: boolean;
  reason?: string;
  targetTab?: ActiveTab;
}

interface RejectionCollisionCheck {
  isCollision: boolean;
  pastRecord?: ApplicationRecord;
}

interface WizardState {
  // Navigation & Tabs
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  settingsFocusSection: 'backup' | 'recovery-help' | null;
  setSettingsFocusSection: (section: 'backup' | 'recovery-help' | null) => void;

  // Local Dual-Stage Onboarding & Biometrics
  user: UserWorkspace | null;
  isAuthenticated: boolean;
  isBiometricLocked: boolean;
  setUser: (user: UserWorkspace | null) => void;
  unlockBiometric: () => void;
  lockBiometric: () => void;
  toggleBiometricEnrollment: (enable: boolean, credentialId?: string) => void;
  signOut: () => void;

  // API Config & Key Presence
  geminiApiKey: string;
  setGeminiApiKey: (key: string) => void;
  isLiveApiMode: boolean;
  setIsLiveApiMode: (live: boolean) => void;

  // Master Resume Profile & Half-Built Builder
  masterResume: MasterResume | null;
  savedResumeProfiles: SavedResumeProfile[];
  activeResumeId: string | null;
  selectResumeProfile: (id: string) => void;
  stagedParsedResume: MasterResume | null;
  careerFormDraft: CareerApplicationFormState | null;
  setCareerFormDraft: (draft: CareerApplicationFormState | null) => void;
  setStagedParsedResume: (resume: MasterResume | null) => void;
  confirmStagedResume: () => Promise<boolean>;
  updateMasterResume: (updater: (prev: MasterResume) => MasterResume) => void;
  addExperienceMilestone: (exp: Omit<ExperienceItem, 'id'>) => void;
  removeExperienceMilestone: (id: string) => void;
  clearMasterResume: () => void;

  // Job Sourcing & Selection
  jobs: JobPosting[];
  selectedJobId: string | null;
  tailoringJob: JobPosting | null;
  setTailoringJob: (job: JobPosting | null) => void;
  setJobs: (jobs: JobPosting[]) => void;
  addJob: (job: JobPosting) => void;
  setSelectedJobId: (id: string | null) => void;
  updateJobVetting: (jobId: string, vetting: JobPosting['vetting']) => void;
  updateJobUrl: (jobId: string, url: string, source?: string) => boolean;
  isJobPreviouslyTracked: (company: string, role: string) => boolean;

  // Candidate Preferences & Portal Shortcuts
  candidatePreferences: CandidatePreferences;
  setCandidatePreferences: (prefs: Partial<CandidatePreferences>) => void;
  addPortalShortcut: (shortcut: { name: string; searchUrlTemplate: string; note?: string }) => boolean;
  removePortalShortcut: (id: string) => void;

  // Tailored Artifacts & Sibling Variants
  tailoredArtifacts: Record<string, TailoredArtifact>;
  saveTailoredArtifact: (jobId: string, artifact: TailoredArtifact) => void;
  selectTailoredVariant: (jobId: string, variantId: string) => void;
  recordExportedMaterial: (jobId: string, record: Omit<ExportedMaterialRecord, 'id'>) => void;

  // Tracking Pipeline & Rejection Deduplication
  applications: ApplicationRecord[];
  applyForJob: (jobId: string, notes?: string, overrideRejection?: boolean, portalSource?: string) => ApplicationRecord | null;
  checkRejectionCollision: (company: string, role: string) => RejectionCollisionCheck;
  updateApplicationStatus: (id: string, status: ApplicationStatus, rejectionData?: { reason: string; notes: string }) => void;
  updateApplicationNotes: (id: string, notes: string) => void;
  acknowledgeApplicationCheckIn: (id: string, stage: 7 | 14) => void;
  deleteApplication: (id: string) => void;
  addInterviewStage: (applicationId: string, stageName: string, date: string, notes: string) => void;
  getFollowUpRequiredApplications: () => ApplicationRecord[];
  generateFollowUpEmailContent: (app: ApplicationRecord) => { subject: string; body: string };

  // Unsaved Applications Queue (External Discovery Engine)
  unsavedQueue: UnsavedApplicationCandidate[];
  addUnsavedQueueItem: (candidate: UnsavedApplicationCandidate) => void;
  approveUnsavedApplication: (id: string) => ApplicationRecord | null;
  dismissUnsavedApplication: (id: string) => void;

  // Client-Side Email Polling & Sync Engine (Encrypted Vault Backed)
  emailInteractions: EmailInteraction[];
  setEmailInteractions: (items: EmailInteraction[]) => void;
  isEmailSyncing: boolean;
  lastEmailSyncDate: string | null;
  runEmailSync: () => Promise<void>;

  // UI Toast System
  toasts: AppToast[];
  addToast: (toast: Omit<AppToast, 'id'>) => void;
  removeToast: (id: string) => void;

  // Readiness Selectors & Action Gating
  hasMasterResume: () => boolean;
  hasSelectedJob: () => boolean;
  hasTailoredArtifact: () => boolean;
  getSelectedJob: () => JobPosting | null;
  checkActionGate: (action: 'tailor' | 'apply' | 'vet') => ActionGateResult;
}

export function buildVaultDataFromState(state: WizardState): DecryptedVaultData {
  return {
    geminiApiKey: state.geminiApiKey || '',
    masterResume: state.masterResume || null,
    savedResumeProfiles: state.savedResumeProfiles || [],
    activeResumeId: state.activeResumeId || null,
    careerFormDraft: state.careerFormDraft || null,
    emailInteractions: Array.isArray(state.emailInteractions) ? state.emailInteractions : [],
    jobs: state.jobs || [],
    selectedJobId: state.selectedJobId || null,
    tailoredArtifacts: state.tailoredArtifacts || {},
    applications: state.applications || [],
    unsavedQueue: state.unsavedQueue || [],
    candidatePreferences: state.candidatePreferences || { ...DEFAULT_CANDIDATE_PREFERENCES }
  };
}

export function buildVaultMetaFromUser(user: UserWorkspace): VaultEnvelope['meta'] {
  return {
    id: user.id,
    name: stripDemoWorkspaceName(user.name),
    email: stripDemoWorkspaceEmail(user.email),
    biometricEnabled: Boolean(user.biometricEnabled),
    biometricCredentialId: user.biometricCredentialId,
    updatedAt: new Date().toISOString()
  };
}

export function buildApplicationSnapshotRecord(params: {
  job: JobPosting;
  existingTailored?: TailoredArtifact | null;
  masterResumeSummary?: string;
  notes?: string;
  portalSource?: string;
}): ApplicationRecord {
  const { job, existingTailored, masterResumeSummary = '', notes = '', portalSource } = params;
  const nowIso = new Date().toISOString();

  const frozenSnapshot: TailoredArtifact = existingTailored
    ? JSON.parse(JSON.stringify(existingTailored))
    : {
        id: 'snap-' + Date.now(),
        jobId: job.id,
        jobTitle: job.title,
        company: job.company,
        selectedVariantId: 'master-baseline',
        variants: [],
        tailoredSummary: masterResumeSummary,
        highlightedSkills: job.skillsRequired || [],
        optimizedBullets: [],
        coverLetter: '',
        interviewPrepQuestions: [],
        generationTimestamp: nowIso,
        authenticityGuaranteed: true,
        exportedMaterials: []
      };

  const exportedMaterials: ExportedMaterialRecord[] | undefined =
    frozenSnapshot.exportedMaterials && frozenSnapshot.exportedMaterials.length > 0
      ? JSON.parse(JSON.stringify(frozenSnapshot.exportedMaterials))
      : undefined;

  const validUrl = sanitizeExternalHttpUrl(job.url);

  return {
    id: 'app-' + Date.now(),
    jobId: job.id,
    company: job.company,
    role: job.title,
    location: job.location,
    workplaceType: job.workplaceType,
    salary: job.salary,
    appliedDate: nowIso,
    status: 'Saved',
    jobDescriptionRaw: job.jobDescriptionRaw,
    tailoredResumeSnapshot: frozenSnapshot,
    notes,
    portalSource: portalSource || job.source || 'User Import',
    jobUrl: validUrl || undefined,
    extractionSource: job.extractionSource || 'manual',
    skillsRequired: Array.isArray(job.skillsRequired) && job.skillsRequired.length > 0 ? [...job.skillsRequired] : undefined,
    exportedMaterials,
    lastActivityDate: nowIso,
    interviewStages: [
      {
        id: 'stage-1',
        stageName: 'Kit Snapshot Created',
        date: nowIso,
        notes: existingTailored
          ? 'Tailored resume variant, answers, and materials frozen.'
          : 'Target job description and baseline profile snapshot frozen.',
        completed: true
      }
    ]
  };
}

export const useWizardStore = create<WizardState>()(
  persist(
    (set, get) => ({
      // Navigation
      activeTab: 'intake',
      setActiveTab: (tab) => set({ activeTab: tab }),
      settingsFocusSection: null,
      setSettingsFocusSection: (section) => set({ settingsFocusSection: section }),

      // Local Dual-Stage Onboarding & Biometrics
      user: null,
      isAuthenticated: false,
      isBiometricLocked: false,
      setUser: (user) =>
        set({
          user: sanitizeUserMetadata(user)
        }),
      unlockBiometric: () => {
        if (!hasActiveVaultKey()) {
          return;
        }
        set({ isBiometricLocked: false });
        get().addToast({
          type: 'success',
          title: 'Biometric Access Granted',
          message: 'Hardware credential verified for active session.'
        });
      },
      lockBiometric: () => {
        set({ isBiometricLocked: true });
      },
      toggleBiometricEnrollment: (enable: boolean, credentialId?: string) => {
        const u = get().user;
        if (!u) return;
        if (enable && !credentialId && !u.biometricCredentialId) {
          get().addToast({
            type: 'warning',
            title: 'Enrollment Incomplete',
            message: 'A verified WebAuthn credential ID is required to enable biometric lock.'
          });
          return;
        }
        const updated: UserWorkspace = sanitizeUserMetadata({
          ...u,
          biometricEnabled: enable,
          biometricCredentialId: enable ? (credentialId || u.biometricCredentialId) : undefined,
          lastBiometricAuth: enable ? new Date().toISOString() : u.lastBiometricAuth
        })!;
        set({ user: updated, isBiometricLocked: false });
        get().addToast({
          type: 'info',
          title: enable ? 'Session Biometric Shield Enrolled' : 'Biometric Shield Disabled',
          message: enable
            ? 'In-session hardware screen lock enabled. Cold starts continue to require vault passphrase.'
            : 'Session biometric screen shield disabled.'
        });
      },
      signOut: () => {
        const currentUser = get().user;
        lockVaultSession();
        void clearResumeIntelligenceCache();
        set({
          user: currentUser ? sanitizeUserMetadata({ ...currentUser, lastActive: new Date().toISOString() }) : null,
          isAuthenticated: false,
          isBiometricLocked: false,
          activeTab: 'intake',
          settingsFocusSection: null,
          geminiApiKey: '',
          masterResume: null,
          savedResumeProfiles: [],
          activeResumeId: null,
          stagedParsedResume: null,
          careerFormDraft: null,
          emailInteractions: [],
          jobs: [],
          selectedJobId: null,
          tailoringJob: null,
          tailoredArtifacts: {},
          applications: [],
          unsavedQueue: [],
          candidatePreferences: { ...DEFAULT_CANDIDATE_PREFERENCES }
        });
      },

      // API
      geminiApiKey: '',
      setGeminiApiKey: (key) => set({ geminiApiKey: key }),
      isLiveApiMode: true,
      setIsLiveApiMode: () => set({ isLiveApiMode: true }),

      // Resume profiles are encrypted together in the local vault; masterResume is the selected profile alias.
      masterResume: null,
      savedResumeProfiles: [],
      activeResumeId: null,
      selectResumeProfile: (id) => {
        const state=get();
        const profile=state.savedResumeProfiles.find(item=>item.id===id);
        if(profile&&profile.id!==state.activeResumeId)set({activeResumeId:profile.id,masterResume:profile.resume,tailoringJob:null,jobs:state.jobs.map(job=>({...job,fitScore:null,fitStatusText:'Recalculate for selected resume',matchedKeywords:[],missingKeywords:[],vetting:undefined}))});
      },
      stagedParsedResume: null,
      careerFormDraft: null,
      setCareerFormDraft: (draft) => set({ careerFormDraft: draft }),
      setStagedParsedResume: (resume) => set({ stagedParsedResume: resume }),
      confirmStagedResume: async () => {
        const staged = get().stagedParsedResume;
        if (!staged) return false;
        const state = get();
        const profiles = [...state.savedResumeProfiles];
        if (state.masterResume && !profiles.some(item => item.id === state.activeResumeId)) profiles.push(makeSavedResumeProfile(state.masterResume));
        const candidate = makeSavedResumeProfile(staged);
        const existingIndex = profiles.findIndex(item => item.id === candidate.id);
        if (existingIndex >= 0) profiles[existingIndex] = { ...profiles[existingIndex], resume: staged, savedAt: new Date().toISOString() };
        else profiles.push(candidate);
        const active = existingIndex >= 0 ? profiles[existingIndex] : candidate;
        set({ savedResumeProfiles: profiles, activeResumeId: active.id, masterResume: staged, stagedParsedResume: null });
        const persisted = await syncVaultFromStoreNow();
        if (persisted) {
          get().addToast({
            type: 'success',
            title: 'Resume Profile Saved',
            message: `Saved ${staged.stats.wordCount} words across ${staged.experiences.length} experience milestones to your encrypted vault.`
          });
        } else {
          get().addToast({
            type: 'warning',
            title: 'Resume Updated in Session Only',
            message: 'Unlock your encrypted vault to persist this resume across app restarts.'
          });
        }
        return persisted;
      },
      updateMasterResume: (updater) => {
        const current = get().masterResume;
        if (!current) return;
        const updated = updater(current);
        const state = get();
        let profiles = [...state.savedResumeProfiles];
        let id = state.activeResumeId;
        if (!id || !profiles.some(item => item.id === id)) {
          const created = makeSavedResumeProfile(current);
          id = created.id;
          profiles.push(created);
        }
        profiles = profiles.map(item => item.id === id ? { ...item, resume: updated } : item);
        set({ masterResume: updated, savedResumeProfiles: profiles, activeResumeId: id });
      },
      addExperienceMilestone: (expData) => {
        const current = get().masterResume;
        if (!current) return;
        const newExp: ExperienceItem = {
          ...expData,
          id: 'exp-' + Date.now()
        };
        const addedWords = [
          newExp.role,
          newExp.company,
          ...newExp.bullets
        ]
          .join(' ')
          .split(/\s+/)
          .filter(Boolean).length;

        const updatedResume: MasterResume = {
          ...current,
          experiences: [newExp, ...current.experiences],
          stats: {
            ...current.stats,
            wordCount: current.stats.wordCount + addedWords
          }
        };
        get().updateMasterResume(() => updatedResume);
        get().addToast({
          type: 'success',
          title: 'Milestone Added',
          message: `Saved ${newExp.role} at ${newExp.company} into Master Profile.`
        });
      },
      removeExperienceMilestone: (id) => {
        const current = get().masterResume;
        if (!current) return;
        const updatedResume: MasterResume = {
          ...current,
          experiences: current.experiences.filter((e) => e.id !== id)
        };
        get().updateMasterResume(() => updatedResume);
      },
      clearMasterResume: () => {
        set({
          masterResume: null,
          savedResumeProfiles: [],
          activeResumeId: null,
          stagedParsedResume: null,
          careerFormDraft: null,
          tailoringJob: null,
          tailoredArtifacts: {}
        });
        void syncVaultFromStoreNow();
        void clearResumeIntelligenceCache();
      },

      // Sourcing
      jobs: [],
      selectedJobId: null,
      tailoringJob: null,
      setTailoringJob: (job) => set({ tailoringJob: job }),
      setJobs: (jobs) => set({ jobs }),
      addJob: (job) => {
        const exists = get().jobs.some((j) => j.id === job.id);
        if (!exists) {
          set((state) => ({ jobs: [job, ...state.jobs], selectedJobId: job.id }));
        } else {
          set({ selectedJobId: job.id });
        }
      },
      setSelectedJobId: (id) => set({ selectedJobId: id }),
      updateJobVetting: (jobId, vetting) => {
        set((state) => ({
          jobs: state.jobs.map((j) => (j.id === jobId ? { ...j, vetting } : j))
        }));
      },
      updateJobUrl: (jobId, url, source) => {
        const cleanUrl = sanitizeExternalHttpUrl(url);
        if (!cleanUrl) {
          get().addToast({
            type: 'warning',
            title: 'Invalid Listing Link',
            message: 'Enter a valid http:// or https:// job posting URL.'
          });
          return false;
        }
        set((state) => ({
          jobs: state.jobs.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  url: cleanUrl,
                  source: source && source.trim() ? source.trim() : j.source
                }
              : j
          )
        }));
        get().addToast({
          type: 'success',
          title: 'Listing Link Saved',
          message: 'Saved posting URL to your encrypted job record.'
        });
        return true;
      },
      isJobPreviouslyTracked: (company: string, role: string) =>
        get().applications.some((app) => matchesApplicationIdentity(app, company, role)),

      // Candidate Preferences & Portal Shortcuts (Neutral selectable preferences without invented facts)
      candidatePreferences: { ...DEFAULT_CANDIDATE_PREFERENCES },
      setCandidatePreferences: (prefs) =>
        set((state) => ({
          candidatePreferences: { ...state.candidatePreferences, ...prefs }
        })),
      addPortalShortcut: ({ name, searchUrlTemplate, note }) => {
        const cleanName = name.trim();
        const testTemplate = searchUrlTemplate.trim().replace(/\{query\}/gi, 'engineer');
        const valid = sanitizeExternalHttpUrl(testTemplate);
        if (!cleanName || !valid) {
          get().addToast({
            type: 'warning',
            title: 'Invalid Portal Shortcut',
            message: 'Enter a portal name and a valid https:// or http:// URL.'
          });
          return false;
        }
        const newShortcut: PortalShortcut = {
          id: 'portal-custom-' + Date.now(),
          name: cleanName,
          searchUrlTemplate: searchUrlTemplate.trim(),
          note: note?.trim() || 'User-added portal shortcut — browse externally and paste listing back into BYOC.',
          isBuiltIn: false
        };
        set((state) => ({
          candidatePreferences: {
            ...state.candidatePreferences,
            portalShortcuts: [...mergePortalShortcuts(state.candidatePreferences.portalShortcuts), newShortcut]
          }
        }));
        get().addToast({
          type: 'success',
          title: 'Portal Shortcut Saved',
          message: `Added ${cleanName} to your encrypted portal shortcuts.`
        });
        return true;
      },
      removePortalShortcut: (id) => {
        set((state) => ({
          candidatePreferences: {
            ...state.candidatePreferences,
            portalShortcuts: mergePortalShortcuts(state.candidatePreferences.portalShortcuts).filter(
              (p) => p.isBuiltIn || p.id !== id
            )
          }
        }));
      },

      // Tailored Artifacts & Sibling Variants
      tailoredArtifacts: {},
      saveTailoredArtifact: (jobId, artifact) => {
        set((state) => ({
          tailoredArtifacts: {
            ...state.tailoredArtifacts,
            [jobId]: artifact
          }
        }));
        get().addToast({
          type: 'success',
          title: 'Application Kit Saved',
          message: `Ready for ${artifact.jobTitle} at ${artifact.company} in Customization.`
        });
      },
      selectTailoredVariant: (jobId, variantId) => {
        const current = get().tailoredArtifacts[jobId];
        if (!current) return;
        const chosen = current.variants.find((v) => v.id === variantId);
        if (!chosen) return;

        const updated: TailoredArtifact = {
          ...current,
          selectedVariantId: variantId,
          tailoredSummary: chosen.tailoredSummary,
          highlightedSkills: chosen.highlightedSkills,
          optimizedBullets: chosen.optimizedBullets,
          coverLetter: chosen.coverLetter,
          interviewPrepQuestions: chosen.interviewPrepQuestions
        };

        set((state) => ({
          tailoredArtifacts: {
            ...state.tailoredArtifacts,
            [jobId]: updated
          }
        }));

        get().addToast({
          type: 'info',
          title: 'Variation Activated',
          message: `Switched to ${chosen.name}.`
        });
      },
      recordExportedMaterial: (jobId, record) => {
        const current = get().tailoredArtifacts[jobId];
        if (!current) return;
        const nextEntry: ExportedMaterialRecord = {
          ...record,
          id: 'exp-' + Date.now()
        };
        const prevList = Array.isArray(current.exportedMaterials) ? current.exportedMaterials : [];
        const updated: TailoredArtifact = {
          ...current,
          exportedMaterials: [nextEntry, ...prevList].slice(0, 12)
        };
        set((state) => ({
          tailoredArtifacts: {
            ...state.tailoredArtifacts,
            [jobId]: updated
          }
        }));
      },

      // Tracking Pipeline & Rejection Deduplication
      applications: [],
      checkRejectionCollision: (company: string, role: string) => {
        const match=get().applications.find(app=>matchesRejectedApplication(app,company,role));
        return {isCollision:Boolean(match),pastRecord:match};
      },

      applyForJob: (jobId, notes = '', overrideRejection = false, portalSource) => {
        const job = get().jobs.find((j) => j.id === jobId);
        if (!job) {
          get().addToast({
            type: 'error',
            title: 'Application Error',
            message: 'Target job was not found in active listings.'
          });
          return null;
        }

        if (!overrideRejection) {
          const collision = get().checkRejectionCollision(job.company, job.title);
          if (collision.isCollision && collision.pastRecord) {
            get().addToast({
              type: 'warning',
              title: 'Previous Rejection History Located for this Role',
              message: `You previously recorded a rejection for ${job.title} at ${job.company} on ${new Date(
                collision.pastRecord.appliedDate
              ).toLocaleDateString()}. Check timeline logs to avoid wasteful repeated submissions.`
            });
            return null;
          }
        }

        const existingApplication = get().applications.find((app) =>
          app.jobId === jobId || matchesApplicationIdentity(app, job.company, job.title)
        );
        if (existingApplication && existingApplication.status !== 'Rejected') {
          get().addToast({
            type: 'info',
            title: 'Already in Tracker',
            message: `${job.title} at ${job.company} is already saved in your tracker.`
          });
          return existingApplication;
        }

        const existingTailored = get().tailoredArtifacts[jobId];
        const newApp = buildApplicationSnapshotRecord({
          job,
          existingTailored,
          masterResumeSummary: get().masterResume?.summary || '',
          notes,
          portalSource
        });

        set((state) => ({
          applications: [newApp, ...state.applications]
        }));

        get().addToast({
          type: 'success',
          title: 'Snapshot Saved in Pipeline',
          message: `Saved snapshot for ${job.title} at ${job.company} (Status: Saved).`
        });

        return newApp;
      },

      updateApplicationStatus: (id, status, rejectionData) => {
        const now=new Date().toISOString();
        set(state=>({applications:state.applications.map(app=>{
          if(app.id!==id)return app;
          const next={...app,status,lastActivityDate:now,rejectionDate:status==='Rejected'?now:app.rejectionDate,rejectionReason:rejectionData?.reason||app.rejectionReason,rejectionNotes:rejectionData?.notes||app.rejectionNotes};
          return status==='Rejected'?compactRejectedApplication(next,rejectionData?.reason||'Did not progress',now):next;
        })}));
        get().addToast({type:'info',title:'Status Updated',message:'Application moved to '+status+'.'});
      },

      acknowledgeApplicationCheckIn: (id,stage) => {
        const now=new Date().toISOString();
        set(state=>({applications:state.applications.map(app=>app.id===id?{...app,...(stage===7?{checkIn7AcknowledgedAt:now}:{checkIn14AcknowledgedAt:now})}:app)}));
      },

      updateApplicationNotes: (id, notes) => {
        set((state) => ({
          applications: state.applications.map((app) =>
            app.id === id ? { ...app, notes } : app
          )
        }));
      },

      deleteApplication: (id) => {
        set((state) => ({
          applications: state.applications.filter((app) => app.id !== id)
        }));
        get().addToast({
          type: 'info',
          message: 'Application permanently deleted.'
        });
      },

      addInterviewStage: (applicationId, stageName, date, notes) => {
        set((state) => ({
          applications: state.applications.map((app) => {
            if (app.id !== applicationId) return app;
            const newStage = {
              id: 'stage-' + Date.now(),
              stageName,
              date,
              notes,
              completed: false
            };
            return {
              ...app,
              interviewStages: [...app.interviewStages, newStage]
            };
          })
        }));
      },

      getFollowUpRequiredApplications: () => get().applications.filter(app=>getApplicationCheckInStage(app)!==null),
      generateFollowUpEmailContent: (app: ApplicationRecord) => {
        const candidateName = get().masterResume?.contactInfo.name || get().user?.name || '';
        const candidateEmail = get().masterResume?.contactInfo.email || get().user?.email || '';
        const prefs = get().candidatePreferences;
        const skills = get().masterResume?.skills;
        const verifiedSkills = [...(skills?.technical || []), ...(skills?.domains || []), ...(skills?.tools || []), ...(skills?.soft || [])];
        const topSkillsLine =
          verifiedSkills.length > 0
            ? `\n\nWith direct experience working with ${verifiedSkills.slice(0, 3).join(', ')}, I remain very interested in contributing to ${app.company}.`
            : `\n\nI remain very interested in the opportunity to contribute to ${app.company}.`;

        const appliedFormatted = new Date(app.appliedDate).toLocaleDateString(undefined, {
          day: 'numeric',
          month: 'short',
          year: 'numeric'
        });

        const overviewLines: string[] = [];
        if (prefs.noticePeriod) overviewLines.push(`• Notice Period: ${prefs.noticePeriod}`);
        if (app.location && app.location !== 'Location Unspecified' && app.location !== 'Unspecified') {
          overviewLines.push(`• Location: ${app.location}`);
        } else if (prefs.preferredLocations.length > 0) {
          overviewLines.push(`• Preferred Location: ${prefs.preferredLocations.join(', ')}`);
        }
        if (prefs.expectedCtc) overviewLines.push(`• Expected Compensation: ${prefs.expectedCtc}`);

        const overviewBlock =
          overviewLines.length > 0 ? `\n\nCandidate Details:\n${overviewLines.join('\n')}` : '';

        return {
          subject: `Following up on Application — ${app.role}${candidateName ? ` (${candidateName})` : ''}`,
          body: `Dear ${app.company} Recruiting Team,\n\nI am writing to follow up on my application for the ${app.role} position, submitted on ${appliedFormatted}${app.portalSource ? ` via ${app.portalSource}` : ''}.${topSkillsLine}${overviewBlock}\n\nPlease let me know if there are any additional work samples or details I can provide to assist your review.\n\nRegards,\n${candidateName || 'Candidate'}${candidateEmail ? `\n${candidateEmail}` : ''}`
        };
      },

      // Unsaved Applications Queue (External Discovery Engine)
      unsavedQueue: [],
      addUnsavedQueueItem: (candidate) => {
        set((state) => ({
          unsavedQueue: [candidate, ...state.unsavedQueue.filter((q) => q.id !== candidate.id)]
        }));
      },

      approveUnsavedApplication: (id) => {
        const item = get().unsavedQueue.find((q) => q.id === id);
        if (!item) return null;

        const workplace =
          item.workplaceType === 'Remote' || item.workplaceType === 'Hybrid' || item.workplaceType === 'On-site'
            ? item.workplaceType
            : 'Unspecified';

        const newJob: JobPosting = {
          id: 'ext-' + Date.now(),
          title: item.role,
          company: item.company,
          location: 'Location Unspecified',
          workplaceType: workplace,
          salary: item.salary || 'Undisclosed',
          postedDate: new Date(item.dateReceived).toLocaleDateString(),
          jobDescriptionRaw: item.rawEmailBody,
          url: '#',
          source: item.infrastructure,
          skillsRequired: [
            ...(get().masterResume?.skills.technical || []),
            ...(get().masterResume?.skills.domains || []),
            ...(get().masterResume?.skills.tools || []),
            ...(get().masterResume?.skills.soft || [])
          ],
          fitScore: null,
          matchedKeywords: [],
          missingKeywords: [],
          experienceLevel: 'Unspecified'
        };

        get().addJob(newJob);

        const newApp: ApplicationRecord = {
          id: 'app-ext-' + Date.now(),
          jobId: newJob.id,
          company: newJob.company,
          role: newJob.title,
          location: newJob.location,
          workplaceType: newJob.workplaceType,
          salary: newJob.salary,
          appliedDate: item.dateReceived,
          status: 'Applied',
          detectedStatusTransition: item.detectedStatusTransition,
          jobDescriptionRaw: newJob.jobDescriptionRaw,
          tailoredResumeSnapshot: {
            id: 'snap-ext-' + Date.now(),
            jobId: newJob.id,
            jobTitle: newJob.title,
            company: newJob.company,
            selectedVariantId: 'external-import',
            variants: [],
            tailoredSummary: get().masterResume?.summary || '',
            highlightedSkills: [],
            optimizedBullets: [],
            coverLetter: '',
            interviewPrepQuestions: [],
            generationTimestamp: item.dateReceived,
            authenticityGuaranteed: true
          },
          notes: `Discovered from external recruiting system: ${item.infrastructure}. Reference ID: ${item.detectedReferenceNumber || 'N/A'}.`,
          interviewStages: [
            {
              id: 'stg-ext',
              stageName: 'External Portal Registration',
              date: item.dateReceived,
              notes: `Registered via ${item.infrastructure}`,
              completed: true
            }
          ]
        };

        set((state) => ({
          applications: [newApp, ...state.applications],
          unsavedQueue: state.unsavedQueue.filter((q) => q.id !== id)
        }));

        get().addToast({
          type: 'success',
          title: 'External Role Ingested',
          message: `Added ${item.role} at ${item.company} into Tracking Pipeline.`
        });

        return newApp;
      },

      dismissUnsavedApplication: (id) => {
        set((state) => ({
          unsavedQueue: state.unsavedQueue.filter((q) => q.id !== id)
        }));
        get().addToast({
          type: 'info',
          message: 'Dismissed candidate from queue.'
        });
      },

      // Client-Side Email Polling & Sync Engine (Encrypted Vault Backed)
      emailInteractions: [],
      setEmailInteractions: (items) => set({ emailInteractions: items }),
      isEmailSyncing: false,
      lastEmailSyncDate: null,
      runEmailSync: async () => {
        set({ isEmailSyncing: true });
        try {
          const result = await syncAndProcessIncomingEmails(
            get().applications,
            (title, body) => {
              get().addToast({ type: 'info', title, message: body });
            },
            []
          );

          if (result.matchedTransitions.length > 0) {
            for (const t of result.matchedTransitions) {
              get().updateApplicationStatus(t.applicationId, t.newStatus);
            }
          }

          if (result.unsavedQueueItems.length > 0) {
            for (const item of result.unsavedQueueItems) {
              get().addUnsavedQueueItem(item);
            }
          }

          get().addToast({
            type: 'info',
            title: 'Recruiter Email Status: Offline',
            message: 'No external email account is authorized via OAuth. Local mail interaction vault is idle.'
          });

          set({ lastEmailSyncDate: new Date().toISOString() });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Sync check failed';
          get().addToast({ type: 'error', message: msg });
        } finally {
          set({ isEmailSyncing: false });
        }
      },

      // Toasts
      toasts: [],
      addToast: (toast) => {
        const id = 'toast-' + Math.random().toString(36).substring(2, 9);
        const newToast: AppToast = { ...toast, id };
        set((state) => ({ toasts: [...state.toasts, newToast] }));
        setTimeout(() => {
          get().removeToast(id);
        }, toast.duration || 4500);
      },
      removeToast: (id) => {
        set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
      },

      // Readiness Selectors
      hasMasterResume: () => {
        const mr = get().masterResume;
        return Boolean(mr && (mr.rawText?.length > 20 || mr.experiences?.length > 0));
      },
      hasSelectedJob: () => {
        const selectedId = get().selectedJobId;
        return Boolean(selectedId && get().jobs.some((j) => j.id === selectedId));
      },
      hasTailoredArtifact: () => {
        const selectedId = get().selectedJobId;
        if (!selectedId) return false;
        return Boolean(get().tailoredArtifacts[selectedId]);
      },
      getSelectedJob: () => {
        const selectedId = get().selectedJobId;
        if (!selectedId) return null;
        return get().jobs.find((j) => j.id === selectedId) || null;
      },

      // Action-Level Gating Check
      checkActionGate: (action: 'tailor' | 'apply' | 'vet'): ActionGateResult => {
        const hasResume = get().hasMasterResume();
        const hasJob = get().hasSelectedJob();

        if (action === 'vet') {
          if (!hasJob) {
            return {
              allowed: false,
              reason: 'Select or paste a target Job Description in Sourcing first.',
              targetTab: 'sourcing'
            };
          }
          return { allowed: true };
        }

        if (action === 'tailor') {
          if (!hasResume) {
            return {
              allowed: false,
              reason: 'Add your master resume in the Intake tab to unlock AI tailoring.',
              targetTab: 'intake'
            };
          }
          if (!hasJob) {
            return {
              allowed: false,
              reason: 'Pick a target position in Sourcing to tailor your kit against.',
              targetTab: 'sourcing'
            };
          }
          return { allowed: true };
        }

        if (action === 'apply') {
          if (!hasJob) {
            return {
              allowed: false,
              reason: 'Choose a target job opening from Sourcing first.',
              targetTab: 'sourcing'
            };
          }
          return { allowed: true };
        }

        return { allowed: true };
      }
    }),
    {
      name: WORKSPACE_STORE_KEY,
      storage: createJSONStorage(() => ({
        getItem: (name: string) => {
          try {
            return typeof window !== 'undefined' && window.localStorage ? window.localStorage.getItem(name) : null;
          } catch {
            return null;
          }
        },
        setItem: (name: string, value: string) => {
          try {
            // Preserve unmigrated legacy plaintext store intact until encrypted vault migration verifies!
            if (name === WORKSPACE_STORE_KEY && pendingLegacyCapture?.detected && !hasActiveVaultKey()) {
              return;
            }
            if (typeof window !== 'undefined' && window.localStorage) {
              window.localStorage.setItem(name, value);
            }
          } catch {
            // Safe fallback on quota/storage restrictions
          }
        },
        removeItem: (name: string) => {
          try {
            if (typeof window !== 'undefined' && window.localStorage) {
              window.localStorage.removeItem(name);
            }
          } catch {
            // Safe fallback
          }
        }
      })),
      version: 4,
      migrate: (persistedState: any, version: number) => migrateWorkspaceStoreState(persistedState, version),
      merge: (persistedState: any, currentState: WizardState) => mergeWorkspaceStoreState(persistedState, currentState),
      // Strict non-sensitive metadata persistence only; career data & API keys live exclusively in AES-256-GCM vault
      partialize: (state) => ({
        activeTab: state.activeTab,
        user: sanitizeUserMetadata(state.user),
        isLiveApiMode: state.isLiveApiMode
      })
    }
  )
);

// Serialized vault sync queue prevents concurrent writes from clobbering latest store state
let vaultSyncChain: Promise<boolean> = Promise.resolve(true);

export function syncVaultFromStoreNow(): Promise<boolean> {
  vaultSyncChain = vaultSyncChain
    .catch(() => false)
    .then(async () => {
      const state = useWizardStore.getState();
      if (!state.isAuthenticated || !state.user || !hasActiveVaultKey()) {
        return false;
      }
      const envelope = await syncUnlockedVault(
        buildVaultDataFromState(state),
        buildVaultMetaFromUser(state.user)
      );
      return writeStoredVaultEnvelope(envelope);
    })
    .catch((err) => {
      console.warn('Encrypted vault sync skipped:', err);
      return false;
    });
  return vaultSyncChain;
}

export function restoreVaultDataToStore(
  data: DecryptedVaultData,
  userOverride?: UserWorkspace | null
): void {
  const currentUser = userOverride ?? useWizardStore.getState().user;
  const savedResumeProfiles=Array.isArray(data.savedResumeProfiles)?data.savedResumeProfiles:data.masterResume?[makeSavedResumeProfile(data.masterResume)]:[];
  const requestedResumeId=data.activeResumeId;
  const activeResumeId=requestedResumeId&&savedResumeProfiles.some(profile=>profile.id===requestedResumeId)?requestedResumeId:savedResumeProfiles.length===1?savedResumeProfiles[0].id:null;
  const activeResume=savedResumeProfiles.find(profile=>profile.id===activeResumeId)?.resume||(savedResumeProfiles.length===0?data.masterResume||null:null);
  const restoredArtifacts={...(data.tailoredArtifacts||{})};
  for(const [legacyJobId,artifact] of Object.entries(restoredArtifacts)){if(!legacyJobId.includes('::')&&activeResumeId){restoredArtifacts[activeResumeId+'::'+legacyJobId]=artifact;delete restoredArtifacts[legacyJobId];}}
  useWizardStore.setState({
    user: sanitizeUserMetadata(currentUser),
    geminiApiKey: data.geminiApiKey || '',
    savedResumeProfiles,
    activeResumeId,
    masterResume: activeResume,
    careerFormDraft: data.careerFormDraft || null,
    emailInteractions: Array.isArray(data.emailInteractions) ? data.emailInteractions : [],
    jobs: Array.isArray(data.jobs) ? data.jobs : [],
    selectedJobId: data.selectedJobId || null,
    tailoringJob: null,
    tailoredArtifacts: restoredArtifacts,
    applications: Array.isArray(data.applications) ? data.applications : [],
    unsavedQueue: Array.isArray(data.unsavedQueue) ? data.unsavedQueue : [],
    candidatePreferences: data.candidatePreferences
      ? {
          ...DEFAULT_CANDIDATE_PREFERENCES,
          ...data.candidatePreferences,
          portalShortcuts: mergePortalShortcuts(data.candidatePreferences.portalShortcuts)
        }
      : { ...DEFAULT_CANDIDATE_PREFERENCES },
    isLiveApiMode: true
  });
}

// Route live email interaction vault operations strictly through AES-256-GCM vault session
configureEncryptedEmailVault({
  isUnlocked: () => {
    const state = useWizardStore.getState();
    return Boolean(state.isAuthenticated && state.user && hasActiveVaultKey());
  },
  getAll: () => useWizardStore.getState().emailInteractions || [],
  replaceAll: async (items) => {
    useWizardStore.setState({ emailInteractions: items });
    return syncVaultFromStoreNow();
  }
});

// Subscribe to store mutations while unlocked and auto-persist into AES-256-GCM encrypted vault
useWizardStore.subscribe((state, prevState) => {
  if (!state.isAuthenticated || !state.user || !hasActiveVaultKey()) {
    return;
  }
  const changed =
    state.geminiApiKey !== prevState.geminiApiKey ||
    state.masterResume !== prevState.masterResume ||
    state.savedResumeProfiles !== prevState.savedResumeProfiles ||
    state.activeResumeId !== prevState.activeResumeId ||
    state.careerFormDraft !== prevState.careerFormDraft ||
    state.emailInteractions !== prevState.emailInteractions ||
    state.jobs !== prevState.jobs ||
    state.selectedJobId !== prevState.selectedJobId ||
    state.tailoredArtifacts !== prevState.tailoredArtifacts ||
    state.applications !== prevState.applications ||
    state.unsavedQueue !== prevState.unsavedQueue ||
    state.candidatePreferences !== prevState.candidatePreferences ||
    state.user !== prevState.user;

  if (changed) {
    void syncVaultFromStoreNow();
  }
});
