/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Origin of the legacy Next.js dashboard. Default http://127.0.0.1:3456. */
  readonly VITE_ACC_LEGACY_WEB_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
