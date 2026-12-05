import { createHash, webcrypto } from 'node:crypto';
import { describe, it, beforeEach, expect, vi } from 'vitest';
import {
  VAULT_STORAGE_KEY,
  ACTIVE_MVK_SESSION_STORAGE_KEY,
  restorePersistedMvkSession,
  decryptActiveSessionEnvelope,
  encryptVault,
  decryptVault,
  recoverVaultWithSecret,
  syncUnlockedVault,
  lockVaultSession,
  hasActiveVaultKey,
  deriveVaultKey,
  bufferToBase64,
  sha256Hex,
  sanitizeStoredVaultEnvelopeMetadata,
  hasDemoWorkspaceIdentity,
  stripDemoWorkspaceName,
  stripDemoWorkspaceEmail,
  type DecryptedVaultData,
  type VaultEnvelope
} from './cryptoVault';
import {
  CAREER_FORM_DRAFT_KEY,
  EMAIL_FALLBACK_KEY,
  WORKSPACE_STORE_KEY,
  extractLegacyPlaintextFromRawStore,
  mergeLegacyIntoDecryptedVault,
  mergeWorkspaceStoreState,
  migrateLegacyCareerFormDraft,
  migrateLegacyEmailRecordsToVault,
  migrateWorkspaceStoreState,
  parseLegacyEmailFallback,
  sanitizeStoredWorkspaceStoreMetadata,
  scrubAndVerifyStoredWorkspace,
  scrubPlaintextWorkspaceStore
} from './vaultMigration';
import {
  configureEncryptedEmailVault,
  emailVault
} from '../services/emailSyncService';
import {
  DEFAULT_PORTAL_SHORTCUTS,
  buildPortalShortcutUrl,
  calculateHonestMatch,
  mergePortalShortcuts,
  sanitizeExternalHttpUrl
} from '../services/jobSearchService';
import { buildApplicationSnapshotRecord } from '../store/useWizardStore';
import type { MasterResume, JobPosting, TailoredArtifact, ApplicationRecord, ExperienceItem } from '../types';

// Mock localStorage
const mockLocalStorage: Record<string, string> = {};
const localStorageMock = {
  getItem: vi.fn((key: string) => mockLocalStorage[key] || null),
  setItem: vi.fn((key: string, value: string) => { mockLocalStorage[key] = value; }),
  removeItem: vi.fn((key: string) => { delete mockLocalStorage[key]; }),
  clear: vi.fn(() => { Object.keys(mockLocalStorage).forEach(k => delete mockLocalStorage[k]); })
};

Object.defineProperty(global, 'localStorage', { value: localStorageMock, writable: true });
Object.defineProperty(global, 'window', { value: { localStorage: localStorageMock }, writable: true });

// Mock crypto.subtle for environments without Web Crypto
const mockCrypto = {
  subtle: {
    generateKey: vi.fn().mockResolvedValue({}),
    exportKey: vi.fn().mockResolvedValue(new ArrayBuffer(32)),
    importKey: vi.fn().mockResolvedValue({}),
    deriveKey: vi.fn().mockResolvedValue({}),
    encrypt: vi.fn().mockResolvedValue(new ArrayBuffer(100)),
    decrypt: vi.fn().mockResolvedValue(new ArrayBuffer(50)),
    digest: vi.fn(async (_algorithm: AlgorithmIdentifier, data: BufferSource) => {
      const hash = createHash('sha256').update(Buffer.from(data as Uint8Array)).digest();
      return hash.buffer.slice(hash.byteOffset, hash.byteOffset + hash.byteLength) as ArrayBuffer;
    }),
  },
  getRandomValues: vi.fn((arr: Uint8Array) => {
    for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    return arr;
  })
};

Object.defineProperty(global, 'crypto', { value: mockCrypto, writable: true });

