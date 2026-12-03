import React, { useState, useRef, useEffect } from 'react';
import {
  useWizardStore,
  DEFAULT_CANDIDATE_PREFERENCES,
  getPendingLegacyCapture,
  hasSensitiveLegacyData,
  completeLegacyMigrationScrub,
  restoreVaultDataToStore,
  syncVaultFromStoreNow,
  buildVaultDataFromState,
  buildVaultMetaFromUser,
  sanitizeUserMetadata
} from '../store/useWizardStore';
import { SudarshanaLogo } from './common/SudarshanaLogo';
import { LanguageSwitcher } from './common/LanguageSwitcher';
import { useIndianLanguage } from '../i18n/indianLanguages';
import { getAvailableGeminiModels, formatGeminiError } from '../services/geminiService';
import {
  KeyRound,
  ShieldCheck,
  Eye,
  EyeOff,
  ArrowRight,
  Fingerprint,
  AlertCircle,
  RefreshCw,
  Copy,
  Check,
  Shield,
  Upload,
  AlertTriangle
} from 'lucide-react';
import {
  encryptVault,
  decryptVault,
  recoverVaultWithSecret,
  readStoredVaultEnvelope,
  writeStoredVaultEnvelope,
  verifyActiveSessionEnvelopeRestorable,
  restorePersistedMvkSession,
  decryptActiveSessionEnvelope,
  lockVaultSession,
  isValidVaultEnvelope,
  hasDemoWorkspaceIdentity,
  sanitizeStoredVaultEnvelopeMetadata,
  sanitizeVaultMeta,
  stripDemoWorkspaceEmail,
  stripDemoWorkspaceName,
  type DecryptedVaultData,
  type VaultEnvelope
} from '../utils/cryptoVault';
import {
  CAREER_FORM_DRAFT_KEY,
  EMAIL_FALLBACK_KEY,
  hasMeaningfulCareerFormDraft,
  mergeLegacyIntoDecryptedVault,
  migrateLegacyCareerFormDraft,
  migrateLegacyEmailRecordsToVault,
  parseLegacyEmailFallback,
  readLegacyCareerFormDraftFromStorage
} from '../utils/vaultMigration';
import {
  clearLegacyEmailStores,
  dedupeEmailInteractions,
  readLegacyEmailRecords
} from '../services/emailSyncService';


const LOGIN_LOCK_STORAGE_KEY = 'byoc_login_attempt_lock';
const MAX_LOGIN_FAILURES = 3;
const LOGIN_LOCK_DURATION_MS = 60_000;
type LoginLockState = { failures: number; lockUntil: number };
function readLoginLockState(): LoginLockState {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(LOGIN_LOCK_STORAGE_KEY) : null;
    const parsed = raw ? JSON.parse(raw) as Partial<LoginLockState> : {};
    return { failures: Math.max(0, Number(parsed.failures) || 0), lockUntil: Math.max(0, Number(parsed.lockUntil) || 0) };
  } catch { return { failures: 0, lockUntil: 0 }; }
}
function writeLoginLockState(state: LoginLockState): void {
  try { if (typeof window !== 'undefined') window.localStorage.setItem(LOGIN_LOCK_STORAGE_KEY, JSON.stringify(state)); } catch { /* best-effort local safeguard */ }
}

