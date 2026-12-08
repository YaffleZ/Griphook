'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Key,
  Search,
  Plus,
  Edit3,
  Trash2,
  Loader2,
  CheckCircle,
  XCircle,
  AlertTriangle,
  RefreshCw,
  ClipboardCopy,
  X,
  ShieldCheck,
  FileJson,
  ChevronDown,
  ChevronUp,
  LifeBuoy,
  ExternalLink
} from 'lucide-react';
import SecretCard from './SecretCard';
import AddSecretModal from './AddSecretModal';
import BatchEditModal from './BatchEditModal';
import DeleteConfirmModal from './DeleteConfirmModal';
import TroubleshootingGuide from './TroubleshootingGuide';
import type {
  KeyVaultInfo,
  SecretListItem,
  BatchResultItem,
  PermissionCheckResult
} from '@/types/griphook';

/**
 * Key Vault secrets editor — Tauri desktop app.
 *
 * The renderer never touches tokens. Every Azure call goes through
 * window.griphook (Rust backend), which mints per-vault tokens on demand.
 * Compared with the web version this component no longer carries:
 *   - accessToken prop / token-availability guards
 *   - debug panel + getIdentityInfo + exportSecrets (dead debug code)
 *   - duplicated error banners (now a single, consolidated block)
 *   - window.open() (desktop-safe: window.griphook.openExternal)
 */

interface KeyVaultSecret {
  id: string;
  name: string;
  value: string;
  contentType?: string;
  enabled: boolean;
  createdOn?: string;
  updatedOn?: string;
  expiresOn?: string;
  tags?: { [propertyName: string]: string };
}

interface KeyVaultEditorProps {
  keyVault: KeyVaultInfo;
}

/** Azure Portal blade for this vault (correct URL — the web version
 *  built a broken path from the resource ID). */
const portalBladeUrl = (vaultName: string) =>
  `https://portal.azure.com/#blade/Microsoft_Azure_KeyVaultV2/VaultMenuBlade/vaultName/${vaultName}`;

const TROUBLESHOOTING_URL =
  'https://learn.microsoft.com/en-us/azure/key-vault/general/troubleshoot';