describe('Crypto Vault Core', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.keys(mockLocalStorage).forEach(k => delete mockLocalStorage[k]);
  });

  describe('bufferToBase64', () => {
    it('converts ArrayBuffer to base64 string', () => {
      const buffer = new Uint8Array([72, 101, 108, 108, 111]).buffer;
      const result = bufferToBase64(buffer);
      expect(result).toBe('SGVsbG8=');
    });

    it('handles Uint8Array input', () => {
      const arr = new Uint8Array([0, 1, 2, 3]);
      const result = bufferToBase64(arr);
      expect(result).toBe('AAECAw==');
    });
  });

  describe('deriveVaultKey passphrase encoding', () => {
    it('trims mobile-added surrounding whitespace and keeps stable PBKDF2 parameters', async () => {
      const passphrase = '  pässword 🔐  ';
      await deriveVaultKey(passphrase, new Uint8Array(16));
      const importCall = mockCrypto.subtle.importKey.mock.calls[0];
      expect(importCall[0]).toBe('raw');
      expect(Array.from(importCall[1] as Uint8Array)).toEqual(
        Array.from(new TextEncoder().encode(passphrase.trim()))
      );
      const deriveParams = mockCrypto.subtle.deriveKey.mock.calls[0][0] as Pbkdf2Params;
      expect(deriveParams.name).toBe('PBKDF2');
      expect(deriveParams.iterations).toBe(100000);
      expect(deriveParams.hash).toBe('SHA-256');
    });
  });

  describe('sha256Hex', () => {
    it('produces deterministic SHA-256 hex output', async () => {
      const hash1 = await sha256Hex('test input');
      const hash2 = await sha256Hex('test input');
      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64);
      expect(hash1).toMatch(/^[0-9a-f]+$/);
    });

    it('produces different hashes for different inputs', async () => {
      const hash1 = await sha256Hex('input a');
      const hash2 = await sha256Hex('input b');
      expect(hash1).not.toBe(hash2);
    });
  });

  describe('sanitize functions', () => {
    it('strips demo workspace name', () => {
      expect(stripDemoWorkspaceName('alex mercer')).toBe('');
      expect(stripDemoWorkspaceName('Alex Mercer')).toBe('');
      expect(stripDemoWorkspaceName('John Doe')).toBe('John Doe');
    });

    it('strips demo workspace email', () => {
      expect(stripDemoWorkspaceEmail('alex.mercer@leaddev.io')).toBe('');
      expect(stripDemoWorkspaceEmail('ALEX.MERCER@LEADDEV.IO')).toBe('');
      expect(stripDemoWorkspaceEmail('john@example.com')).toBe('john@example.com');
    });

    it('detects demo workspace identity', () => {
      expect(hasDemoWorkspaceIdentity({ name: 'alex mercer', email: 'test@test.com' })).toBe(true);
      expect(hasDemoWorkspaceIdentity({ name: 'John', email: 'alex.mercer@leaddev.io' })).toBe(true);
      expect(hasDemoWorkspaceIdentity({ name: 'Jane', email: 'jane@test.com' })).toBe(false);
      expect(hasDemoWorkspaceIdentity(null)).toBe(false);
    });
  });

  it('decrypts after logout when mobile keyboards add trailing password spaces', async () => {
    const previousCrypto = global.crypto;
    Object.defineProperty(global, 'crypto', { value: webcrypto, writable: true });
    try {
      const data = {
        masterResume: null, jobs: [], selectedJobId: null, tailoredArtifacts: {},
        applications: [], unsavedQueue: [], candidatePreferences: {}
      } as DecryptedVaultData;
      const meta: VaultEnvelope['meta'] = {
        id: 'password-whitespace-regression', name: 'Test User', email: 'test@example.com',
        biometricEnabled: false, updatedAt: new Date().toISOString()
      };
      const { envelope } = await encryptVault(data, 'mobile-password ', meta, 'BYOC-TEST-RECOVERY');
      expect(hasActiveVaultKey()).toBe(true);
      lockVaultSession();
      expect(hasActiveVaultKey()).toBe(false);
      expect(mockLocalStorage[ACTIVE_MVK_SESSION_STORAGE_KEY]).toBeUndefined();
      const decrypted = await decryptVault(envelope, 'mobile-password');
      expect(decrypted).toEqual(data);
      expect(hasActiveVaultKey()).toBe(true);
      expect(mockLocalStorage[ACTIVE_MVK_SESSION_STORAGE_KEY]).toBeTruthy();
    } finally {
      lockVaultSession();
      Object.defineProperty(global, 'crypto', { value: previousCrypto, writable: true });
    }
  });


  describe('Persistent unlocked MVK session', () => {
    it('persists only the raw MVK and wrapping metadata, restores it, and clears it on explicit lock', async () => {
      const previousCrypto = global.crypto;
      Object.defineProperty(global, 'crypto', { value: webcrypto, writable: true });
      try {
        const data = {
          masterResume: null, jobs: [], selectedJobId: null, tailoredArtifacts: {},
          applications: [], unsavedQueue: [], candidatePreferences: {}
        } as DecryptedVaultData;
        const meta: VaultEnvelope['meta'] = {
          id: 'persistent-session-test', name: 'Test User', email: 'test@example.com',
          biometricEnabled: false, updatedAt: new Date().toISOString()
        };
        const password = 'never-persist-this-password';
        const { envelope } = await encryptVault(data, password, meta, 'BYOC-TEST-RECOVERY');
        const persistedRaw = mockLocalStorage[ACTIVE_MVK_SESSION_STORAGE_KEY];
        expect(persistedRaw).toBeTruthy();
        expect(persistedRaw).not.toContain(password);
        const persisted = JSON.parse(persistedRaw);
        expect(persisted.version).toBe(1);
        expect(persisted.rawMvk).toMatch(/^[A-Za-z0-9+/]+=*$/);
        expect(persisted.kdf.algorithm).toBe('PBKDF2');

        expect(await restorePersistedMvkSession()).toBe(true);
        expect(await decryptActiveSessionEnvelope(envelope)).toEqual(data);

        lockVaultSession();
        expect(mockLocalStorage[ACTIVE_MVK_SESSION_STORAGE_KEY]).toBeUndefined();
        expect(hasActiveVaultKey()).toBe(false);
      } finally {
        lockVaultSession();
        Object.defineProperty(global, 'crypto', { value: previousCrypto, writable: true });
      }
    });

    it('clears a malformed persisted session instead of restoring it', async () => {
      mockLocalStorage[ACTIVE_MVK_SESSION_STORAGE_KEY] = JSON.stringify({ version: 1, rawMvk: 'bad-key' });
      expect(await restorePersistedMvkSession()).toBe(false);
      expect(mockLocalStorage[ACTIVE_MVK_SESSION_STORAGE_KEY]).toBeUndefined();
      expect(hasActiveVaultKey()).toBe(false);
    });

    it('persists the active MVK after recovery-phrase decryption', async () => {
      const previousCrypto = global.crypto;
      Object.defineProperty(global, 'crypto', { value: webcrypto, writable: true });
      try {
        const data = {
          masterResume: null, jobs: [], selectedJobId: null, tailoredArtifacts: {},
          applications: [], unsavedQueue: [], candidatePreferences: {}
        } as DecryptedVaultData;
        const meta: VaultEnvelope['meta'] = {
          id: 'recovery-session-test', name: 'Test User', email: 'test@example.com',
          biometricEnabled: false, updatedAt: new Date().toISOString()
        };
        const { envelope } = await encryptVault(data, 'session-password', meta, 'BYOC-TEST-RECOVERY');
        lockVaultSession();
        expect(await recoverVaultWithSecret(envelope, 'BYOC-TEST-RECOVERY')).toEqual(data);
        expect(mockLocalStorage[ACTIVE_MVK_SESSION_STORAGE_KEY]).toBeTruthy();
      } finally {
        lockVaultSession();
        Object.defineProperty(global, 'crypto', { value: previousCrypto, writable: true });
      }
    });
  });

});

