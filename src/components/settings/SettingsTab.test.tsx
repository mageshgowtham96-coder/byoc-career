import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsTab } from './SettingsTab';

const { getAvailableGeminiModels, formatGeminiError, syncVaultFromStoreNow, setGeminiApiKey, setIsLiveApiMode, addToast } = vi.hoisted(() => ({
  getAvailableGeminiModels: vi.fn(),
  formatGeminiError: vi.fn((error: unknown) => error instanceof Error ? error.message : 'Connection failed'),
  syncVaultFromStoreNow: vi.fn(),
  setGeminiApiKey: vi.fn(),
  setIsLiveApiMode: vi.fn(),
  addToast: vi.fn()
}));

vi.mock('../../i18n/indianLanguages', () => ({ useIndianLanguage: () => ({ t: (value: string) => value }) }));
vi.mock('../../store/useWizardStore', () => ({
  useWizardStore: Object.assign(
    vi.fn(() => ({
      geminiApiKey: '',
      setGeminiApiKey,
      setIsLiveApiMode,
      user: null,
      emailInteractions: [],
      runEmailSync: vi.fn(),
      isEmailSyncing: false,
      lastEmailSyncDate: null,
      settingsFocusSection: null,
      setSettingsFocusSection: vi.fn(),
      signOut: vi.fn(),
      addToast
    })),
    { getState: vi.fn(() => ({ user: null, masterResume: null, jobs: [], applications: [] })) }
  ),
  syncVaultFromStoreNow
}));
vi.mock('../../utils/cryptoVault', () => ({
  VAULT_STORAGE_KEY: 'vault-key',
  lockVaultSession: vi.fn(),
  readStoredVaultEnvelope: vi.fn()
}));
vi.mock('../../utils/vaultMigration', () => ({ WORKSPACE_STORE_KEY: 'workspace-key' }));
vi.mock('../../services/emailSyncService', () => ({ emailVault: { clear: vi.fn() } }));
vi.mock('../../utils/storagePersistence', () => ({ safeRemoveItem: vi.fn() }));
vi.mock('../../services/geminiService', () => ({ getAvailableGeminiModels, formatGeminiError }));

describe('SettingsTab Test Connection', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.clearAllMocks();
    getAvailableGeminiModels.mockResolvedValue(['gemini-3.8-flash']);
    syncVaultFromStoreNow.mockResolvedValue(true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<SettingsTab />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('calls the shared Gemini connection validator with the entered API key', async () => {
    const keyInput = container.querySelector<HTMLInputElement>('#settings-gemini-key');
    const testButton = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent?.trim() === 'Test Connection');
    expect(keyInput).not.toBeNull();
    expect(testButton).not.toBeNull();

    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      valueSetter?.call(keyInput, 'test-api-key');
      keyInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      testButton!.click();
    });

    expect(getAvailableGeminiModels).toHaveBeenCalledWith('test-api-key');
    expect(getAvailableGeminiModels).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Verified & Saved — connection verified (1 model reachable)');
  });
});
