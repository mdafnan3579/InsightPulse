# InsightPulse – rules for Claude

## Spec
- `document.MD.md` is the build spec (ten prompts). `docs/PLAN.md` holds user stories, data model and API table.
- `PROJECT.md` is the beginner explanation of every step. The user is a beginner: explain changes in plain language.

## Code rules
- TypeScript everywhere, strict mode.
- ES `import` / `export` only. **Never** `require`.
- Node 24 (`engines.node >= 24`). Load env with `node --env-file=.env`; `config.ts` only reads `process.env`.
- Module system is `NodeNext`: relative imports must end in `.js` (e.g. `import { config } from "./config.js"`), even in `.ts` files.
- Validate every external input (env, request bodies, LLM output) with `zod`. Put shared schemas and inferred types in `packages/shared`.
- Every API error is `{ code, message }`.

## Repo layout
- `apps/api` – Express API and BullMQ worker (same code, two entry points).
- `apps/web` – React + Vite frontend (Step 6).
- `packages/shared` – zod schemas and types used by api and web.
- `infra` – AWS CDK (Step 9).

## Commands
- `npm run dev` – API + web. `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`.
- `npm run db:seed` – embedded DB + demo data (stop dev first: PGlite is single-process).
- After editing `apps/api/src/db/schema.ts`: `npm run db:generate -w @insightpulse/api`.
- API dev runs compiled JS (`tsc -b -w` + `node --watch --import ./dist/instrumentation.js`), never tsx: tsx breaks the OTel hooks. Scripts (seed, migrate, report:run, prompts:seed) still use tsx.
- `unpdf` is pinned to 0.12.x: newer versions need Node 22+ (`Iterator` global) and the dev machine runs Node 20.
- Policy RAG needs pgvector: PGlite loads `@electric-sql/pglite-pgvector`; Docker uses `pgvector/pgvector:pg17`.
- Keep the OTel pins (`sdk-node ~0.223`, `auto-instrumentations-node ~0.81`, `exporter-trace-otlp-http ~0.223`): Langfuse SDK v6 needs OTel SDK < 0.300.

## Conventions
- Every function gets a `// WHY:` comment explaining why it exists (the user is learning).
- Routes receive dependencies via `AppDeps` (deps.ts); tests use PGlite in memory and a fake Anthropic client. Never call real APIs in tests.
- All Claude calls use `client.beta.messages` with `REFUSAL_FALLBACK` (ai/claude.ts) and go through `withFallback` (ai/models.ts).
- Forced `tool_choice` only works on Haiku 5.5 (with thinking disabled); Sonnet/Opus 5.5 use `auto`.
- Wrap AI work in `observe()` (telemetry.ts). System prompts come from `ai.prompts.get(name, vars)`, never hard-coded in agents. Anything exported in a trace is masked by `MaskingSpanProcessor`.

## Commits
- The user commits and pushes themselves. Never run git commit or git push; suggest messages instead (feat:, fix:, docs:, chore:, test:).
- Never commit `.env` or any secret.