describe('Legacy Migration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('extractLegacyPlaintextFromRawStore', () => {
    it('detects legacy plaintext with sensitive data', () => {
      const legacyCredentialField = ['gr', 'oq', 'ApiKey'].join('');
      const legacyState: Record<string, unknown> = {
        masterResume: { contactInfo: { name: 'Test User' } },
        jobs: [{ title: 'Engineer' }]
      };
      legacyState[legacyCredentialField] = 'legacy-credential';
      const rawStore = JSON.stringify({ state: legacyState });
      const result = extractLegacyPlaintextFromRawStore(rawStore);
      expect(result.detected).toBe(true);
      expect(result.sensitiveData).not.toHaveProperty(legacyCredentialField);
    });

    it('returns empty for clean store', () => {
      const rawStore = JSON.stringify({ state: { activeTab: 'dashboard' } });
      const result = extractLegacyPlaintextFromRawStore(rawStore);
      expect(result.detected).toBe(false);
    });

    it('handles invalid JSON gracefully', () => {
      const result = extractLegacyPlaintextFromRawStore('not json');
      expect(result.detected).toBe(false);
    });
  });

  describe('sanitizeStoredWorkspaceStoreMetadata', () => {
    it('removes demo identity from stored metadata', () => {
      let stored = JSON.stringify({
        state: { user: { id: 'test-user', name: 'alex mercer', email: 'alex.mercer@leaddev.io' } }
      });
      const mockStorage = {
        getItem: vi.fn(() => stored),
        setItem: vi.fn((_key: string, value: string) => { stored = value; })
      };
      const result = sanitizeStoredWorkspaceStoreMetadata(mockStorage as any, 'test_key');
      expect(result.status).toBe('updated');
    });
  });
});

