# InsightPulse

A small AI expert-research platform. Experts answer interview questions in a chat with an AI interviewer; the app turns their answers into signals, charts and answers for the researcher.

- **Beginner walkthrough of every step and file:** [`PROJECT.md`](PROJECT.md)
- Build spec (the ten prompts): [`document.MD.md`](document.MD.md)
- Plan (user stories, data model, API): [`docs/PLAN.md`](docs/PLAN.md)

## Layout

| Folder | What |
| --- | --- |
| `apps/api` | Backend: Express API, AI agents, BullMQ worker (TypeScript) |
| `apps/web` | Frontend: React + Vite |
| `packages/shared` | zod schemas and types shared by backend and frontend |
| `infra` | AWS CDK (Step 9, not built yet) |

## Quick start (no Docker needed)

```bash
npm install
cp .env.example .env     # then set JWT_SECRET (32+ chars) and ANTHROPIC_API_KEY
npm run db:seed          # creates the embedded database + demo data
npm run dev              # API on :3000 and web on http://localhost:5173
```

Log in with `demo@insightpulse.dev` / `demo-password-123`.

By default the database is **PGlite** (real Postgres running inside Node, stored in `apps/api/.data`) and background jobs run inside the API process. To use real Postgres + Redis, change `DATABASE_URL` / `REDIS_URL` in `.env` and run `npm run worker -w @insightpulse/api` in a second terminal.

> Stop `npm run dev` before running `npm run db:seed` again: PGlite allows one process at a time.

## Scripts (from the repo root)

| Command | What it does |
| --- | --- |
| `npm run dev` | API (auto-restart) + web dev server |
| `npm test` | All backend and frontend tests (no real AI calls) |
| `npm run lint` / `npm run typecheck` / `npm run build` | Quality checks and production build |
| `npm run db:migrate` / `npm run db:seed` | Create tables / load demo data |
| `npm run report:run` | Write this week's brief for every active study now |
| `npm run prompts:seed` | Upload the four system prompts to Langfuse (needs Langfuse keys) |
| `docker compose up -d` | Postgres, Redis and Jaeger (trace viewer at http://localhost:16686) |
| `npm run db:generate -w @insightpulse/api` | New SQL migration after editing `schema.ts` |

## Progress

- [x] Step 1 – Plan and repo
- [x] Step 2 – Database (PGlite by default; `docker-compose.yml` has Postgres and Redis)
- [x] Step 3 – Backend API
- [x] Step 4 – AI agents
- [x] Extra – RAG over company policies (Policies page; optional `VOYAGE_API_KEY`)
- [x] Step 5 – Langfuse and OpenTelemetry (optional: add Langfuse keys to `.env`)
- [x] Step 6 – React frontend
- [~] Step 7 – Tests (done) and evals (to do)
- [ ] Step 8 – Docker
- [ ] Step 9 – AWS with CDK
- [ ] Step 10 – CI/CD and monitoring
