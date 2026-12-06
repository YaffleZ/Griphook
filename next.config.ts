import type { NextConfig } from "next";

/**
 * Tauri renderer config.
 *
 * The app ships as a static export (dist/) loaded by the Tauri WebView
 * (frontendDist in tauri/tauri.conf.json). There is no web server: auth,
 * Key Vault and TLS all live in the Rust backend (tauri/src/) behind the
 * window.griphook bridge, and the renderer makes no network calls at all.
 */
const nextConfig: NextConfig = {
  output: 'export',
  distDir: 'dist',

  experimental: {
    optimizePackageImports: ['lucide-react'],
  },
};

export default nextConfig;