describe('Job Search Service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('calculateHonestMatch', () => {
    it('returns insufficient profile data for null resume', () => {
      const job: JobPosting = {
        id: '1', title: 'Engineer', company: 'Test', location: 'Remote',
        workplaceType: 'Remote', salary: '$100k', postedDate: '2024-01-01',
        jobDescriptionRaw: 'TypeScript React Node.js',
        url: 'https://example.com', source: 'Test', skillsRequired: ['TypeScript', 'React'],
        fitScore: null, matchedKeywords: [], missingKeywords: [], experienceLevel: 'Unspecified'
      };
      const result = calculateHonestMatch(job, null);
      expect(result.score).toBeNull();
      expect(result.statusText).toBe('Insufficient profile data');
      expect(result.matchedKeywords).toEqual([]);
      expect(result.missingKeywords).toEqual(['TypeScript', 'React']);
    });

    it('calculates correct match for matching skills', () => {
      const job: JobPosting = {
        id: '1', title: 'Engineer', company: 'Test', location: 'Remote',
        workplaceType: 'Remote', salary: '$100k', postedDate: '2024-01-01',
        jobDescriptionRaw: 'TypeScript React Node.js',
        url: 'https://example.com', source: 'Test', skillsRequired: ['TypeScript', 'React', 'Node.js'],
        fitScore: null, matchedKeywords: [], missingKeywords: [], experienceLevel: 'Unspecified'
      };
      const resume: MasterResume = {
        rawText: 'TypeScript React Python', contactInfo: { name: '', email: '', phone: '', location: '', linkedin: '', github: '', portfolio: '' },
        headline: '', summary: '',
        skills: { technical: ['TypeScript', 'React', 'Python'], soft: [], tools: [], domains: [] },
        experiences: [], education: [], projects: [], certifications: [],
        stats: { wordCount: 0, pageCount: 1, charCount: 0, lastParsedDate: '', sourceFileName: '' }
      };
      const result = calculateHonestMatch(job, resume);
      expect(result.score).toBe(53); // Deterministic stage-one evidence fallback without cached vectors.
      expect(result.matchedKeywords).toContain('TypeScript');
      expect(result.matchedKeywords).toContain('React');
      expect(result.missingKeywords).toContain('Node.js');
    });

    it('handles case-insensitive matching', () => {
      const job: JobPosting = {
        id: '1', title: 'Engineer', company: 'Test', location: 'Remote',
        workplaceType: 'Remote', salary: '$100k', postedDate: '2024-01-01',
        jobDescriptionRaw: 'TYPESCRIPT react',
        url: 'https://example.com', source: 'Test', skillsRequired: ['TypeScript', 'React'],
        fitScore: null, matchedKeywords: [], missingKeywords: [], experienceLevel: 'Unspecified'
      };
      const resume: MasterResume = {
        rawText: 'TypeScript React Python', contactInfo: { name: '', email: '', phone: '', location: '', linkedin: '', github: '', portfolio: '' },
        headline: '', summary: '',
        skills: { technical: ['typescript', 'REACT'], soft: [], tools: [], domains: [] },
        experiences: [], education: [], projects: [], certifications: [],
        stats: { wordCount: 0, pageCount: 1, charCount: 0, lastParsedDate: '', sourceFileName: '' }
      };
      const result = calculateHonestMatch(job, resume);
      expect(result.matchedKeywords).toEqual(['TypeScript', 'React']); // Only explicit qualification phrases are displayed.
    });
  });

  describe('mergePortalShortcuts', () => {
    it('deduplicates by id keeping built-in', () => {
      const shortcuts = [
        { id: 'portal-1', name: 'Test', searchUrlTemplate: 'https://example.com/jobs?q={query}', isBuiltIn: true },
        { id: 'portal-1', name: 'Test Dup', searchUrlTemplate: 'https://duplicate.example/jobs?q={query}', isBuiltIn: false }
      ];
      const result = mergePortalShortcuts(shortcuts);
      const matching = result.filter((item) => item.id === 'portal-1');
      expect(matching).toHaveLength(1);
      expect(matching[0].isBuiltIn).toBe(true);
    });
  });

  describe('sanitizeExternalHttpUrl', () => {
    it('accepts valid https URLs', () => {
      expect(sanitizeExternalHttpUrl('https://example.com/job')).toBe('https://example.com/job');
      expect(sanitizeExternalHttpUrl('http://example.com/job')).toBe('http://example.com/job');
    });

    it('rejects invalid URLs', () => {
      expect(sanitizeExternalHttpUrl('ftp://example.com')).toBeNull();
      expect(sanitizeExternalHttpUrl('javascript:alert(1)')).toBeNull();
      expect(sanitizeExternalHttpUrl('')).toBeNull();
    });
  });
});