export const LocalAuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useIndianLanguage();
  const {
    user,
    isAuthenticated,
    setUser,
    setIsLiveApiMode,
    addToast
  } = useWizardStore();

  const storedEnvelope = readStoredVaultEnvelope();
  const legacyCapture = getPendingLegacyCapture();
  const legacyDraftCapture = readLegacyCareerFormDraftFromStorage();
  const legacyEmailFallbackCapture = (() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return parseLegacyEmailFallback(window.localStorage.getItem(EMAIL_FALLBACK_KEY));
      }
    } catch {
      // Ignore storage restriction
    }
    return { status: 'none' } as const;
  })();
  const hasLegacyDraft = legacyDraftCapture.status === 'valid';
  const [hasAsyncLegacyEmails, setHasAsyncLegacyEmails] = useState(
    legacyEmailFallbackCapture.status === 'valid'
  );
  const hasLegacyEmails = legacyEmailFallbackCapture.status === 'valid' || hasAsyncLegacyEmails;
  const hasLegacySensitive = hasSensitiveLegacyData(legacyCapture) || hasLegacyDraft || hasLegacyEmails;
  const needsLegacyEncryptionMigration = !storedEnvelope && hasLegacySensitive;
  const hasExistingBYOC = Boolean(storedEnvelope || user || hasLegacySensitive);

  const [step, setStep] = useState<'details' | 'unlock' | 'migrate'>(
    needsLegacyEncryptionMigration
      ? 'migrate'
      : hasExistingBYOC
      ? 'unlock'
      : 'details'
  );

  // Registration & Migration form states (never prefill demo identity; preserve blank for existing workspace)
  const [name, setName] = useState(() => {
    if (!needsLegacyEncryptionMigration) return '';
    if (legacyCapture?.user) return stripDemoWorkspaceName(legacyCapture.user.name);
    if (user) return stripDemoWorkspaceName(user.name);
    if (legacyDraftCapture.status === 'valid') {
      return stripDemoWorkspaceName(legacyDraftCapture.draft.personalDetails.fullName);
    }
    return '';
  });
  const [email, setEmail] = useState(() => {
    if (!needsLegacyEncryptionMigration) return '';
    if (legacyCapture?.user) return stripDemoWorkspaceEmail(legacyCapture.user.email);
    if (user) return stripDemoWorkspaceEmail(user.email);
    if (legacyDraftCapture.status === 'valid') {
      return stripDemoWorkspaceEmail(legacyDraftCapture.draft.personalDetails.email);
    }
    return '';
  });
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState(
    needsLegacyEncryptionMigration ? (legacyCapture?.sensitiveData.geminiApiKey || '') : ''
  );
  const [showApiKey, setShowApiKey] = useState(false);
  const [isTestingApiKey, setIsTestingApiKey] = useState(false);
  const [apiKeyTestResult, setApiKeyTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [error, setError] = useState(
    legacyDraftCapture.status === 'error'
      ? legacyDraftCapture.error
      : legacyEmailFallbackCapture.status === 'error'
      ? legacyEmailFallbackCapture.error
      : ''
  );

  // Processing & inline confirmation states
  const [isProcessing, setIsProcessing] = useState(false);
  const [showNewBYOCConfirm, setShowNewBYOCConfirm] = useState(false);
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState('');
  const [newPassphraseInput, setNewPassphraseInput] = useState('');
  const [showNewPassphrase, setShowNewPassphrase] = useState(false);

  // Newly generated recovery phrase display (post-signup / post-migration)
  const [createdRecoveryPhrase, setCreatedRecoveryPhrase] = useState<string | null>(null);
  const [hasCopiedRecovery, setHasCopiedRecovery] = useState(false);
  const [envelopeVersion, setEnvelopeVersion] = useState(0);
  const [loginLock, setLoginLock] = useState<LoginLockState>(readLoginLockState);
  const [clockNow, setClockNow] = useState(Date.now());
  const [isOnline, setIsOnline] = useState(() => typeof navigator === 'undefined' ? true : navigator.onLine);
  const loginLocked = loginLock.lockUntil > clockNow;
  const lockSecondsRemaining = Math.max(0, Math.ceil((loginLock.lockUntil - clockNow) / 1000));
  useEffect(() => { const timer = window.setInterval(() => setClockNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    const updateOnlineStatus = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);
    updateOnlineStatus();
    return () => {
      window.removeEventListener('online', updateOnlineStatus);
      window.removeEventListener('offline', updateOnlineStatus);
    };
  }, []);
  useEffect(() => { if (loginLock.lockUntil && loginLock.lockUntil <= clockNow) { const cleared = { failures: 0, lockUntil: 0 }; writeLoginLockState(cleared); setLoginLock(cleared); } }, [loginLock.lockUntil, clockNow]);

  useEffect(() => {
    if (!isAuthenticated && readStoredVaultEnvelope()) setStep('unlock');
  }, [isAuthenticated, envelopeVersion]);

  const backupImportRef = useRef<HTMLInputElement>(null);
  const autoRestoreAttempted = useRef(false);

  useEffect(() => {
    if (isAuthenticated || autoRestoreAttempted.current) return;
    autoRestoreAttempted.current = true;
    const envelope = readStoredVaultEnvelope();
    if (!envelope) {
      lockVaultSession();
      return;
    }

    let cancelled = false;
    setIsProcessing(true);
    void (async () => {
      const restored = await restorePersistedMvkSession();
      if (!restored) return;
      const decrypted = await decryptActiveSessionEnvelope(envelope);
      if (cancelled) return;

      const meta = sanitizeVaultMeta(envelope.meta);
      const currentUser = useWizardStore.getState().user;
      const restoredUser = sanitizeUserMetadata({
        id: currentUser?.id || meta.id,
        name: stripDemoWorkspaceName(currentUser?.name) || meta.name,
        email: stripDemoWorkspaceEmail(currentUser?.email) || meta.email,
        isEmailVerified: Boolean(currentUser?.isEmailVerified),
        biometricEnabled: Boolean(currentUser?.biometricEnabled ?? meta.biometricEnabled),
        biometricCredentialId: currentUser?.biometricCredentialId ?? meta.biometricCredentialId,
        lastBiometricAuth: currentUser?.lastBiometricAuth,
        hasEncryptedVault: true,
        createdAt: currentUser?.createdAt || meta.updatedAt,
        lastActive: new Date().toISOString()
      })!;

      restoreVaultDataToStore(decrypted, restoredUser);
      useWizardStore.setState({ isAuthenticated: true, isBiometricLocked: false });
      if (hasDemoWorkspaceIdentity(envelope.meta)) sanitizeStoredVaultEnvelopeMetadata();
    })().catch(() => {
      lockVaultSession();
      setStep('unlock');
    }).finally(() => {
      setIsProcessing(false);
    });

    return () => { cancelled = true; };
  }, [isAuthenticated]);


  useEffect(() => {
    if (isAuthenticated) return;
    let cancelled = false;
    sanitizeStoredVaultEnvelopeMetadata();
    if (user && hasDemoWorkspaceIdentity(user)) {
      setUser(sanitizeUserMetadata(user));
    }
    void readLegacyEmailRecords().then((res) => {
      if (cancelled) return;
      if (res.status === 'valid') {
        setHasAsyncLegacyEmails(true);
        if (!readStoredVaultEnvelope()) {
          setStep((prev) => (prev === 'details' ? 'migrate' : prev));
        }
      } else if (res.status === 'error') {
        setError((prev) => prev || res.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, user, setUser]);

  if (isAuthenticated && user) {
    return <>{children}</>;
  }

  const activeEnvelope = readStoredVaultEnvelope();
  const displayProfileName =
    stripDemoWorkspaceName(user?.name) ||
    stripDemoWorkspaceName(activeEnvelope?.meta?.name) ||
    stripDemoWorkspaceName(legacyCapture?.user?.name) ||
    'BYOC user';
  const displayProfileEmail =
    stripDemoWorkspaceEmail(user?.email) ||
    stripDemoWorkspaceEmail(activeEnvelope?.meta?.email) ||
    stripDemoWorkspaceEmail(legacyCapture?.user?.email) ||
    '';

  const emptyVaultPayload = (geminiKey: string = ''): DecryptedVaultData => ({
    geminiApiKey: geminiKey,
    masterResume: null,
    emailInteractions: [],
    jobs: [],
    selectedJobId: null,
    tailoredArtifacts: {},
    applications: [],
    unsavedQueue: [],
    candidatePreferences: { ...DEFAULT_CANDIDATE_PREFERENCES }
  });

  const handleTestApiKey = async () => {
    const key = apiKeyInput.trim();
    if (!key) { setApiKeyTestResult({ success: false, message: 'Enter your Gemini API key first.' }); return; }
    setIsTestingApiKey(true);
    setApiKeyTestResult(null);
    try {
      await getAvailableGeminiModels(key);
      setApiKeyTestResult({ success: true, message: t('Connection verified — Gemini is ready') });
    } catch (testError) {
      setApiKeyTestResult({ success: false, message: formatGeminiError(testError, 'Could not connect to Gemini. Check your API key and try again.') });
    } finally { setIsTestingApiKey(false); }
  };

  /**
   * Initialize New Encrypted Vault OR Encrypt & Migrate Legacy Plaintext BYOC
   */
  const handleInitializeOrMigrateVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanName = stripDemoWorkspaceName(name).trim();
    const cleanEmail = stripDemoWorkspaceEmail(email).trim();

    if (step === 'details') {
      if (!cleanName) {
        setError('Please provide your full name.');
        return;
      }
      if (!cleanEmail || !cleanEmail.includes('@')) {
        setError('Please provide a valid contact email.');
        return;
      }
    } else if (cleanEmail && !cleanEmail.includes('@')) {
      setError('Please provide a valid contact email or leave it blank.');
      return;
    }

    if (passphrase.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setIsProcessing(true);

    try {
      const workspaceId =
        step === 'migrate'
          ? (legacyCapture?.user?.id || user?.id || 'ws-' + Math.random().toString(36).substring(2, 9))
          : 'ws-' + Math.random().toString(36).substring(2, 9);

      const biometricEnabled = false;
      const biometricCredentialId: string | undefined = undefined;

      const meta: VaultEnvelope['meta'] = {
        id: workspaceId,
        name: cleanName,
        email: cleanEmail,
        biometricEnabled,
        biometricCredentialId,
        updatedAt: new Date().toISOString()
      };

      let initialVaultData = emptyVaultPayload(apiKeyInput.trim());
      if (step === 'migrate' && legacyCapture?.detected) {
        const merged = mergeLegacyIntoDecryptedVault(initialVaultData, legacyCapture.sensitiveData);
        initialVaultData = merged.merged;
        if (apiKeyInput.trim()) {
          initialVaultData.geminiApiKey = apiKeyInput.trim();
        }
      }

      // Preserve any existing plaintext intake form draft inside the new encrypted vault
      const currentDraftState = readLegacyCareerFormDraftFromStorage();
      if (currentDraftState.status === 'valid' && !hasMeaningfulCareerFormDraft(initialVaultData.careerFormDraft)) {
        initialVaultData.careerFormDraft = currentDraftState.draft;
      }

      // Preserve any legacy email interaction records (IndexedDB / localStorage fallback)
      const legacyEmailRead = await readLegacyEmailRecords();
      if (legacyEmailRead.status === 'valid') {
        initialVaultData.emailInteractions = dedupeEmailInteractions([
          ...(initialVaultData.emailInteractions || []),
          ...legacyEmailRead.records
        ]);
      }

      const { envelope, generatedRecoveryPhrase } = await encryptVault(
        initialVaultData,
        passphrase,
        meta
      );

      // Verify persistent encrypted write AND round-trip payload restoration before scrubbing old keys
      writeStoredVaultEnvelope(envelope);
      await verifyActiveSessionEnvelopeRestorable((restored) => {
        if (currentDraftState.status === 'valid' && !hasMeaningfulCareerFormDraft(restored.careerFormDraft)) {
          return false;
        }
        if (legacyEmailRead.status === 'valid') {
          const restoredEmails = Array.isArray(restored.emailInteractions) ? restored.emailInteractions : [];
          const restoredKeys = new Set(
            restoredEmails.map((item) => (item.messageId ? `msg:${item.messageId}` : `id:${item.id}`))
          );
          const allEmailsPresent = legacyEmailRead.records.every((orig) =>
            restoredKeys.has(orig.messageId ? `msg:${orig.messageId}` : `id:${orig.id}`)
          );
          if (!allEmailsPresent) return false;
        }
        return Boolean(restored);
      });

      const newUser = sanitizeUserMetadata({
        id: workspaceId,
        name: cleanName,
        email: cleanEmail,
        isEmailVerified: false,
        biometricEnabled,
        biometricCredentialId,
        hasEncryptedVault: true,
        createdAt: legacyCapture?.user?.createdAt || new Date().toISOString(),
        lastActive: new Date().toISOString()
      })!;

      restoreVaultDataToStore(initialVaultData, newUser);
      setIsLiveApiMode(true);

      // Scrub legacy plaintext only after encrypted vault write & restoration verification succeeded
      if (step === 'migrate' || legacyCapture?.detected) {
        completeLegacyMigrationScrub();
      }
      if (currentDraftState.status === 'valid' || currentDraftState.status === 'empty') {
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.removeItem(CAREER_FORM_DRAFT_KEY);
          }
        } catch {
          // Retain silently if removal fails; encrypted copy already verified
        }
      } else if (currentDraftState.status === 'error') {
        addToast({
          type: 'error',
          title: 'Intake Draft Migration Failed',
          message: currentDraftState.error
        });
      }

      if (legacyEmailRead.status === 'valid' || legacyEmailRead.status === 'empty') {
        try {
          await clearLegacyEmailStores();
          setHasAsyncLegacyEmails(false);
        } catch {
          // Retain silently if removal fails; encrypted copy already verified
        }
      } else if (legacyEmailRead.status === 'error') {
        addToast({
          type: 'error',
          title: 'Email import failed',
          message: legacyEmailRead.error
        });
      }

      setPassphrase('');
      setEnvelopeVersion((v) => v + 1);

      if (generatedRecoveryPhrase) {
        setCreatedRecoveryPhrase(generatedRecoveryPhrase);
      } else {
        useWizardStore.setState({ isAuthenticated: true, isBiometricLocked: false });
      writeLoginLockState({ failures: 0, lockUntil: 0 });
      setLoginLock({ failures: 0, lockUntil: 0 });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Encryption initialization failed';
      setError(`Unable to create account: ${msg}`);
    } finally {
      setIsProcessing(false);
    }
  };

  /**
   * Log in to your account
   */
  const handleUnlockExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!passphrase.trim()) {
      setError('Enter your Password to unlock.');
      return;
    }

    const envelope = readStoredVaultEnvelope();
    if (!envelope) {
      setError(
        'Your saved information is missing. Restore a backup or create a new account.'
      );
      return;
    }

    setIsProcessing(true);

    try {
      let decrypted = await decryptVault(envelope, passphrase);
      let mergedLegacy = false;

      if (legacyCapture?.detected && hasSensitiveLegacyData(legacyCapture)) {
        const merged = mergeLegacyIntoDecryptedVault(decrypted, legacyCapture.sensitiveData);
        decrypted = merged.merged;
        mergedLegacy = merged.didChange;
      }

      const cleanedEnvelopeMeta = sanitizeVaultMeta(envelope.meta);
      const restoredUser = sanitizeUserMetadata({
        id: user?.id || cleanedEnvelopeMeta.id,
        name: stripDemoWorkspaceName(user?.name) || cleanedEnvelopeMeta.name,
        email: stripDemoWorkspaceEmail(user?.email) || cleanedEnvelopeMeta.email,
        isEmailVerified: Boolean(user?.isEmailVerified),
        biometricEnabled: Boolean(user?.biometricEnabled ?? cleanedEnvelopeMeta.biometricEnabled),
        biometricCredentialId: user?.biometricCredentialId ?? cleanedEnvelopeMeta.biometricCredentialId,
        lastBiometricAuth: user?.lastBiometricAuth,
        hasEncryptedVault: true,
        createdAt: user?.createdAt || cleanedEnvelopeMeta.updatedAt,
        lastActive: new Date().toISOString()
      })!;

      const draftMigration = await migrateLegacyCareerFormDraft({
        getRawDraft: () =>
          typeof window !== 'undefined' && window.localStorage
            ? window.localStorage.getItem(CAREER_FORM_DRAFT_KEY)
            : null,
        removeLegacyDraft: () => {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.removeItem(CAREER_FORM_DRAFT_KEY);
          }
        },
        writeEnvelope: (env) => writeStoredVaultEnvelope(env),
        readEnvelope: () => readStoredVaultEnvelope(),
        currentVaultData: decrypted,
        vaultMeta: buildVaultMetaFromUser(restoredUser)
      });

      if (draftMigration.status === 'migrated' && draftMigration.draft) {
        decrypted = { ...decrypted, careerFormDraft: draftMigration.draft };
      } else if (draftMigration.status === 'error') {
        addToast({
          type: 'error',
          title: 'Intake Draft Migration Failed',
          message: draftMigration.error
        });
      }

      const emailMigration = await migrateLegacyEmailRecordsToVault({
        readLegacyEmails: () => readLegacyEmailRecords(),
        clearLegacyEmails: () => clearLegacyEmailStores(),
        writeEnvelope: (env) => writeStoredVaultEnvelope(env),
        readEnvelope: () => readStoredVaultEnvelope(),
        currentVaultData: decrypted,
        vaultMeta: buildVaultMetaFromUser(restoredUser)
      });

      if (emailMigration.status === 'migrated') {
        decrypted = { ...decrypted, emailInteractions: emailMigration.emailInteractions };
        setHasAsyncLegacyEmails(false);
      } else if (emailMigration.status === 'error') {
        addToast({
          type: 'error',
          title: 'Email import failed',
          message: emailMigration.error
        });
      }

      restoreVaultDataToStore(decrypted, restoredUser);
      useWizardStore.setState({ isAuthenticated: true, isBiometricLocked: false });

      if (hasDemoWorkspaceIdentity(envelope.meta)) {
        sanitizeStoredVaultEnvelopeMetadata();
      }

      if (mergedLegacy || legacyCapture?.detected) {
        const syncedOk = await syncVaultFromStoreNow();
        if (syncedOk) {
          completeLegacyMigrationScrub();
        }
      }

      setPassphrase('');
      addToast({
        type: 'success',
        title: 'Logged In',
        message: restoredUser.name ? `Welcome back, ${restoredUser.name}.` : 'Welcome back.'
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (/invalid vault passphrase/i.test(msg)) {
        const failures = loginLock.failures + 1;
        const locked = failures >= MAX_LOGIN_FAILURES;
        const nextLock: LoginLockState = { failures: locked ? 0 : failures, lockUntil: locked ? Date.now() + LOGIN_LOCK_DURATION_MS : 0 };
        writeLoginLockState(nextLock);
        setLoginLock(nextLock);
        setError(locked ? 'Too many incorrect password attempts. Wait 60 seconds or use your recovery code.' : 'Incorrect password. Please try again.');
      } else {
        setError('Could not restore your saved information. Please try again or restore a backup.');
      }
    } finally {
      setIsProcessing(false);
    }
  };

  /**
   * Import Encrypted Vault Envelope Backup (.json)
   */
  const handleImportEncryptedEnvelope = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError('');
    try {
      const rawText = await files[0].text();
      const parsed = JSON.parse(rawText);
      const candidateEnvelope = parsed?.envelope ? parsed.envelope : parsed;
      if (!isValidVaultEnvelope(candidateEnvelope)) {
        setError('This backup file is not valid. Choose a BYOC backup file.');
        return;
      }
      const sanitizedEnvelope: VaultEnvelope = {
        ...candidateEnvelope,
        meta: sanitizeVaultMeta(candidateEnvelope.meta)
      };
      writeStoredVaultEnvelope(sanitizedEnvelope);
      sanitizeStoredVaultEnvelopeMetadata();
      setUser(
        sanitizeUserMetadata({
          id: sanitizedEnvelope.meta.id,
          name: sanitizedEnvelope.meta.name,
          email: sanitizedEnvelope.meta.email,
          isEmailVerified: false,
          biometricEnabled: sanitizedEnvelope.meta.biometricEnabled,
          biometricCredentialId: sanitizedEnvelope.meta.biometricCredentialId,
          hasEncryptedVault: true,
          createdAt: sanitizedEnvelope.meta.updatedAt,
          lastActive: new Date().toISOString()
        })
      );
      setStep('unlock');
      setEnvelopeVersion((v) => v + 1);
      addToast({
        type: 'success',
        title: 'Backup restored',
        message: `${t('Enter your password')} or recovery code to restore access.`
      });
    } catch {
      setError('Unable to parse backup file. Ensure it is a valid BYOC encrypted envelope JSON.');
    }
  };

  /**
   * Account recovery
   */
  const handleExecuteRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!recoveryInput.trim()) {
      setError('Please enter your recovery code.');
      return;
    }
    if (newPassphraseInput.length < 8) {
      setError('New Password must be at least 8 characters.');
      return;
    }

    setIsProcessing(true);
    try {
      const envelope = readStoredVaultEnvelope();
      if (!envelope) {
        throw new Error('No saved account was found on this device.');
      }

      let recoveredData = await recoverVaultWithSecret(envelope, recoveryInput.trim());

      if (legacyCapture?.detected && hasSensitiveLegacyData(legacyCapture)) {
        const merged = mergeLegacyIntoDecryptedVault(recoveredData, legacyCapture.sensitiveData);
        recoveredData = merged.merged;
      }

      const meta = sanitizeVaultMeta(envelope.meta);
      const { envelope: newEnvelope } = await encryptVault(
        recoveredData,
        newPassphraseInput,
        meta,
        recoveryInput.trim()
      );

      writeStoredVaultEnvelope(newEnvelope);
      writeLoginLockState({ failures: 0, lockUntil: 0 });
      setLoginLock({ failures: 0, lockUntil: 0 });

      const restoredUser = sanitizeUserMetadata({
        id: user?.id || meta.id,
        name: stripDemoWorkspaceName(user?.name) || meta.name,
        email: stripDemoWorkspaceEmail(user?.email) || meta.email,
        isEmailVerified: Boolean(user?.isEmailVerified),
        biometricEnabled: Boolean(user?.biometricEnabled ?? meta.biometricEnabled),
        biometricCredentialId: user?.biometricCredentialId ?? meta.biometricCredentialId,
        hasEncryptedVault: true,
        createdAt: user?.createdAt || meta.updatedAt,
        lastActive: new Date().toISOString()
      })!;

      restoreVaultDataToStore(recoveredData, restoredUser);
      useWizardStore.setState({ isAuthenticated: true, isBiometricLocked: false });

      const draftMigration = await migrateLegacyCareerFormDraft({
        getRawDraft: () =>
          typeof window !== 'undefined' && window.localStorage
            ? window.localStorage.getItem(CAREER_FORM_DRAFT_KEY)
            : null,
        removeLegacyDraft: () => {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.removeItem(CAREER_FORM_DRAFT_KEY);
          }
        },
        writeEnvelope: (env) => writeStoredVaultEnvelope(env),
        readEnvelope: () => readStoredVaultEnvelope(),
        currentVaultData: buildVaultDataFromState(useWizardStore.getState()),
        vaultMeta: buildVaultMetaFromUser(restoredUser)
      });

      if (draftMigration.status === 'migrated' && draftMigration.draft) {
        useWizardStore.getState().setCareerFormDraft(draftMigration.draft);
      } else if (draftMigration.status === 'error') {
        addToast({
          type: 'error',
          title: 'Intake Draft Migration Failed',
          message: draftMigration.error
        });
      }

      const emailMigration = await migrateLegacyEmailRecordsToVault({
        readLegacyEmails: () => readLegacyEmailRecords(),
        clearLegacyEmails: () => clearLegacyEmailStores(),
        writeEnvelope: (env) => writeStoredVaultEnvelope(env),
        readEnvelope: () => readStoredVaultEnvelope(),
        currentVaultData: buildVaultDataFromState(useWizardStore.getState()),
        vaultMeta: buildVaultMetaFromUser(restoredUser)
      });

      if (emailMigration.status === 'migrated') {
        useWizardStore.getState().setEmailInteractions(emailMigration.emailInteractions);
        setHasAsyncLegacyEmails(false);
      } else if (emailMigration.status === 'error') {
        addToast({
          type: 'error',
          title: 'Email import failed',
          message: emailMigration.error
        });
      }

      if (legacyCapture?.detected) {
        completeLegacyMigrationScrub();
      }

      setRecoveryInput('');
      setNewPassphraseInput('');
      setShowRecoveryModal(false);
      addToast({
        type: 'success',
        title: 'Account Recovery Complete',
        message: 'Your new password is set and your information is restored.'
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Recovery failed';
      setError(`Recovery unsuccessful: ${msg}`);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div
      key={envelopeVersion}
      className="min-h-screen byoc-cosmic-canvas flex flex-col justify-center items-center p-4 relative overflow-hidden select-none"
    >
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[520px] h-[520px] bg-gradient-to-br from-amber-500/12 to-orange-500/8 rounded-full blur-3xl pointer-events-none" />

      <div className="w-full max-w-md byoc-glass rounded-3xl p-6 sm:p-8 shadow-2xl relative z-10 text-center">
        <div className="flex justify-end mb-3"><LanguageSwitcher /></div>
        <div className="flex justify-center mb-4">
          <SudarshanaLogo size={76} />
        </div>

        <div className="mb-6">
          <h1 className="text-2xl font-bold text-white tracking-tight">BYOC</h1>
          <p className="text-xs text-slate-400 mt-1">{t("Build Your Own Career")}</p>
          {hasExistingBYOC && step === 'unlock' && (
            <p className="mt-3 text-sm font-semibold tracking-wide text-amber-300">{displayProfileName}</p>
          )}
        </div>

        {!isOnline && step === 'unlock' && (
          <div role="status" className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-left text-xs font-medium text-amber-200">
            Offline Mode — your saved information is available on this device
          </div>
        )}

        {/* Post-Signup / Post-Migration Recovery Secret Modal */}
        {createdRecoveryPhrase && (
          <div className="space-y-4 text-left p-4 rounded-2xl bg-amber-500/5 border border-amber-500/30">
            <div className="flex items-center gap-2 text-amber-300">
              <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
              <h3 className="text-xs font-bold uppercase tracking-wider">
                Recovery code created
              </h3>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Save this recovery code somewhere safe. It is the only way to restore your information if you forget your password.
            </p>
            <div role="status" aria-label="Recovery code" data-testid="recovery-code" className="p-3 rounded-xl bg-slate-950 border border-amber-500/30 font-mono text-sm text-center text-amber-300 select-all font-bold tracking-wider">
              {createdRecoveryPhrase}
            </div>
            <button
              type="button"
              onClick={() => {
                const copyRecoveryPhrase = async () => {
                  try {
                    await navigator.clipboard.writeText(createdRecoveryPhrase);
                  } catch {
                    const textarea = document.createElement('textarea');
                    textarea.value = createdRecoveryPhrase;
                    textarea.setAttribute('readonly', '');
                    textarea.style.position = 'fixed';
                    textarea.style.opacity = '0';
                    document.body.appendChild(textarea);
                    textarea.select();
                    const copied = document.execCommand('copy');
                    document.body.removeChild(textarea);
                    if (!copied) { addToast({ type: 'error', message: 'Could not copy the recovery code. Select and copy it manually.' }); return; }
                  }
                  setHasCopiedRecovery(true);
                  addToast({ type: 'success', message: 'Recovery phrase copied to clipboard.' });
                };
                void copyRecoveryPhrase();
              }}
              className="w-full py-2.5 rounded-xl byoc-primary hover:brightness-110 text-[#060812] font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              {hasCopiedRecovery ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
              <span>{hasCopiedRecovery ? 'Copied' : 'Copy recovery code'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCreatedRecoveryPhrase(null);
                useWizardStore.setState({ isAuthenticated: true, isBiometricLocked: false });
              }}
              className="w-full py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 font-bold text-xs transition cursor-pointer"
            >
              I saved my recovery code — Continue
            </button>
          </div>
        )}

        {!createdRecoveryPhrase && (
          <>
            {/* Mode Switcher */}
            {!hasExistingBYOC && !needsLegacyEncryptionMigration && (
              <div className="flex p-1 bg-slate-950 rounded-xl mb-5 border border-amber-500/20">
                <button
                  type="button"
                  onClick={() => {
                    setStep('unlock');
                    setShowNewBYOCConfirm(false);
                    setError('');
                  }}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition cursor-pointer ${
                    step === 'unlock'
                      ? 'byoc-primary shadow-sm'
                      : 'text-slate-400 hover:text-amber-300'
                  }`}
                >
                  Log In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep('details');
                    setShowNewBYOCConfirm(false);
                    setError('');
                  }}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition cursor-pointer ${
                    step === 'details'
                      ? 'byoc-primary text-[#060812] shadow-sm'
                      : 'text-slate-400 hover:text-amber-300'
                  }`}
                >
                  {t('Create Account')}
                </button>
              </div>
            )}

            {/* Inline Create Account Confirmation (replaces window.confirm) */}
            {showNewBYOCConfirm && (
              <div className="mb-4 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-left space-y-2.5">
                <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Create a new account on this device?</span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  This replaces the information currently saved on this device. Export a backup first if you need it.
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewBYOCConfirm(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:text-white text-xs font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowNewBYOCConfirm(false);
                      setName('');
                      setEmail('');
                      setPassphrase('');
                      setApiKeyInput('');
                      setStep('details');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:from-[#FBBF24] hover:to-[#F97316] text-[#060812] text-xs font-bold cursor-pointer"
                  >
                    Continue Setup
                  </button>
                </div>
              </div>
            )}

            {error && (
              <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs text-left flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Legacy Encryption Upgrade Banner */}
            {step === 'migrate' && (
              <div className="mb-4 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-left space-y-1.5">
                <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Restore my saved information</span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  Your saved career information will be protected before you continue:
                  {legacyCapture?.sensitiveData.masterResume ? ' Master Resume' : ''}
                  {hasLegacyDraft ? ' · Intake Form Draft' : ''}
                  {hasLegacyEmails ? ' · Email Records' : ''}
                  {legacyCapture?.sensitiveData.jobs?.length ? ` · ${legacyCapture.sensitiveData.jobs.length} Jobs` : ''}
                  {legacyCapture?.sensitiveData.applications?.length ? ` · ${legacyCapture.sensitiveData.applications.length} Applications` : ''}
                  {legacyCapture?.sensitiveData.geminiApiKey ? ' · API Key' : ''}.
                </p>
              </div>
            )}

            {/* Registration OR Legacy Migration Form */}
            {(step === 'details' || step === 'migrate') && (
              <form onSubmit={handleInitializeOrMigrateVault} className="space-y-4 text-left">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {t(step === 'details' ? 'User Name *' : 'User Name (Optional)')}
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t(step === 'migrate' ? 'Optional — your name' : 'Your full name')}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-amber-500/20 text-white text-sm focus:outline-none focus:border-amber-400"
                    required={step === 'details'}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {t(step === 'details' ? 'Contact Email *' : 'Contact Email (Optional)')}
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t(step === 'migrate' ? 'Optional — you@domain.com' : 'you@domain.com')}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-amber-500/20 text-white text-sm focus:outline-none focus:border-amber-400"
                    required={step === 'details'}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {t('Password * (At least 8 characters)')}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassphrase ? 'text' : 'password'}
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      placeholder={t("Create a password")}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-amber-500/20 text-white text-sm focus:outline-none focus:border-amber-400 pr-10"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassphrase(!showPassphrase)}
                      aria-label={showPassphrase ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showPassphrase ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {t('We do not store your password.')}
                  </p>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold text-slate-300">
                      {t('Gemini API Key (Optional)')}
                    </label>
                    <a
                      href="https://aistudio.google.com/apikey"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-amber-400 hover:underline"
                    >
                      {t('Get your free Gemini API Key from Google AI Studio ↗')}
                    </a>
                  </div>
                  <div className="relative">
                    <input
                      type={showApiKey ? 'text' : 'password'}
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder="AIza... (Can be added later in Settings)"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-amber-500/20 text-white text-sm font-mono focus:outline-none focus:border-amber-400 pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey(!showApiKey)}
                      aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => void handleTestApiKey()} disabled={isTestingApiKey || !apiKeyInput.trim()} className="rounded-lg border border-amber-500/40 px-3 py-2 text-xs font-semibold text-amber-200 disabled:opacity-50">{isTestingApiKey ? t('Testing…') : t('Test Connection')}</button>
                    {apiKeyTestResult && <span role="status" className={`text-xs ${apiKeyTestResult.success ? 'text-emerald-300' : 'text-rose-300'}`}>{apiKeyTestResult.message}</span>}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {t('Saved securely on this device. You can use BYOC offline.')}
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={isProcessing}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:brightness-110 text-[#060812] font-bold text-sm shadow-lg shadow-amber-500/20 flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer mt-2 disabled:opacity-60"
                >
                  {loginLocked ? `Try again in ${lockSecondsRemaining}s` : isProcessing ? (
                    <>
                      <RefreshCw className="w-4 h-4 text-amber-200 animate-spin" />
                      <span>Creating your account…</span>
                    </>
                  ) : (
                    <>
                      <span>{t(step === 'migrate' ? 'Restore saved information' : 'Create Account')}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            )}

            {/* Unlock Existing BYOC Screen */}
            {step === 'unlock' && (
              <>
              <form onSubmit={handleUnlockExisting} className="space-y-4 text-left">
                {/* Missing Vault Envelope Hard Lock Recovery State */}
                {!activeEnvelope ? (
                  <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 space-y-3">
                    <div className="flex items-start gap-2 text-rose-300 text-xs">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                      <div>
                        <p className="font-bold">Saved information backup missing</p>
                        <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                          Your saved information (<span className="font-mono">saved information backup</span>) is absent on this browser. Restore a backup to continue, or create a new account.
                        </p>
                      </div>
                    </div>

                    <input
                      ref={backupImportRef}
                      type="file"
                      accept=".json"
                      className="hidden"
                      onChange={(e) => handleImportEncryptedEnvelope(e.target.files)}
                    />
                    <button
                      type="button"
                      onClick={() => backupImportRef.current?.click()}
                      className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Restore backup (.json)</span>
                    </button>
                  </div>
                ) : (
                  <>
                    {user?.biometricEnabled && (
                      <p className="text-[11px] text-slate-400 bg-slate-950/70 border border-amber-500/20 rounded-xl px-3 py-2 flex items-center gap-2">
                        <Fingerprint className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>
                          {t('Screen lock is enabled. Enter your password when reopening BYOC.')}
                        </span>
                      </p>
                    )}

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="block text-xs font-semibold text-slate-300">
                          Enter your password
                        </label>
                        <button
                          type="button"
                          onClick={() => { setShowRecoveryModal(true); setError(''); }}
                          className="text-[11px] text-amber-400 hover:text-amber-300 transition cursor-pointer"
                        >
                          {t('Forgot password?')}
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          type={showPassphrase ? 'text' : 'password'}
                          value={passphrase}
                          onChange={(e) => setPassphrase(e.target.value)}
                          placeholder={t("Enter your password")}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-amber-500/20 text-white text-sm focus:outline-none focus:border-amber-400 pr-10"
                          autoFocus
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassphrase(!showPassphrase)}
                          aria-label={showPassphrase ? 'Hide password' : 'Show password'}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                        >
                          {showPassphrase ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {loginLocked && <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">Too many incorrect password attempts. Use your recovery code or wait {lockSecondsRemaining} seconds.</p>}
                    <button
                      type="submit"
                      disabled={isProcessing || loginLocked}
                      className="w-full py-3 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#EA580C] hover:brightness-110 text-[#060812] font-bold text-sm shadow-lg shadow-amber-500/20 flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer disabled:opacity-60"
                    >
                      {loginLocked ? `Try again in ${lockSecondsRemaining}s` : isProcessing ? (
                        <>
                          <RefreshCw className="w-4 h-4 text-amber-300 animate-spin" />
                          <span>Logging in…</span>
                        </>
                      ) : (
                        <>
                          <KeyRound className="w-4 h-4" />
                          <span>{t('Log In')}</span>
                        </>
                      )}
                    </button>
                  </>
                )}
              </form>
              {hasExistingBYOC && (
                <div className="mt-4 text-center">
                  <button type="button" onClick={() => { setShowNewBYOCConfirm(true); setError(''); }} className="text-[11px] font-medium text-slate-500 hover:text-amber-300 underline-offset-4 hover:underline transition">
                    {t('Create a separate account')}
                  </button>
                </div>
              )}
              </>
            )}
          </>
        )}

        {/* Emergency Recovery Modal */}
        {showRecoveryModal && (
          <div data-byoc-modal="true" className="fixed inset-0 z-[110] flex items-start sm:items-center bg-black/80 backdrop-blur-md p-4">
            <div className="w-full max-w-sm bg-slate-900 border border-amber-500/20 rounded-3xl p-6 shadow-2xl relative text-left">
              <div className="flex items-center justify-between mb-4 pb-2 border-b border-amber-500/20">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-amber-400" />
                  <h3 className="text-sm font-bold text-white">Account Recovery</h3>
                </div>
                <button
                  type="button"
                  data-byoc-modal-close="true" onClick={() => setShowRecoveryModal(false)}
                  className="text-slate-400 hover:text-white text-sm cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleExecuteRecovery} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Recovery code
                  </label>
                  <input
                    type="text"
                    value={recoveryInput}
                    onChange={(e) => setRecoveryInput(e.target.value)}
                    placeholder="Enter your recovery code"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-amber-500/20 text-white text-xs font-mono focus:outline-none focus:border-amber-400"
                    required
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Created when you set up BYOC.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    New Password (Min 8 Chars)
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPassphrase ? 'text' : 'password'}
                      value={newPassphraseInput}
                      onChange={(e) => setNewPassphraseInput(e.target.value)}
                      placeholder="Create a new password"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-amber-500/20 text-white text-xs focus:outline-none focus:border-amber-400 pr-9"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassphrase(!showNewPassphrase)}
                      aria-label={showNewPassphrase ? 'Hide new password' : 'Show new password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showNewPassphrase ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isProcessing}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-bold text-xs transition cursor-pointer shadow-md"
                >
                  {isProcessing ? 'Checking recovery code…' : 'Recover account and set a new password'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
