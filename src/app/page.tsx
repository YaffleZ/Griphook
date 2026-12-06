'use client';

import { useState, useEffect } from 'react';
import { Key, Shield, ExternalLink, ChevronRight, Search, Loader2 } from 'lucide-react';
import KeyVaultEditor from '@/components/KeyVaultEditor';
import type { KeyVaultInfo, Subscription } from '@/types/griphook';

/**
 * Main page — Tauri desktop app.
 *
 * All Azure auth and API traffic happens in the Rust backend (window.griphook bridge).
 * This component is pure UI state: no tokens, no fetch, no localStorage
 * auth data. The previous web-era machinery (PKCE in browser, encrypted
 * token storage, fake progress bars, vault-list caching) is gone.
 */

export default function Home() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [keyVaults, setKeyVaults] = useState<KeyVaultInfo[]>([]);
  const [filteredKeyVaults, setFilteredKeyVaults] = useState<KeyVaultInfo[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedKeyVault, setSelectedKeyVault] = useState<KeyVaultInfo | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [selectedSubscriptions, setSelectedSubscriptions] = useState<string[]>([]);
  const [showSubscriptionSelection, setShowSubscriptionSelection] = useState(false);
  const [isReady, setIsReady] = useState(false);

  const api = typeof window !== 'undefined' ? window.griphook : undefined;

  // Restore the persisted session from the Rust backend on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!api) {
        // Running outside the desktop app (plain browser during `next dev`).
        setAuthError(
          'Griphook runs inside its desktop app. Launch the Griphook desktop app — the browser UI cannot sign in.'
        );
        setIsReady(true);
        return;
      }
      try {
        const res = await api.getSession();
        if (cancelled) return;
        if (res.ok && res.data) {
          const subs = res.data.subscriptions;
          setSubscriptions(subs);
          setSelectedSubscriptions(subs.map((s) => s.name || s.id).filter(Boolean));
          setIsAuthenticated(true);
          setShowSubscriptionSelection(true);
        }
      } catch (error) {
        if (!cancelled) {
          setAuthError(error instanceof Error ? error.message : 'Failed to restore session');
        }
      } finally {
        if (!cancelled) setIsReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  // Filter Key Vaults based on search term
  useEffect(() => {
    if (!searchTerm.trim()) {
      setFilteredKeyVaults(keyVaults);
    } else {
      const filtered = keyVaults.filter(
        (vault) =>
          vault.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
          vault.resourceGroup.toLowerCase().includes(searchTerm.toLowerCase()) ||
          vault.subscription.toLowerCase().includes(searchTerm.toLowerCase()) ||
          vault.location.toLowerCase().includes(searchTerm.toLowerCase())
      );
      setFilteredKeyVaults(filtered);
    }
  }, [keyVaults, searchTerm]);

  const signIn = async () => {
    if (!api) return;
    setAuthError(null);
    setIsLoading(true);
    setStatusMessage('Complete the Microsoft sign-in in the browser window that opens…');
    try {
      const res = await api.signIn();
      if (!res.ok) throw new Error(res.error.message);
      const subs = res.data.subscriptions;
      setSubscriptions(subs);
      setSelectedSubscriptions(subs.map((s) => s.name || s.id).filter(Boolean));
      setIsAuthenticated(true);
      setShowSubscriptionSelection(true);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Sign-in failed');
    } finally {
      setIsLoading(false);
      setStatusMessage(null);
    }
  };

  const signOut = async () => {
    if (api) {
      try {
        await api.signOut();
      } catch {
        // Local state is cleared regardless — a main-side failure here is
        // not worth blocking the UI reset.
      }
    }
    setSubscriptions([]);
    setSelectedSubscriptions([]);
    setKeyVaults([]);
    setFilteredKeyVaults([]);
    setSearchTerm('');
    setSelectedKeyVault(null);
    setIsAuthenticated(false);
    setShowSubscriptionSelection(false);
    setAuthError(null);
    setIsLoading(false);
    setStatusMessage(null);
  };

  const selectKeyVault = (vault: KeyVaultInfo) => {
    // No token juggling here — the Rust backend mints per-vault tokens on
    // demand for every secret operation.
    setSelectedKeyVault(vault);
  };

  const handleSubscriptionSelection = async () => {
    setShowSubscriptionSelection(false);
    setIsAuthenticated(true);
    if (selectedSubscriptions.length === 0) return;

    if (!api) return;
    setIsLoading(true);
    setStatusMessage(
      `Loading Key Vaults from ${selectedSubscriptions.length} subscription${
        selectedSubscriptions.length !== 1 ? 's' : ''
      }…`
    );
    setAuthError(null);
    try {
      const ids = selectedSubscriptions
        .map((name) => subscriptions.find((s) => s.name === name || s.id === name)?.id)
        .filter((id): id is string => !!id);
      const res = await api.loadKeyVaults(ids);
      if (!res.ok) throw new Error(res.error.message);
      setKeyVaults(res.data);
      setFilteredKeyVaults(res.data);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Failed to load Key Vaults');
    } finally {
      setIsLoading(false);
      setStatusMessage(null);
    }
  };

  const toggleSubscription = (subscriptionName: string) => {
    setSelectedSubscriptions((prev) =>
      prev.includes(subscriptionName)
        ? prev.filter((name) => name !== subscriptionName)
        : [...prev, subscriptionName]
    );
  };

  const selectAllSubscriptions = () => {
    setSelectedSubscriptions(subscriptions.map((s) => s.name || s.id).filter(Boolean));
  };

  const clearSubscriptionSelection = () => setSelectedSubscriptions([]);

  // Inline spinner + honest status message (replaces the old fake percent
  // progress bars that animated regardless of actual progress).
  const Spinner = ({ message }: { message?: string }) => (
    <div className="text-center py-12">
      <Loader2 className="h-12 w-12 text-blue-600 dark:text-blue-400 animate-spin mx-auto mb-4" />
      <p className="text-gray-600 dark:text-zinc-400">{message || 'Working…'}</p>
    </div>
  );

  // --- View: subscription selection -------------------------------------------
  if (showSubscriptionSelection) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 dark:from-zinc-950 to-indigo-100 dark:to-zinc-900">
        <header className="bg-white dark:bg-zinc-900 shadow-sm border-b">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex justify-between items-center py-6">
              <div className="flex items-center">
                <Key className="h-8 w-8 text-blue-600 dark:text-blue-400 mr-3" />
                <h1 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">
                  Azure Key Vault Advanced Editor
                </h1>
              </div>
              <button
                onClick={signOut}
                className="text-gray-600 dark:text-zinc-400 hover:text-gray-800 dark:hover:text-zinc-200 text-sm font-medium"
              >
                Sign Out
              </button>
            </div>
          </div>
        </header>

        <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          {isLoading ? (
            <Spinner message={statusMessage || 'Loading…'} />
          ) : (
            <>
              <div className="text-center mb-8">
                <div className="flex justify-center mb-6">
                  <div className="bg-blue-100 dark:bg-blue-900/40 p-4 rounded-full">
                    <Shield className="h-12 w-12 text-blue-600 dark:text-blue-400" />
                  </div>
                </div>
                <h2 className="text-3xl font-bold text-gray-900 dark:text-zinc-100 mb-4">Select Subscriptions</h2>
                <p className="text-lg text-gray-600 dark:text-zinc-400 mb-8">
                  You have access to {subscriptions.length} subscriptions. Select the ones you
                  want to view Key Vaults from.
                </p>
              </div>

              {authError && (
                <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded-lg p-4 mb-6">
                  <p className="text-sm text-red-700 dark:text-red-300">{authError}</p>
                </div>
              )}

              <div className="bg-white dark:bg-zinc-900 rounded-lg shadow-sm border p-6 mb-6">
                <div className="flex justify-between items-center mb-4">
                  <h3 className="text-lg font-medium text-gray-900 dark:text-zinc-100">Your Azure Subscriptions</h3>
                  <div className="space-x-2">
                    <button
                      onClick={selectAllSubscriptions}
                      className="text-sm text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300"
                    >
                      Select All
                    </button>
                    <button
                      onClick={clearSubscriptionSelection}
                      className="text-sm text-gray-600 dark:text-zinc-400 hover:text-gray-800 dark:hover:text-zinc-200"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="space-y-3 max-h-96 overflow-y-auto">
                  {[...subscriptions]
                    .sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id))
                    .map((subscription) => {
                      const label = subscription.name || subscription.id;
                      return (
                        <div
                          key={subscription.id || subscription.name}
                          className={`flex items-center p-4 rounded-lg border cursor-pointer transition-colors ${
                            selectedSubscriptions.includes(label)
                              ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800'
                              : 'bg-gray-50 dark:bg-zinc-800/60 border-gray-200 dark:border-zinc-700 hover:bg-gray-100 dark:hover:bg-zinc-700'
                          }`}
                          onClick={() => toggleSubscription(label)}
                        >
                          <input
                            type="checkbox"
                            checked={selectedSubscriptions.includes(label)}
                            onChange={() => toggleSubscription(label)}
                            className="h-4 w-4 text-blue-600 dark:text-blue-400 rounded focus:ring-blue-500"
                          />
                          <div className="ml-3 flex-1">
                            <div className="text-sm font-medium text-gray-900 dark:text-zinc-100">{label}</div>
                            {subscription.id && subscription.name !== subscription.id && (
                              <div className="text-xs text-gray-500 dark:text-zinc-400">{subscription.id}</div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>

                <div className="mt-6 flex justify-end">
                  <button
                    onClick={handleSubscriptionSelection}
                    disabled={selectedSubscriptions.length === 0}
                    className={`px-6 py-2 rounded-md text-sm font-medium ${
                      selectedSubscriptions.length === 0
                        ? 'bg-gray-300 dark:bg-zinc-700 text-gray-500 dark:text-zinc-400 cursor-not-allowed'
                        : 'bg-blue-600 text-white hover:bg-blue-700'
                    }`}
                  >
                    Continue with {selectedSubscriptions.length} subscription
                    {selectedSubscriptions.length !== 1 ? 's' : ''}
                  </button>
                </div>
              </div>

              <div className="text-center text-sm text-gray-500 dark:text-zinc-400">
                <p>You can change your subscription selection later by reopening this screen.</p>
              </div>
            </>
          )}
        </main>
      </div>
    );
  }

  // --- View: vault selected → editor ------------------------------------------
  if (selectedKeyVault) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-zinc-800/60">
        <header className="bg-white dark:bg-zinc-900 shadow-sm border-b">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex justify-between items-center py-6">
              <div className="flex items-center">
                <button
                  onClick={() => setSelectedKeyVault(null)}
                  className="text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 mr-4"
                >
                  ← Back to Key Vaults
                </button>
                <Key className="h-6 w-6 text-blue-600 dark:text-blue-400 mr-3" />
                <div>
                  <h1 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">{selectedKeyVault.name}</h1>
                  <p className="text-sm text-gray-500 dark:text-zinc-400">
                    {selectedKeyVault.resourceGroup} • {selectedKeyVault.subscription}
                  </p>
                </div>
              </div>
              <button
                onClick={signOut}
                className="text-gray-600 dark:text-zinc-400 hover:text-gray-800 dark:hover:text-zinc-200 text-sm"
              >
                Sign Out
              </button>
            </div>
          </div>
        </header>

        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <KeyVaultEditor keyVault={selectedKeyVault} />
        </main>
      </div>
    );
  }

  // --- View: authenticated, choose a vault -------------------------------------
  if (isAuthenticated && !selectedKeyVault) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 dark:from-zinc-950 to-indigo-100 dark:to-zinc-900">
        <header className="bg-white dark:bg-zinc-900 shadow-sm border-b">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex justify-between items-center py-6">
              <div className="flex items-center">
                <Key className="h-8 w-8 text-blue-600 dark:text-blue-400 mr-3" />
                <h1 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">
                  Azure Key Vault Advanced Editor
                </h1>
              </div>
              <button
                onClick={signOut}
                className="text-gray-600 dark:text-zinc-400 hover:text-gray-800 dark:hover:text-zinc-200 text-sm font-medium"
              >
                Sign Out
              </button>
            </div>
          </div>
        </header>

        <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="text-center mb-8">
            <div className="flex justify-center mb-6">
              <div className="bg-green-100 dark:bg-green-900/40 p-4 rounded-full">
                <Shield className="h-12 w-12 text-green-600 dark:text-green-400" />
              </div>
            </div>
            <h2 className="text-3xl font-bold text-gray-900 dark:text-zinc-100 mb-4">Select a Key Vault</h2>
            <p className="text-lg text-gray-600 dark:text-zinc-400 mb-4">
              Choose a Key Vault below to view and manage secrets.
            </p>

            {selectedSubscriptions.length > 0 && selectedSubscriptions.length < subscriptions.length && (
              <p className="text-sm text-gray-500 dark:text-zinc-400 mb-4">
                Showing Key Vaults from {selectedSubscriptions.length} of {subscriptions.length}{' '}
                subscriptions.{' '}
                <button
                  onClick={() => setShowSubscriptionSelection(true)}
                  className="text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 ml-1"
                >
                  Change selection
                </button>
              </p>
            )}

            {authError && (
              <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded-lg p-4 mb-6 max-w-lg mx-auto">
                <p className="text-sm text-red-700 dark:text-red-300">{authError}</p>
              </div>
            )}

            {/* Search Box */}
            <div className="max-w-md mx-auto mb-6">
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <Search className="h-5 w-5 text-gray-400 dark:text-zinc-500" />
                </div>
                <input
                  type="text"
                  placeholder="Search Key Vaults..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="block w-full pl-10 pr-3 py-2 border border-gray-300 dark:border-zinc-600 rounded-md leading-5 bg-white dark:bg-zinc-900 placeholder-gray-500 dark:placeholder-zinc-400 focus:outline-none focus:placeholder-gray-400 dark:focus:placeholder-zinc-400 focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          {isLoading ? (
            <Spinner message={statusMessage || 'Working…'} />
          ) : (
            <div className="space-y-4">
              {searchTerm && (
                <div className="text-center text-sm text-gray-600 dark:text-zinc-400 mb-4">
                  {filteredKeyVaults.length === 0
                    ? `No Key Vaults found matching "${searchTerm}"`
                    : `Found ${filteredKeyVaults.length} Key Vault${
                        filteredKeyVaults.length === 1 ? '' : 's'
                      } matching "${searchTerm}"`}
                </div>
              )}

              {filteredKeyVaults.map((vault) => (
                <div
                  key={vault.id}
                  onClick={() => selectKeyVault(vault)}
                  className="bg-white dark:bg-zinc-900 rounded-lg border shadow-sm hover:shadow-md hover:border-blue-300 dark:hover:border-blue-700 cursor-pointer transition-all p-6"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center">
                      <div className="bg-blue-100 dark:bg-blue-900/40 p-3 rounded-lg mr-4">
                        <Key className="h-6 w-6 text-blue-600 dark:text-blue-400" />
                      </div>
                      <div>
                        <h3 className="text-lg font-semibold text-gray-900 dark:text-zinc-100">{vault.name}</h3>
                        <p className="text-sm text-gray-600 dark:text-zinc-400">
                          {vault.resourceGroup} • {vault.location}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-zinc-400 mt-1">{vault.subscription}</p>
                      </div>
                    </div>
                    <ChevronRight className="h-5 w-5 text-gray-400 dark:text-zinc-500" />
                  </div>
                </div>
              ))}

              {keyVaults.length === 0 && (
                <div className="text-center py-12 text-gray-600 dark:text-zinc-400">
                  No Key Vaults found for your subscriptions.
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    );
  }

  // --- View: login -------------------------------------------------------------
  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 dark:from-zinc-950 to-indigo-100 dark:to-zinc-900">
      <header className="bg-white dark:bg-zinc-900 shadow-sm border-b">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-6">
            <div className="flex items-center">
              <Key className="h-8 w-8 text-blue-600 dark:text-blue-400 mr-3" />
              <h1 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">
                Azure Key Vault Advanced Editor
              </h1>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="text-center">
          <div className="flex justify-center mb-8">
            <div className="bg-blue-100 dark:bg-blue-900/40 p-6 rounded-full">
              <Shield className="h-16 w-16 text-blue-600 dark:text-blue-400" />
            </div>
          </div>

          <h2 className="text-4xl font-bold text-gray-900 dark:text-zinc-100 mb-6">
            Secure Azure Key Vault Management
          </h2>

          <p className="text-xl text-gray-600 dark:text-zinc-400 mb-12 max-w-lg mx-auto">
            Advanced secret management with batch operations, secure editing, and comprehensive
            audit trails — right from your desktop.
          </p>

          {authError && (
            <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 rounded-lg p-4 mb-8 max-w-lg mx-auto">
              <div className="flex items-start">
                <div className="flex-shrink-0">
                  <svg className="h-5 w-5 text-red-400" viewBox="0 0 20 20" fill="currentColor">
                    <path
                      fillRule="evenodd"
                      d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
                      clipRule="evenodd"
                    />
                  </svg>
                </div>
                <div className="ml-3">
                  <h3 className="text-sm font-medium text-red-800 dark:text-red-300">Sign-in Problem</h3>
                  <div className="mt-2 text-sm text-red-700 dark:text-red-300">
                    <p>{authError}</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {isLoading ? (
            <div className="flex flex-col items-center">
              <Spinner message={statusMessage || 'Waiting…'} />
            </div>
          ) : !isReady ? (
            <div className="flex flex-col items-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mb-4" />
              <p className="text-gray-600 dark:text-zinc-400">Checking session…</p>
            </div>
          ) : (
            <div className="space-y-6">
              <button
                onClick={signIn}
                className="inline-flex items-center px-8 py-4 bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 transition-colors text-lg shadow-lg"
              >
                <ExternalLink className="h-6 w-6 mr-3" />
                Sign in with Azure
              </button>

              <p className="text-sm text-gray-500 dark:text-zinc-400 max-w-md mx-auto">
                You&apos;ll be redirected to Microsoft Azure to sign in securely with your own
                identity — no app registration or client IDs needed.
              </p>

              <details className="group mt-8 bg-white dark:bg-zinc-900 rounded-lg border text-left">
                <summary className="flex items-center justify-between gap-2 cursor-pointer select-none px-6 py-4 font-medium text-gray-900 dark:text-zinc-100 list-none [&::-webkit-details-marker]:hidden">
                  What permissions do I need?
                  <ChevronRight className="h-4 w-4 flex-shrink-0 text-gray-400 dark:text-zinc-500 transition-transform group-open:rotate-90" />
                </summary>
                <div className="border-t px-6 py-4 text-sm text-gray-600 dark:text-zinc-400 space-y-2">
                  <p>You&apos;ll need one of these RBAC roles on the Key Vaults you manage:</p>
                  <ul className="space-y-1">
                    <li>
                      • <strong>Key Vault Secrets User</strong> — read secrets
                    </li>
                    <li>
                      • <strong>Key Vault Secrets Officer</strong> — read and manage secrets
                    </li>
                    <li>
                      • <strong>Key Vault Contributor</strong> — full access
                    </li>
                  </ul>
                  <p className="text-xs text-gray-500 dark:text-zinc-400">
                    Permission errors? Contact your Azure administrator, or check the built-in
                    troubleshooting guide in the app.
                  </p>
                </div>
              </details>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