export default function KeyVaultEditor({ keyVault }: KeyVaultEditorProps) {
  const [secrets, setSecrets] = useState<KeyVaultSecret[]>([]);
  const [secretValues, setSecretValues] = useState<{ [key: string]: string }>({});
  const [selectedSecrets, setSelectedSecrets] = useState<string[]>([]);
  const [editingSecret, setEditingSecret] = useState<string | null>(null);
  const [visibleValues, setVisibleValues] = useState<{ [key: string]: boolean }>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [showBatchEdit, setShowBatchEdit] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showTroubleshooting, setShowTroubleshooting] = useState(false);
  const [addSecretLoading, setAddSecretLoading] = useState(false);
  const [batchSaveLoading, setBatchSaveLoading] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState<{ current: number; total: number }>({
    current: 0,
    total: 0
  });
  const [isBatchLoading, setIsBatchLoading] = useState(false);
  const [valueLoading, setValueLoading] = useState<{ [key: string]: boolean }>({});
  const [secretsLoadTime, setSecretsLoadTime] = useState<number | null>(null);
  const [permissionCheck, setPermissionCheck] = useState<PermissionCheckResult | null>(null);

  const api = typeof window !== 'undefined' ? window.griphook : undefined;

  // Load secrets when the component mounts or vault changes
  useEffect(() => {
    loadSecrets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyVault]);

  // Filter secrets based on search term
  const filteredSecrets = searchTerm
    ? secrets.filter((secret) =>
        secret.name.toLowerCase().includes(searchTerm.toLowerCase())
      )
    : secrets;

  // Clear success message after 3 seconds
  useEffect(() => {
    if (successMessage) {
      const timer = setTimeout(() => setSuccessMessage(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [successMessage]);

  const openExternal = (url: string) => {
    api?.openExternal(url);
  };

  const checkPermissions = async (): Promise<boolean> => {
    if (!api) return false;
    try {
      const res = await api.checkPermissions(keyVault.url);
      if (!res.ok) throw new Error(res.error.message);
      setPermissionCheck(res.data);
      return res.data.hasAccess;
    } catch (err) {
      console.error('Permission check failed:', err);
      return false;
    }
  };

  // Load all secrets from the Key Vault
  const loadSecrets = async () => {
    if (!api) {
      setError('Griphook bridge unavailable — restart the desktop app.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setSecrets([]);
    setSecretValues({});
    setPermissionCheck(null);
    const started = Date.now();

    try {
      const res = await api.listSecrets(keyVault.url);
      if (!res.ok) {
        const status = res.error.statusCode;
        if (status === 403 || status === 401) {
          await checkPermissions();
          setError(
            'You do not have permission to access this Key Vault. Click "Show Troubleshooting Guide" below for help resolving permission issues.'
          );
          return;
        }
        throw new Error(res.error.message);
      }

      setSecrets(
        res.data.map((s) => ({
          id: s.id,
          name: s.name,
          value: '',
          contentType: s.contentType,
          enabled: s.enabled,
          createdOn: s.createdOn,
          updatedOn: s.updatedOn,
          expiresOn: s.expiresOn,
          tags: s.tags
        }))
      );
      setSecretsLoadTime(Date.now() - started);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load secrets');
    } finally {
      setLoading(false);
    }
  };

  // Load a single secret value (click-to-reveal)
  const loadSecretValue = async (name: string) => {
    if (!api) return;
    // Per-secret flag only: toggling the global `loading` here would blank
    // out the whole editor while a single value is being fetched.
    setValueLoading((prev) => ({ ...prev, [name]: true }));
    setError(null);

    try {
      const res = await api.getSecret(keyVault.url, name);
      if (!res.ok) {
        if (res.error.statusCode === 403 || res.error.statusCode === 401) {
          await checkPermissions();
          setError(
            `You do not have permission to read secret "${name}". Click "Show Troubleshooting Guide" for help.`
          );
          return;
        }
        throw new Error(res.error.message);
      }

      setSecretValues((prev) => ({ ...prev, [name]: res.data.value }));
      setSuccessMessage(`Secret "${name}" loaded successfully`);
    } catch (err) {
      console.error(`Failed to load secret ${name}:`, err);
      setError(err instanceof Error ? err.message : 'Failed to load secret value');
    } finally {
      setValueLoading((prev) => ({ ...prev, [name]: false }));
    }
  };

  // Batch load secret values for multiple selected secrets
  const batchLoadSecretValues = async (names: string[]) => {
    if (!api) return;
    setIsBatchLoading(true);
    setError(null);

    const existingValues = { ...secretValues };
    let newValues = 0;

    try {
      // Load in batches of 10 (main caps a single call at 50)
      const batchSize = 10;
      for (let i = 0; i < names.length; i += batchSize) {
        const batch = names.slice(i, i + batchSize);
        setLoadingProgress({ current: i, total: names.length });

        const res = await api.batchGetSecrets(keyVault.url, batch);
        if (!res.ok) {
          if (res.error.statusCode === 403 || res.error.statusCode === 401) {
            await checkPermissions();
            setError(
              'You do not have permission to read secrets in this Key Vault. Click "Show Troubleshooting Guide" for help.'
            );
            return;
          }
          throw new Error(res.error.message);
        }

        for (const item of res.data) {
          if (item.ok && item.value !== undefined && existingValues[item.name] !== item.value) {
            existingValues[item.name] = item.value;
            newValues++;
          }
        }

        setLoadingProgress({ current: Math.min(i + batchSize, names.length), total: names.length });
      }

      setSecretValues(existingValues);
      setLoadingProgress({ current: 0, total: 0 });

      if (newValues > 0) {
        setSuccessMessage(`Loaded ${newValues} secret value${newValues === 1 ? '' : 's'}`);
      }
    } catch (err) {
      console.error('Failed to batch load secrets:', err);
      setError(err instanceof Error ? err.message : 'Failed to load secret values');
    } finally {
      setIsBatchLoading(false);
      setLoadingProgress({ current: 0, total: 0 });
    }
  };

  // Batch edit works off loaded values: fetch anything not retrieved yet
  // before opening the modal, otherwise every secret seeds as an empty string.
  const openBatchEdit = async () => {
    const missing = secrets
      .filter((s) => secretValues[s.name] === undefined)
      .map((s) => s.name);
    if (missing.length > 0) {
      await batchLoadSecretValues(missing);
    }
    setShowBatchEdit(true);
  };

  // Add a new secret
  const addSecret = async (
    name: string,
    value: string,
    contentType?: string,
    tags?: { [key: string]: string }
  ) => {
    if (!api) return;
    setAddSecretLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const res = await api.createSecret(keyVault.url, name, value, contentType, tags);
      if (!res.ok) throw new Error(res.error.message);

      // The create response has no value (Azure never returns one) —
      // we already hold it locally.
      setSecrets((prev) => [
        ...prev,
        {
          id: res.data.id,
          name: res.data.name,
          value,
          contentType: res.data.contentType,
          enabled: res.data.enabled,
          createdOn: res.data.createdOn,
          updatedOn: res.data.updatedOn,
          expiresOn: res.data.expiresOn,
          tags: res.data.tags
        }
      ]);
      setSecretValues((prev) => ({ ...prev, [name]: value }));

      setShowAddModal(false);
      setSuccessMessage(`Secret "${name}" created successfully`);
    } catch (err) {
      console.error('Failed to add secret:', err);
      const errorMessage =
        err instanceof Error ? err.message : 'Failed to add secret. Please try again.';
      setError(errorMessage);
    } finally {
      setAddSecretLoading(false);
    }
  };

  // Update a single secret
  const updateSecret = async (name: string, value: string) => {
    if (!api) return;
    setBatchSaveLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const res = await api.updateSecret(keyVault.url, name, value);
      if (!res.ok) throw new Error(res.error.message);

      setSecretValues((prev) => ({ ...prev, [name]: value }));
      setSecrets((prev) =>
        prev.map((secret) =>
          secret.name === name ? { ...secret, value, updatedOn: new Date().toISOString() } : secret
        )
      );
      setEditingSecret(null);
      setSuccessMessage(`Secret "${name}" updated successfully`);
    } catch (err) {
      console.error('Failed to update secret:', err);
      const errorMessage =
        err instanceof Error ? err.message : 'Failed to update secret. Please try again.';
      setError(errorMessage);
    } finally {
      setBatchSaveLoading(false);
    }
  };

  // Delete selected secrets
  const deleteSecrets = async (names: string[]) => {
    if (!api) return;
    setDeleteLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      let successCount = 0;
      for (const name of names) {
        const res = await api.deleteSecret(keyVault.url, name);
        if (!res.ok) throw new Error(res.error.message);
        successCount++;
      }

      setSecrets((prev) => prev.filter((secret) => !names.includes(secret.name)));
      setSelectedSecrets((prev) => prev.filter((name) => !names.includes(name)));
      setShowDeleteConfirm(false);

      setSuccessMessage(
        successCount === 1
          ? 'Secret deleted successfully'
          : `${successCount} secrets deleted successfully`
      );
    } catch (err) {
      console.error('Failed to delete secrets:', err);
      const errorMessage =
        err instanceof Error ? err.message : 'Failed to delete secrets. Please try again.';
      setError(errorMessage);
    } finally {
      setDeleteLoading(false);
    }
  };

  // Batch save all changes
  const handleBatchSave = async (
    updates: Array<{ name: string; value: string }>,
    newSecrets: Array<{ name: string; value: string }>,
    deletedSecrets: Array<{ name: string }>
  ) => {
    setBatchSaveLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      let successCount = 0;
      let failCount = 0;

      // Update existing secrets
      for (const update of updates) {
        const res = await window.griphook!.updateSecret(keyVault.url, update.name, update.value);
        if (res.ok) {
          successCount++;
          setSecretValues((prev) => ({ ...prev, [update.name]: update.value }));
          setSecrets((prev) =>
            prev.map((secret) =>
              secret.name === update.name
                ? { ...secret, value: update.value, updatedOn: new Date().toISOString() }
                : secret
            )
          );
        } else {
          failCount++;
        }
      }

      // Create new secrets
      for (const newSecret of newSecrets) {
        const res = await window.griphook!.createSecret(keyVault.url, newSecret.name, newSecret.value);
        if (res.ok) {
          successCount++;
          setSecrets((prev) => [
            ...prev,
            {
              id: res.data.id,
              name: res.data.name,
              value: newSecret.value,
              contentType: res.data.contentType,
              enabled: res.data.enabled,
              createdOn: res.data.createdOn,
              updatedOn: res.data.updatedOn,
              expiresOn: res.data.expiresOn,
              tags: res.data.tags
            }
          ]);
          setSecretValues((prev) => ({ ...prev, [newSecret.name]: newSecret.value }));
        } else {
          failCount++;
        }
      }

      // Delete secrets
      for (const deleted of deletedSecrets) {
        const res = await window.griphook!.deleteSecret(keyVault.url, deleted.name);
        if (res.ok) {
          successCount++;
          setSecrets((prev) => prev.filter((secret) => secret.name !== deleted.name));
        } else {
          failCount++;
        }
      }

      setShowBatchEdit(false);

      if (failCount === 0) {
        setSuccessMessage(`All ${successCount} change(s) saved successfully`);
      } else {
        setError(`Saved ${successCount} changes, ${failCount} failed. Check the details and try again.`);
      }
    } catch (err) {
      console.error('Batch save failed:', err);
      const errorMessage = err instanceof Error ? err.message : 'Batch save failed. Please try again.';
      setError(errorMessage);
    } finally {
      setBatchSaveLoading(false);
    }
  };

  // Toggle secret selection
  const toggleSecretSelection = (name: string) => {
    setSelectedSecrets((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]
    );
  };

  // Select/deselect all
  const toggleSelectAll = () => {
    if (selectedSecrets.length === filteredSecrets.length) {
      setSelectedSecrets([]);
    } else {
      setSelectedSecrets(filteredSecrets.map((s) => s.name));
    }
  };

  // Toggle value visibility
  const toggleValueVisibility = useCallback((name: string) => {
    setVisibleValues((prev) => ({ ...prev, [name]: !prev[name] }));
  }, []);

  // Start editing a secret
  const startEditing = (name: string) => {
    setEditingSecret(name);
    setVisibleValues((prev) => ({ ...prev, [name]: true }));
  };

  // Cancel editing
  const cancelEditing = (name: string) => {
    setEditingSecret(null);
    // Revert to stored value
    setSecretValues((prev) => ({ ...prev, [name]: prev[name] || '' }));
  };

  // Copy secret value
  const copySecretValue = async (name: string) => {
    const value = secretValues[name];
    if (!value) return;

    try {
      await navigator.clipboard.writeText(value);
      setSuccessMessage(`Copied "${name}" to clipboard`);
    } catch (err) {
      console.error('Failed to copy to clipboard:', err);
      setError('Failed to copy to clipboard');
    }
  };

  // Render loading state
  if (loading && !error) {
    return (
      <div className="flex items-center justify-center h-64">
        {isBatchLoading ? (
          <div className="w-full max-w-md">
            <div className="flex items-center space-x-3">
              <Loader2 className="h-8 w-8 text-blue-600 dark:text-blue-400 animate-spin" />
              <div className="flex-1">
                <div className="flex justify-between text-sm text-gray-600 dark:text-zinc-400 mb-2">
                  <span>Loading secret values…</span>
                  <span>
                    {loadingProgress.current}/{loadingProgress.total}
                  </span>
                </div>
                <div className="w-full bg-gray-200 dark:bg-zinc-700 rounded-full h-2">
                  <div
                    className="bg-blue-600 h-2 rounded-full transition-all duration-300"
                    style={{
                      width: `${loadingProgress.total > 0 ? (loadingProgress.current / loadingProgress.total) * 100 : 0}%`
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="text-center">
            <Loader2 className="h-12 w-12 text-blue-600 dark:text-blue-400 animate-spin mx-auto mb-4" />
            <p className="text-gray-600 dark:text-zinc-400">Loading secrets from {keyVault.name}…</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="p-2 bg-blue-100 dark:bg-blue-900/40 rounded-lg">
            <Key className="h-6 w-6 text-blue-600 dark:text-blue-400" />
          </div>
          <div>
            <h2 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">{keyVault.name}</h2>
            <p className="text-sm text-gray-500 dark:text-zinc-400">
              {secrets.length} secret{secrets.length !== 1 ? 's' : ''}
              {secretsLoadTime !== null && secretsLoadTime > 0 ? ` • loaded in ${(secretsLoadTime / 1000).toFixed(1)}s` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          <button
            onClick={openBatchEdit}
            disabled={!secrets.length || isBatchLoading}
            className="inline-flex items-center px-4 py-2 border border-gray-300 dark:border-zinc-600 shadow-sm text-sm leading-4 font-medium rounded-md text-gray-700 dark:text-zinc-300 bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800 focus:outline-none focus:ring-2 focus:ring-offset-2 dark:focus:ring-offset-zinc-900 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
            title="Batch edit secrets in JSON format"
          >
            <FileJson className="h-4 w-4 mr-2" />
            Batch Edit
          </button>
          <button
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center px-4 py-2 border border-transparent shadow-sm text-sm leading-4 font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 dark:focus:ring-offset-zinc-900 focus:ring-blue-500"
          >
            <Plus className="h-4 w-4 mr-2" />
            Add Secret
          </button>
          <button
            onClick={() => setShowDeleteConfirm(true)}
            disabled={selectedSecrets.length === 0}
            className="inline-flex items-center px-4 py-2 border border-transparent shadow-sm text-sm leading-4 font-medium rounded-md text-white bg-red-600 hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-offset-2 dark:focus:ring-offset-zinc-900 focus:ring-red-500 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Trash2 className="h-4 w-4 mr-2" />
            Delete
          </button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white dark:bg-zinc-900 border rounded-lg p-4 space-y-4">
        {/* Search */}
        <div className="relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400 dark:text-zinc-500" />
          <input
            type="text"
            placeholder="Search secrets by name..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border border-gray-300 dark:border-zinc-600 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
          />
        </div>

        {/* Selection & bulk actions */}
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-4">
            <label className="flex items-center space-x-2 text-sm text-gray-700 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={selectedSecrets.length === filteredSecrets.length && filteredSecrets.length > 0}
                onChange={toggleSelectAll}
                className="rounded border-gray-300 dark:border-zinc-600 text-blue-600 dark:text-blue-400 focus:ring-blue-500"
              />
              <span>
                Select all ({filteredSecrets.length})
              </span>
            </label>
            {selectedSecrets.length > 0 && (
              <span className="text-sm text-gray-500 dark:text-zinc-400">
                {selectedSecrets.length} selected
              </span>
            )}
          </div>

          {selectedSecrets.length > 0 && (
            <div className="flex items-center space-x-2">
              <button
                onClick={() => batchLoadSecretValues(selectedSecrets)}
                disabled={isBatchLoading}
                className="inline-flex items-center px-3 py-1.5 border border-blue-300 dark:border-blue-700 text-blue-600 dark:text-blue-400 text-sm font-medium rounded-md hover:bg-blue-50 dark:hover:bg-blue-950/40 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ChevronDown className="h-4 w-4 mr-1" />
                Load Values
              </button>
            </div>
          )}
        </div>

        {/* Batch loading progress */}
        {isBatchLoading && (
          <div className="pt-2">
            <div className="flex items-center justify-between text-xs text-gray-500 dark:text-zinc-400 mb-1">
              <span>
                Loading {loadingProgress.current} of {loadingProgress.total} secrets…
              </span>
              <span>
                {Math.round((loadingProgress.current / Math.max(loadingProgress.total, 1)) * 100)}%
              </span>
            </div>
            <div className="w-full bg-gray-200 dark:bg-zinc-700 rounded-full h-1.5">
              <div
                className="bg-blue-600 h-1.5 rounded-full transition-all duration-300"
                style={{
                  width: `${(loadingProgress.current / Math.max(loadingProgress.total, 1)) * 100}%`
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Success message */}
      {successMessage && (
        <div className="bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-800/70 rounded-lg p-4 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <CheckCircle className="h-5 w-5 text-green-500" />
            <span className="text-sm text-green-700 dark:text-green-300">{successMessage}</span>
          </div>
          <button onClick={() => setSuccessMessage(null)} className="text-green-500 hover:text-green-700 dark:hover:text-green-200 dark:text-green-300">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Error display — single consolidated block (the web version rendered
          two overlapping banners for the same error). */}
      {error && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded-lg p-6">
          <div className="flex items-start">
            <XCircle className="h-6 w-6 text-red-500 mr-3 flex-shrink-0 mt-0.5" />
            <div className="flex-1">
              <h3 className="text-lg font-semibold text-red-800 dark:text-red-300 mb-2">
                {permissionCheck?.hasAccess
                  ? 'Error Loading Secrets'
                  : 'Permission Required to Access Key Vault'}
              </h3>
              <p className="text-red-700 dark:text-red-300 mb-4">{error}</p>

              {/* Permission guidance (structured result from the Rust backend) */}
              {permissionCheck && !permissionCheck.hasAccess && permissionCheck.guidance && (
                <div className="bg-white dark:bg-zinc-900 rounded-lg p-4 mb-4 border border-red-100 dark:border-red-900/60">
                  <div className="flex items-center mb-3">
                    <ShieldCheck className="h-5 w-5 text-red-500 mr-2" />
                    <h4 className="text-sm font-semibold text-gray-900 dark:text-zinc-100">
                      {permissionCheck.guidance.issue}
                    </h4>
                  </div>

                  <div className="text-sm text-gray-700 dark:text-zinc-300 space-y-3">
                    <p>{permissionCheck.guidance.description}</p>

                    {permissionCheck.guidance.causes && permissionCheck.guidance.causes.length > 0 && (
                      <div>
                        <p className="font-medium mb-1">Possible causes:</p>
                        <ul className="list-disc list-inside space-y-1 text-gray-600 dark:text-zinc-400">
                          {permissionCheck.guidance.causes.map((cause, i) => (
                            <li key={i}>{cause}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {permissionCheck.guidance.solutions && permissionCheck.guidance.solutions.length > 0 && (
                      <div>
                        <p className="font-medium mb-1">How to fix it:</p>
                        <ol className="list-decimal list-inside space-y-2 text-gray-600 dark:text-zinc-400">
                          {permissionCheck.guidance.solutions.map((solution, i) => (
                            <li key={i}>
                              <span className="font-medium text-gray-800 dark:text-zinc-200">{solution.title}.</span>{' '}
                              {solution.action}
                              {solution.azurePortalUrl && (
                                <button
                                  onClick={() => openExternal(solution.azurePortalUrl!)}
                                  className="ml-2 inline-flex items-center text-blue-600 dark:text-blue-400 hover:underline"
                                >
                                  Open in Portal
                                  <ExternalLink className="h-3 w-3 ml-1" />
                                </button>
                              )}
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Action buttons */}
              <div className="flex items-center space-x-3 mt-4">
                <button
                  onClick={loadSecrets}
                  className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white bg-red-600 hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-offset-2 dark:focus:ring-offset-zinc-900 focus:ring-red-500"
                >
                  <RefreshCw className="h-4 w-4 mr-2" />
                  Try Again
                </button>
                <button
                  onClick={() => setShowTroubleshooting(true)}
                  className="inline-flex items-center px-4 py-2 border border-red-300 dark:border-red-700 text-sm font-medium rounded-md text-red-700 dark:text-red-300 bg-white dark:bg-zinc-900 hover:bg-red-50 dark:hover:bg-red-950/40 focus:outline-none focus:ring-2 focus:ring-offset-2 dark:focus:ring-offset-zinc-900 focus:ring-red-500"
                >
                  <LifeBuoy className="h-4 w-4 mr-2" />
                  Show Troubleshooting Guide
                </button>
                <button
                  onClick={() => openExternal(portalBladeUrl(keyVault.name))}
                  className="inline-flex items-center px-4 py-2 border border-gray-300 dark:border-zinc-600 text-sm font-medium rounded-md text-gray-700 dark:text-zinc-300 bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800 focus:outline-none focus:ring-2 focus:ring-offset-2 dark:focus:ring-offset-zinc-900 focus:ring-blue-500"
                >
                  <ExternalLink className="h-4 w-4 mr-2" />
                  Open in Azure Portal
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Empty state */}
      {secrets.length === 0 && !error && (
        <div className="text-center py-16 bg-white dark:bg-zinc-900 border rounded-lg">
          <div className="flex justify-center mb-4">
            <div className="p-4 bg-gray-100 dark:bg-zinc-800 rounded-full">
              <Key className="h-12 w-12 text-gray-400 dark:text-zinc-500" />
            </div>
          </div>
          <h3 className="text-lg font-medium text-gray-900 dark:text-zinc-100 mb-2">No Secrets Found</h3>
          <p className="text-gray-500 dark:text-zinc-400 mb-6">This Key Vault doesn&apos;t contain any secrets yet.</p>
          <button
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 dark:focus:ring-offset-zinc-900 focus:ring-blue-500"
          >
            <Plus className="h-4 w-4 mr-2" />
            Add Your First Secret
          </button>
        </div>
      )}

      {/* No search results */}
      {secrets.length > 0 && filteredSecrets.length === 0 && (
        <div className="text-center py-12 bg-white dark:bg-zinc-900 border rounded-lg">
          <p className="text-gray-500 dark:text-zinc-400">No secrets match &quot;{searchTerm}&quot;</p>
        </div>
      )}

      {/* Secrets grid */}
      {filteredSecrets.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredSecrets.map((secret) => (
            <SecretCard
              key={secret.name}
              secret={secret}
              isSelected={selectedSecrets.includes(secret.name)}
              isEditing={editingSecret === secret.name}
              isVisible={visibleValues[secret.name] || false}
              value={secretValues[secret.name] || ''}
              isLoading={!!valueLoading[secret.name]}
              onSelect={() => toggleSecretSelection(secret.name)}
              onEdit={() => startEditing(secret.name)}
              onSave={(value) => updateSecret(secret.name, value)}
              onCancel={() => cancelEditing(secret.name)}
              onToggleVisibility={() => {
                const newValue = !(visibleValues[secret.name] || false);
                setVisibleValues((prev) => ({ ...prev, [secret.name]: newValue }));
                // Fetch on first reveal only; skip while a fetch is in flight.
                if (
                  newValue &&
                  secretValues[secret.name] === undefined &&
                  !valueLoading[secret.name]
                ) {
                  loadSecretValue(secret.name);
                }
              }}
              onValueChange={() => {}}
            />
          ))}
        </div>
      )}

      {/* Footer hints */}
      <div className="bg-white dark:bg-zinc-900 border rounded-lg p-4">
        <div className="flex items-start space-x-2 text-sm text-gray-600 dark:text-zinc-400">
          <AlertTriangle className="h-4 w-4 text-blue-500 dark:text-blue-400 mt-0.5 flex-shrink-0" />
          <div>
            <p className="font-medium text-gray-700 dark:text-zinc-300 mb-1">Tips:</p>
            <ul className="list-disc list-inside space-y-1 text-gray-600 dark:text-zinc-400">
              <li>Click the eye icon to reveal a secret value</li>
              <li>Use Batch Edit to modify multiple secrets at once in JSON format</li>
              <li>Secret values are encrypted at rest and in transit by Azure</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Modals */}
      <AddSecretModal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        onAdd={addSecret}
        loading={addSecretLoading}
      />

      <BatchEditModal
        isOpen={showBatchEdit}
        onClose={() => setShowBatchEdit(false)}
        secrets={secrets}
        secretValues={secretValues}
        onSave={handleBatchSave}
        loading={batchSaveLoading}
      />

      <DeleteConfirmModal
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={() => deleteSecrets(selectedSecrets)}
        secretCount={selectedSecrets.length}
        loading={deleteLoading}
      />

      {showTroubleshooting && (
        <TroubleshootingGuide
          isOpen={showTroubleshooting}
          onClose={() => setShowTroubleshooting(false)}
        />
      )}
    </div>
  );
}
