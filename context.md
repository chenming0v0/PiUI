# Recon Report — @piui/app (packages/app)

## Project Type
- **Tauri v2 desktop + mobile shell** wrapping a React web client.
- ESM package (`"type": "module"`), private, version `0.6.9`.
- License: GPL-3.0-only.

## Tech Stack
| Layer | Tech / Version |
|-------|----------------|
| Runtime | Node >= 22.19.0 |
| UI | React 19, ReactDOM 19, TypeScript ~5.9.3 (strict) |
| Build | Vite 8, @vitejs/plugin-react, @tailwindcss/vite |
| Styling | Tailwind CSS v4 |
| Desktop/Mobile | Tauri v2 (CLI 2.10.0) |
| Editor | CodeMirror 6 (commands, search, state, view) |
| Virtualization | TanStack React Virtual 3.14 |
| Markdown/Code | marked + DOMPurify + morphdom, shiki, katex, mermaid |
| Terminal | xterm + addons (fit, serialize, web-links, webgl) |
| Graph | @xyflow/react 12.11, @dagrejs/dagre 3 |
| i18n | i18next + react-i18next + browser-languagedetector |
| State/hooks | clsx, motion, lucide-react |
| Test/Lint/Format | Vitest 4, ESLint 9 + typescript-eslint, Prettier |

## Config Highlights
- `vite.config.ts`: port 5174, ESM worker, defines `__APP_VERSION__` and `__SHIKI_SUPPORTED_LANGS__`. Custom plugin strips non-woff2/ttf from KaTeX CSS. Build chunks: `vendor-terminal`, `vendor-shiki`, `vendor-markdown`, `vendor-tauri`.
- Dev server proxies `/api` → `http://127.0.0.1:8787` with auto-injected Bearer token read from `PIUI_AUTH_TOKEN`, `PIUI_DATA_DIR`, or `~/.piui/auth-token`. Token stays in Node; browser never receives it.
- `tsconfig.app.json`: ES2022, `moduleResolution: bundler`, `jsx: react-jsx`, `strict`, `noEmit`, `include: ["src"]`.

## Directory Structure (top-level `src/`)
- `api/` — likely backend-facing clients
- `App.tsx` — root component
- `assets/`, `components/`, `constants/`, `contexts/` — standard app layers
- `features/` — feature modules (actual dir is at `src/features/`)
- `hooks/`, `lib/`, `themes/`, `types/`, `utils/` — shared utilities
- `i18n.ts`, `locales/` — internationalization
- `index.css`, `main.tsx` — entry
- `pi/` — domain/core state
- `services/`, `store/` — state/data management
- `test/` — tests
- `workers/` — web workers
- `vite-env.d.ts`

## Architecture Notes
- **Monorepo package** (`packages/app`) with Tauri multiple targets (desktop, android, ios).
- React single-page app bootstrapped via `main.tsx`.
- Rich client capabilities: code editing (CodeMirror), terminal emulation, markdown rendering, flowcharts, syntax highlighting.
- proxy + token pattern isolates backend secrets from the browser bundle.
- Strict TS + lint/format/test pipelines; `validate` script runs typecheck → lint → test → build.