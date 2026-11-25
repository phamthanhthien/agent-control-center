# @acc/config

Shared toolchain for the ACC monorepo.

- `@acc/config/tsconfig/base.json` — NodeNext library TypeScript options
- `@acc/config/tsconfig/react-library.json` — library options plus JSX
- `@acc/config/tsconfig/next.json` — Next.js App Router compiler options
- `@acc/config/eslint` — flat ESLint config (typescript-eslint recommended)
- `@acc/config/prettier` — Prettier options (single quotes, ES5 trailing commas, Tailwind class sorting). The repo root re-exports this file.

`apps/web` keeps `eslint-config-next` for its lint script and extends the Next.js tsconfig from this package.