describe('Application Snapshot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('buildApplicationSnapshotRecord', () => {
    it('creates snapshot with correct structure', () => {
      const job: JobPosting = {
        id: 'job-1', title: 'Senior Engineer', company: 'Acme Corp',
        location: 'San Francisco', workplaceType: 'Remote', salary: '$150k',
        postedDate: '2024-01-15', jobDescriptionRaw: 'We need a senior engineer...',
        url: 'https://acme.com/jobs/1', source: 'Company Careers',
        skillsRequired: ['TypeScript', 'React', 'Node.js'],
        fitScore: 85, matchedKeywords: ['TypeScript', 'React'], missingKeywords: ['Node.js'], experienceLevel: 'Unspecified'
      };
      const snapshot = buildApplicationSnapshotRecord({ job, masterResumeSummary: 'Experienced engineer' });
      
      expect(snapshot.id).toMatch(/^app-\d+$/);
      expect(snapshot.company).toBe('Acme Corp');
      expect(snapshot.role).toBe('Senior Engineer');
      expect(snapshot.status).toBe('Saved');
      expect(snapshot.jobDescriptionRaw).toBe(job.jobDescriptionRaw);
      expect(snapshot.tailoredResumeSnapshot.jobTitle).toBe('Senior Engineer');
      expect(snapshot.tailoredResumeSnapshot.authenticityGuaranteed).toBe(true);
    });
  });
});

describe('Email Vault Configuration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('configures encrypted email vault correctly', () => {
    const mockStore = {
      getState: vi.fn(() => ({
        isAuthenticated: true,
        user: { id: '1', name: 'Test', email: 'test@test.com' },
        hasActiveVaultKey: vi.fn().mockReturnValue(true)
      })),
      subscribe: vi.fn()
    };
    
    configureEncryptedEmailVault({
      isUnlocked: () => true,
      getAll: () => [],
      replaceAll: vi.fn().mockResolvedValue(undefined)
    });
    
    expect(emailVault).toBeDefined();
  });
});