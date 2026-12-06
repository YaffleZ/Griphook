// Griphook IPC bridge — injected via WebviewWindowBuilder::initialization_script
// (see src/main.rs). Maps the window.griphook API onto Tauri invoke commands,
// so the Next.js static-export UI runs unmodified in the WebView.
//
// window.__TAURI__ is resolved lazily at call time (with retries): on Windows
// withGlobalTauri has known timing quirks (tauri-apps/tauri#12990), and an
// initialization script may run before the global exists.
(function () {
  'use strict';

  function core() {
    return window.__TAURI__ && window.__TAURI__.core ? window.__TAURI__.core : null;
  }

  async function invoke(cmd, args, retries) {
    var c = core();
    if (!c) {
      if (retries > 0) {
        await new Promise(function (r) { setTimeout(r, 50); });
        return invoke(cmd, args, retries - 1);
      }
      throw new Error('Tauri IPC unavailable: window.__TAURI__.core missing after retries');
    }
    return c.invoke(cmd, args);
  }

  window.griphook = {
    getSession: function () { return invoke('auth_session', {}, 10); },
    signIn: function () { return invoke('auth_signin', {}, 10); },
    signOut: function () { return invoke('auth_signout', {}, 10); },
    getIdentity: function () { return invoke('auth_identity', {}, 10); },
    loadKeyVaults: function (subscriptionIds) { return invoke('kv_vaults', { subscriptionIds: subscriptionIds }, 10); },
    checkPermissions: function (vaultUrl) { return invoke('kv_perms', { vaultUrl: vaultUrl }, 10); },
    listSecrets: function (vaultUrl) { return invoke('kv_list', { vaultUrl: vaultUrl }, 10); },
    getSecret: function (vaultUrl, name) { return invoke('kv_get', { vaultUrl: vaultUrl, name: name }, 10); },
    batchGetSecrets: function (vaultUrl, names) { return invoke('kv_batch', { vaultUrl: vaultUrl, names: names }, 10); },
    createSecret: function (vaultUrl, name, value, contentType, tags) {
      return invoke('kv_create', { vaultUrl: vaultUrl, name: name, value: value, contentType: contentType, tags: tags }, 10);
    },
    updateSecret: function (vaultUrl, name, value, contentType) {
      return invoke('kv_update', { vaultUrl: vaultUrl, name: name, value: value, contentType: contentType }, 10);
    },
    deleteSecret: function (vaultUrl, name) { return invoke('kv_delete', { vaultUrl: vaultUrl, name: name }, 10); },
    openExternal: function (url) { return invoke('shell_open_external', { url: url }, 10); }
  };
})();