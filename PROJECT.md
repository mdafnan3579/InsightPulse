# InsightPulse: Beginner's Step-by-Step Build Guide

This guide explains **how InsightPulse was built**, step by step, for a beginner. For every step you get:

- **Goal**: what we are trying to achieve
- **What was built**: the exact files, and what each one does
- **Key ideas**: the concepts you should understand
- **Check it**: commands that prove it works

The exact prompts for each step are in `document.MD.md`. This file explains what those steps produced.

> **About the comments in the code.** You asked for a "hashtag line" on every function explaining why it exists. In Python and shell scripts, comments start with `#`. In TypeScript (the language this project uses), `#` is **not** a comment and would break the code. TypeScript comments start with `//`. So every function has a comment like this right above it:
>
> ```ts
> // WHY: one place to create the Claude client. ...
> export function createAnthropic(apiKey: string | undefined) { ... }
> ```
>
> Every file also starts with a `// ====` header explaining why the whole file exists. SQL files use `--` for comments, and the CSS file uses `/* ... */`.

---

## Table of contents

0. [The big picture](#0-the-big-picture)
1. [Words you need to know](#1-words-you-need-to-know)
2. [Install your tools](#2-install-your-tools)
3. [Run the app in 5 minutes](#3-run-the-app-in-5-minutes)
4. [How the code is organised (file by file)](#4-how-the-code-is-organised-file-by-file)
5. [Follow a request through the code](#5-follow-a-request-through-the-code)
6. [How we work with Claude Code](#6-how-we-work-with-claude-code)
7. [Step 1: Plan and repo](#step-1-plan-and-repo)
8. [Step 2: Database](#step-2-database)
9. [Step 3: Backend API](#step-3-backend-api)
10. [Step 4: The four AI agents](#step-4-the-four-ai-agents)
11. [Step 5: Langfuse and OpenTelemetry](#step-5-langfuse-and-opentelemetry-)
12. [Step 6: React frontend](#step-6-react-frontend)
13. [Step 7: Tests and evals](#step-7-tests-and-evals)
14. [Step 8: Docker](#step-8-docker--not-built-yet)
15. [Step 9: AWS with CDK](#step-9-aws-with-cdk--not-built-yet)
16. [Step 10: CI/CD and monitoring](#step-10-cicd-and-monitoring--not-built-yet)
17. [When things go wrong](#when-things-go-wrong)
18. [Exercises to learn the code](#exercises-to-learn-the-code)

**Status:** Steps 1, 2, 3, 4 and 6 are built, and Step 7's tests are done (53 tests pass). Steps 5, 8, 9 and 10 and Step 7's evals still need to be built.

---

## 0. The big picture

### What the app does

InsightPulse is an **AI research tool**. A researcher wants to know what industry experts think about some vendors (companies). Instead of interviewing everyone by hand, an AI does the interviews and then turns the answers into charts.

| # | Part | What happens | Who uses it |
| --- | --- | --- | --- |
| 1 | **Study** | The researcher signs up, creates a study (topic + 5–8 questions), activates it, and copies a share link. | Researcher |
| 2 | **Interview** | An expert opens the link (no account). The AI asks the questions one by one, asks a follow-up when an answer is vague, and its replies "type" live. When done, the AI writes `<<DONE>>`. | Expert |
| 3 | **Extraction** | In the background, another AI reads the finished interview and pulls out **signals**: vendor, sentiment (−1 to +1), purchase intent, and a quote. Any quote the expert never said is thrown away. | Automatic |
| 4 | **Dashboard** | A chart of sentiment over time per vendor, a vendor table, and the transcripts. | Researcher |
| 5 | **Ask** | The researcher types "Which vendors are losing customers?" and an AI answers from the data, with quotes. | Researcher |
| 6 | **Weekly brief** | Every Monday an AI writes a short summary for each active study. | Automatic |

### How the pieces fit together

```text
   Researcher's browser                 Expert's browser
   (http://localhost:5173)              (/i/<share-token>)
             │                                   │
             ▼                                   ▼
   ┌───────────────────────────────────────────────────────┐
   │  apps/web  — React app (pages, charts, chat)           │
   └───────────────────────────────────────────────────────┘
                     │  fetch("/api/...")  (Vite forwards to :3000)
                     ▼
   ┌───────────────────────────────────────────────────────┐
   │  apps/api  — Express API (app.ts + routes/*)           │──► Claude: Interviewer (streaming)
   │                                                        │──► Claude: Research agent (Ask)
   └───────────────────────────────────────────────────────┘
          │ read/write                 │ "extract interview X"
          ▼                            ▼
   ┌──────────────┐           ┌──────────────────────────┐
   │  PostgreSQL  │◄──────────│  Job queue               │
   │  (PGlite or  │           │  • BullMQ + Redis, or    │──► Claude/Qwen: Extraction
   │   real PG)   │           │  • in-process (no Redis) │──► Claude: Report (Mondays)
   └──────────────┘           └──────────────────────────┘

   packages/shared — the data shapes (zod schemas) both sides agree on
```

### The four AI agents

An **agent** here is a piece of code that calls an AI model to do one specific job.

| Agent | File | Job | Default model | Runs in |
| --- | --- | --- | --- | --- |
| Interviewer | `apps/api/src/ai/interviewer.ts` | Chats with the expert, streams replies | `claude-sonnet-5-5` | API request |
| Extraction | `apps/api/src/ai/extraction.ts` | Turns a transcript into signals | `claude-haiku-5-5` (or Qwen) | Background job |
| Research | `apps/api/src/ai/researchAgent.ts` | Answers questions using read-only database tools | `claude-sonnet-5-5`, `claude-opus-5-5` for "Deep answer" | API request |
| Report | `apps/api/src/ai/reportAgent.ts` | Writes the weekly brief | `claude-sonnet-5-5` | Monday job |

---

## 1. Words you need to know

Come back to this table whenever a word confuses you.

| Word | Simple meaning |
| --- | --- |
| **Node.js** | Runs JavaScript outside the browser, on a server or your laptop. |
| **TypeScript** | JavaScript with types. The compiler (`tsc`) catches mistakes before the code runs. |
| **npm / package** | npm downloads libraries ("packages") listed in `package.json`. |
| **Monorepo / workspaces** | One Git repo holding several projects (`apps/api`, `apps/web`, `packages/shared`). |
| **ES `import`** | The modern way to load code: `import x from "y"`. We never use the old `require()`. |
| **API** | The backend URLs the browser calls, like `GET /api/studies`. |
| **Express** | A Node library for building APIs: "when a request comes to this URL, run this function". |
| **Middleware** | A function that runs **before** your route, e.g. "check the user is logged in". |
| **PostgreSQL (Postgres)** | The database. Data lives in tables (rows and columns). |
| **PGlite** | A real Postgres compiled to WebAssembly that runs **inside** Node. It needs no install, so you can learn without Docker. |
| **Drizzle** | A TypeScript library to define tables and write type-safe queries. |
| **Migration** | A SQL file that changes the database structure ("create table studies"). |
| **Seed** | A script that fills the database with demo data. |
| **Transaction** | A group of database changes that all succeed together or all fail together. |
| **Redis / BullMQ** | Redis is a fast in-memory store. BullMQ uses it as a **job queue**: the API adds a job and a **worker** does it later. |
| **zod** | Checks that data has the right shape ("sentiment must be a number from −1 to 1"). |
| **JWT / cookie** | After login, the server gives the browser a signed token stored in a cookie. Every later request carries it, proving who you are. |
| **bcrypt / hash** | Turns a password into a scrambled value that can't be turned back. We store only that. |
| **Streaming** | Sending the AI's reply piece by piece, so the user sees it appear live. |
| **LLM** | Large Language Model: the AI (Claude, Qwen). |
| **System prompt** | The instructions we give the model before the conversation. |
| **Tool / tool call** | A function we describe to the model. The model can ask us to run it ("run `vendor_summary`") and then use the result. |
| **Agent loop** | Model asks for a tool → we run it → send the result back → repeat until it answers. |
| **Hallucination** | When an AI states something that isn't true, such as a quote nobody said. |
| **Keyset pagination** | Loading lists page by page using "give me rows after this one" instead of "skip 1000 rows". |
| **React / component** | React builds the UI from components: functions that return what to show. |
| **Hook** | A React function starting with `use...` that adds state or data to a component. |
| **TanStack Query** | A library that fetches server data, caches it and tracks loading and error states for you. |
| **Vite** | The frontend dev server and build tool. |
| **Mock / fake** | A pretend version of something (like Claude) used in tests, so tests are free and predictable. |

---

## 2. Install your tools

| Tool | Why | Check |
| --- | --- | --- |
| **Node.js 24 LTS** | Runs everything (Node 20 also works for now) | `node -v` |
| **Git** | Saves versions of your code | `git --version` |
| **VS Code** (recommended) | Editor | open it |
| **Docker Desktop** | Only needed from Step 8 (optional before) | `docker --version` |
| **Claude Code** | Builds the code with you | `claude --version` |

Accounts:

- **Anthropic API key**: needed for interviews, extraction, Ask and reports.
- **Langfuse** (Step 5), **GitHub** (Step 10), **AWS** (Step 9). Set a **$50 monthly AWS budget alert** before deploying anything.

> 🔐 **Golden rule:** secrets go in `.env`, which Git ignores. Only `.env.example` (with empty values) is committed.

---

## 3. Run the app in 5 minutes

```bash
# 1. install all packages for every workspace
npm install

# 2. create your settings file (skip if .env already exists)
cp .env.example .env
#    then open .env and set:
#    JWT_SECRET=<32+ random characters>
#        generate one: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
#    ANTHROPIC_API_KEY=<your key>   (without it, AI features answer "not configured")

# 3. create the database and demo data
npm run db:seed

# 4. start the backend (port 3000) and the frontend (port 5173) together
npm run dev
```

Open **http://localhost:5173** and log in with `demo@insightpulse.dev` / `demo-password-123`.

**Try the whole flow:**

1. Open the demo study and look at the **Dashboard** tab: Redshift trends down, Databricks trends up.
2. **Transcripts** tab: click an interview to read it.
3. **Ask** tab: click "Which vendors are losing customers?" (this needs the API key).
4. Copy the **interview link**, open it in a private window, and answer like an expert. When the AI finishes, the interview is extracted in the background and new signals appear on the dashboard.
5. **Reports** tab: run `npm run report:run` in a second terminal (stop `npm run dev` first; see the note below), then refresh.

> ⚠️ PGlite (the built-in database) allows **one program at a time**. Stop `npm run dev` (Ctrl+C) before running `db:seed`, `db:migrate` or `report:run`. With a real Postgres from Docker, this limit goes away.

---

## 4. How the code is organised (file by file)

```text
InsightPulse/
├── package.json              root: workspaces + scripts that run everything
├── tsconfig.base.json        TypeScript settings shared by all packages
├── tsconfig.json             "build shared first, then api" (project references)
├── eslint.config.js          code checker; also forbids require()
├── .env.example              list of settings, no secrets
├── CLAUDE.md                 rules Claude Code follows in this repo
├── docs/PLAN.md              user stories, tables, every API route
│
├── packages/shared/src/index.ts   ← START READING HERE
│     zod schemas + types for every request/response. Both backend and
│     frontend import from here, so they can never disagree on a shape.
│
├── apps/api/                       BACKEND
│   ├── drizzle/                    generated SQL migrations
│   │   ├── 0000_init.sql           creates all tables
│   │   └── 0001_agent_reader_role.sql   the read-only role for AI agents
│   ├── src/
│   │   ├── config.ts               reads + checks env vars with zod
│   │   ├── logger.ts               one JSON log line per event
│   │   ├── errors.ts               AppError + the one error handler ({code, message})
│   │   ├── deps.ts                 the "dependencies" object passed to routes
│   │   ├── runtime.ts              builds the real DB / Redis / AI clients
│   │   ├── app.ts                  builds the Express app (middleware + routes)
│   │   ├── instrumentation.ts      turns tracing on before the app loads (Step 5)
│   │   ├── telemetry.ts            OTel + Langfuse setup, masking, observe() (Step 5)
│   │   ├── server.ts               starts the API, graceful shutdown
│   │   ├── worker.ts               BullMQ worker process (needs Redis)
│   │   ├── db/
│   │   │   ├── schema.ts           the tables, in TypeScript
│   │   │   ├── client.ts           connect to PGlite or real Postgres
│   │   │   ├── queries.ts          shared read queries + runAsAgentReader
│   │   │   └── seed.ts             demo data (30 signals over 90 days)
│   │   ├── auth/
│   │   │   ├── password.ts         bcrypt hash / verify
│   │   │   ├── jwt.ts              sign / verify login tokens, cookie settings
│   │   │   └── middleware.ts       requireAuth: only logged-in users pass
│   │   ├── middleware/rateLimit.ts limit requests per IP (Redis or memory)
│   │   ├── lib/                    small helpers: pagination, Postgres errors, dates, tokens
│   │   ├── routes/
│   │   │   ├── auth.ts             signup / login / logout / me
│   │   │   ├── studies.ts          studies, dashboard data, Ask, reports
│   │   │   ├── public.ts           the expert's interview (no login)
│   │   │   ├── feedback.ts         thumbs up / down
│   │   │   └── serializers.ts      database row → API JSON
│   │   ├── ai/
│   │   │   ├── models.ts           which model per task + fallback on overload
│   │   │   ├── claude.ts           shared Claude settings + usage logging
│   │   │   ├── providers/qwen.ts   second AI provider (OpenAI-compatible)
│   │   │   ├── prompts.ts          the 4 system prompts (Langfuse or local copy)
│   │   │   ├── langfuse.ts         Langfuse client, feedback scores (Step 5)
│   │   │   ├── interviewer.ts      Interviewer agent (streaming)
│   │   │   ├── extraction.ts       Extraction agent (tool call → signals)
│   │   │   ├── grounding.ts        drop quotes the expert never said
│   │   │   ├── researchTools.ts    the safe database tools the agent may call
│   │   │   ├── researchAgent.ts    the Ask agent loop (max 6 tool calls)
│   │   │   └── reportAgent.ts      weekly brief writer
│   │   ├── jobs/
│   │   │   ├── queue.ts            BullMQ queue OR in-process queue
│   │   │   └── extractionJob.ts    load transcript → extract → save
│   │   └── scripts/                migrate, seed, runReports, seedPrompts
│   └── test/                       43 backend tests (fake Claude, in-memory DB)
│
└── apps/web/                       FRONTEND
    ├── index.html, vite.config.ts  page shell + dev server (with /api proxy)
    └── src/
        ├── main.tsx                start React, set up router + data cache
        ├── App.tsx                 which page for which URL
        ├── styles.css              all styling (light + dark mode)
        ├── api/client.ts           api() — the one fetch wrapper
        ├── api/hooks.ts            one hook per API call (TanStack Query)
        ├── lib/stream.ts           read the streamed reply, hide <<DONE>>
        ├── lib/weekly.ts           reshape weekly rows for the chart
        ├── components/             Layout, RequireAuth, States, StatusBadge,
        │                           SentimentChart, VendorTable, Transcripts,
        │                           AskBox, ReportsTab
        └── pages/                  LoginPage, StudiesPage, StudyPage,
                                    InterviewPage, NotFoundPage
```

**Suggested reading order:** `packages/shared/src/index.ts` → `apps/api/src/db/schema.ts` → `app.ts` → `routes/auth.ts` → `routes/public.ts` → `ai/interviewer.ts` → `jobs/extractionJob.ts` → `ai/extraction.ts` → `ai/researchAgent.ts` → `apps/web/src/App.tsx` → `pages/InterviewPage.tsx`.

---

## 5. Follow a request through the code

Tracing one request from start to finish is the fastest way to understand a codebase.

### A. A researcher logs in

```text
LoginPage.tsx  submit()
  → credentialsSchema.safeParse()          (shared: check the form in the browser)
  → useAuthAction("login")  → api("/api/auth/login")
        ↓  HTTP POST (Vite proxy → :3000)
app.ts   express.json() → cookieParser() → authLimiter
routes/auth.ts  POST /login
  → credentialsSchema.parse(req.body)      (check again: never trust the browser)
  → select user by email → verifyPassword() (bcrypt)
  → res.cookie(AUTH_COOKIE, signToken())   (httpOnly JWT cookie)
        ↓
hooks.ts onSuccess → store the user → the app re-renders logged in
```

### B. An expert answers a question (the most important flow)

```text
InterviewPage.tsx  send()
  → shows the expert's bubble + an empty reply bubble right away
  → fetch POST /api/public/interviews/:id/messages
        ↓
routes/public.ts
  1. validate the text, load the interview + study + questions
  2. INSERT the expert's message (so it is never lost)
  3. streamInterviewerReply()             (ai/interviewer.ts)
        → withFallback(): Sonnet; if overloaded (429/529) → Haiku
        → anthropic.beta.messages.stream(...)
        → every text piece → onText() → res.write(piece)  ──► browser
  4a. on failure: DELETE the expert's message, answer 502
      (or write <<ERROR>> if the stream had already started)
  4b. on success: save the reply without <<DONE>>
      if it contained <<DONE>>: mark the interview completed
                                 jobs.enqueueExtraction(id)
        ↓
lib/stream.ts readTextStream()  → parseStreamText() hides the markers
InterviewPage updates the reply bubble on every piece; shows "Thank you" when done
```

### C. The background extraction

```text
jobs/queue.ts   (BullMQ worker, or setImmediate without Redis)
  → jobs/extractionJob.ts processExtraction(interviewId)
      → load the transcript
      → ai/extraction.ts extractSignals()
           Haiku: forced tool call "record_signals", thinking disabled
           (Sonnet/Opus can't force a tool, so they use tool_choice "auto")
           or Qwen if MODEL_EXTRACTION=qwen (JSON mode)
      → zod checks each signal (−1..1, allowed intents…)
      → grounding.ts drops quotes not in the expert's words
      → one transaction: delete old signals for this interview, insert the new ones
```

### D. The researcher asks a question

```text
AskBox.tsx → POST /api/studies/:id/ask
routes/studies.ts → loadOwnedStudy() (404 if not yours) → askResearchAgent()
ai/researchAgent.ts loop (max 6 tool calls):
   Claude replies "call vendor_summary" → researchTools.ts runResearchTool()
      → zod checks the arguments
      → runAsAgentReader(): READ ONLY transaction + SET ROLE agent_reader
      → db/queries.ts vendorSummary(studyId fixed by OUR code)
   result goes back to Claude → … → final Markdown answer with quotes
AskBox shows the answer + 👍/👎 → POST /api/feedback
```

---

## 6. How we work with Claude Code

For each step, repeat this loop:

```text
1. Run `claude` in the repo root
2. Press Shift+Tab for PLAN MODE
3. Paste the step's prompt (from document.MD.md)
4. READ the plan. Ask questions. Approve.
5. Let Claude write and run the code
6. Run the step's "Check it" commands yourself
7. Commit:  git add -A && git commit -m "feat: ..."
8. /clear, then the next step
```

> 💡 After each step, ask Claude: "Explain the files you just created, one by one, like I'm a beginner."

**What actually happened in this repo:** you didn't have `docs/GUIDE.md` yet and Docker wasn't installed, so Steps 2, 3, 4 and 6 were built together, using `document.MD.md` as the spec, with two learning-friendly changes:

- **PGlite** instead of Docker Postgres: `DATABASE_URL=pglite:.data/pglite`.
- An **in-process job queue** when `REDIS_URL` is not set.

Both are switches in `.env`. The code also supports real Postgres and Redis.

---

## Step 1: Plan and repo

**Goal:** Write the rules and the plan, and create the folder structure.

**What was built**

| File | Why |
| --- | --- |
| `CLAUDE.md` | Rules for Claude: TypeScript, `import` only, Node 24, imports end in `.js`, zod, small commits, `// WHY:` comments. |
| `docs/PLAN.md` | User stories, all tables and columns, every API route. |
| `package.json` (root) | Declares the workspaces and the scripts that run everything. |
| `tsconfig.base.json`, `tsconfig.json` | Shared TypeScript settings. "Project references" build `shared` before `api`. |
| `eslint.config.js`, `.prettierrc.json` | Code checker and formatter. |
| `.gitignore`, `.gitattributes`, `.env.example` | Keep secrets and build output out of Git, and use the same line endings on every OS. |

**Key ideas**

- **Why a monorepo?** Backend and frontend share types through `packages/shared`. Change a shape once and the compiler checks both sides.
- **Why `.js` in imports of `.ts` files?** With `"module": "NodeNext"`, TypeScript makes you write the name of the file that will **exist after compiling** (`config.js`).
- **Fix from the original guide:** the plan adds `studies.status` (`draft` / `active` / `closed`), which the original schema forgot.

**Check it:** `npm install && npm run lint && npm run typecheck`

---

## Step 2: Database

**Goal:** Define the tables, create them, and fill them with demo data.

**What was built**

| File | Why |
| --- | --- |
| `apps/api/src/db/schema.ts` | Eight tables written in TypeScript: users, studies, questions, interviews, messages, signals, reports, feedback. Enums limit columns to fixed values. A CHECK keeps sentiment between −1 and 1. |
| `apps/api/drizzle.config.ts` | Tells `drizzle-kit` where the schema is. |
| `apps/api/drizzle/0000_init.sql` | **Generated** by `npm run db:generate`: the SQL that creates the tables. |
| `apps/api/drizzle/0001_agent_reader_role.sql` | **Hand-written** migration: creates `agent_reader`, a role that may only `SELECT` (and can't see `users` or `feedback`). |
| `apps/api/src/db/client.ts` | `createDb(url)` connects to **PGlite** (`pglite:...`) or **real Postgres** (`postgres://...`) and returns the same type either way. |
| `apps/api/src/db/seed.ts` | A demo user, one active study, 10 interviews and 30 signals over 90 days. Every quote is in its transcript. |
| `apps/api/src/scripts/migrate.ts`, `seed.ts` | Command-line wrappers: `npm run db:migrate`, `npm run db:seed`. |

**Key ideas**

- **Indexes** (e.g. `signals (study_id, vendor, created_at)`) make the common queries fast.
- **Least privilege:** the AI agents choose which queries to run, so they run as `agent_reader`. Even if something tricked the AI, Postgres itself would refuse writes. There's a test for exactly this.
- **Cascading deletes:** deleting a user removes their studies, interviews and signals automatically.

**Check it:** `npm run db:seed` prints `"signals":30`. The test `seed › creates about 30 signals over 90 days` also passes.

---

## Step 3: Backend API

**Goal:** A secure API for sign-up, login, studies and the public interview start.

**What was built**

| File | Why |
| --- | --- |
| `app.ts` | `createApp(deps)` puts things in order: trust proxy → JSON body parser → cookies → rate limits → routes → 404 → error handler. It doesn't listen on a port, so tests can use it directly. |
| `server.ts` | Starts listening, and shuts down gracefully on SIGTERM: stop taking requests, finish running ones, close the queue and database. |
| `errors.ts` | `AppError(status, code, message)`. The error handler turns **every** error into `{ code, message }`, and unknown errors become a 500 without leaking details. |
| `auth/*` | bcrypt passwords, a JWT in an **httpOnly** cookie, and `requireAuth` middleware. |
| `routes/auth.ts` | `/signup` (**409 `email_taken`** on duplicate, from Postgres error `23505`), `/login`, `/logout`, `/me`. |
| `routes/studies.ts` | Create/list/get/update studies, transcripts, signals, vendors, weekly data, Ask and reports. **Every** route calls `loadOwnedStudy()`, so another user's study gives **404**. |
| `lib/pagination.ts` | Keyset cursors over `(created_at, id)`, with `id` as the tie-breaker. |
| `middleware/rateLimit.ts` | `express-rate-limit` (+ `rate-limit-redis` when Redis exists) on `/api/auth` and `/api/public`. |
| `routes/public.ts` | `POST /api/public/interviews` starts an interview from the share token (only for **active** studies). |

**Key ideas**

- **Validate everything** that comes from outside with zod. The shared schemas are used in both places: the browser checks for instant feedback, and the server checks because it never trusts the browser.
- **Same message for "wrong email" and "wrong password"**, so attackers can't find out which emails have accounts.
- **Dependency injection** (`deps.ts`): routes receive `db`, `ai` and `jobs` as parameters. Tests pass fakes.
- **Fix from the original guide:** scripts load `.env` with `node --env-file` (or `tsx --env-file`), because nothing else loads it.

**Check it:** `npm test` → `auth.test.ts` and `studies.test.ts` pass. These include "a second user gets 404" and "duplicate email → 409".

---

## Step 4: The four AI agents

**Goal:** Add the AI: interviewing, extraction, research answers and weekly briefs.

### 4a. Choosing models: `ai/models.ts`

| Task | Default | Fallback if overloaded |
| --- | --- | --- |
| interviewer | `claude-sonnet-5-5` | `claude-haiku-5-5` |
| extraction | `claude-haiku-5-5` | `claude-sonnet-5-5` |
| agent | `claude-sonnet-5-5` | `claude-haiku-5-5` |
| agentDeep | `claude-opus-5-5` | `claude-sonnet-5-5` |
| report | `claude-sonnet-5-5` | `claude-haiku-5-5` |
| judge | `qwen` | – |

- Override any of them with `MODEL_<TASK>`, e.g. `MODEL_EXTRACTION=qwen`.
- `withFallback()` retries **once** on the fallback model, and only for **429** (rate limited) or **529** (overloaded). Other errors (bad request, wrong key) would fail on any model, so it doesn't retry those.
- `ai/claude.ts` adds Claude's **server-side refusal fallback** (`fallbacks: "default"`) to every call. If a model declines a request for safety reasons, the API retries it on a suitable backup model by itself.

### 4b. Interviewer: `ai/interviewer.ts` (streaming)

- `max_tokens: 1024`. This fixes the original guide: 400 could all be used up by thinking before any text appeared.
- `effort: "low"`, because a short chat reply doesn't need deep reasoning, and low effort is faster and cheaper.
- If the call fails **before** any text was sent, it can fall back to another model. **After** text was sent, it can't, or the expert would see two replies glued together.
- The route **deletes the saved expert message** and answers **502** on failure, so a retry doesn't store the same answer twice. This is another fix from the guide.

### 4c. Extraction: `ai/extraction.ts` + `ai/grounding.ts` + `jobs/*`

- Claude must fill in a **tool** called `record_signals`, whose schema describes exactly the shape we want.
- **Model rule:** Haiku 5.5 allows **forcing** a specific tool, but only with `thinking: { type: "disabled" }` (a fix from the guide). Sonnet 5.5 and Opus 5.5 don't allow forced tools at all, so for them the code offers the tool with `tool_choice: "auto"` and the prompt asks the model to use it.
- **zod** checks each signal separately, so one bad item doesn't throw away the good ones.
- The **grounding filter** keeps a signal only if its quote appears in the **expert's** words. It ignores case, extra spaces and curly quotes.
- **Queue:** `jobId = interviewId`, so the same interview can't be queued twice. The job deletes and re-inserts signals in **one transaction**, so running it twice gives the same result.
- **Qwen** (`providers/qwen.ts`) uses the `openai` package against an OpenAI-compatible URL taken from env vars. Its output is checked with the same zod rules and the same grounding filter.

### 4d. Research agent: `ai/researchAgent.ts` + `ai/researchTools.ts`

- The AI **never writes SQL**. It chooses from four tools: `study_overview`, `vendor_summary`, `sentiment_trend` and `search_quotes`.
- Our code checks the tool arguments with zod and runs the query with `runAsAgentReader()`, a **read-only** transaction using the **`agent_reader`** role. The `studyId` always comes from **our** code, never from the AI.
- The loop stops after **6 tool calls**. The last request sets `tool_choice: "none"`, so the model has to answer.
- `deep: true` uses Opus with `effort: "high"`.

### 4e. Report agent: `ai/reportAgent.ts`

- Collects this week's numbers, the previous four weeks' numbers and recent quotes (read-only), then asks Claude for a brief of under 250 words: top vendors, sentiment change, and three quotes.
- **Upsert** per `(study, week)`, so re-running in the same week replaces the brief instead of duplicating it.
- `worker.ts` schedules it every **Monday 08:00 UTC** with BullMQ `upsertJobScheduler`. `npm run report:run` triggers it by hand.

### 4f. Usage logging

Every call logs `"llm usage"` with the task, model, input tokens and output tokens. That's how you'll see what each feature costs.

**Check it:** `npm test` → `interview.test.ts`, `extraction.test.ts`, `research.test.ts` and `models.test.ts` all pass. They check, among other things:

- the agent **cannot INSERT**
- the loop stops at 6 tool calls
- a Claude failure gives 502 and deletes the message
- `<<DONE>>` completes the interview and queues extraction
- Haiku uses a forced tool and Sonnet uses `auto`

---

## Step 5: Langfuse and OpenTelemetry ✅

**Goal:** See every AI call (prompt, answer, tokens, cost, time) as one **trace** per interview, from the API through the queue to the worker.

### The idea in plain words

A **trace** is a timeline of one piece of work, drawn as a tree:

```
Trace: interview 8ed6…                         (one per interview)
├─ interview-turn         2.1 s   ← expert message 1
│  └─ Anthropic Messages  2.0 s   prompt, answer, 1 204 tokens, $0.004
├─ interview-turn         1.8 s   ← expert message 2
│  └─ Anthropic Messages  1.7 s
└─ extraction-job         4.3 s   ← runs after the interview ends
   └─ extraction (agent)
      └─ Anthropic Messages       (Haiku, record_signals tool)
```

- **OpenTelemetry (OTel)** is the standard way to record these timelines. Each box above is a **span**.
- **Langfuse** is a dashboard made for AI apps. It shows the spans with prompts, tokens and cost, and stores your prompts and thumbs-up/down scores.
- **Jaeger** (in `docker-compose.yml`) is a general trace viewer. It also shows HTTP, database and Redis spans.

**Everything is optional.** With no Langfuse keys and no Jaeger address in `.env`, the log says `tracing off` and the app behaves exactly as before.

### What was built

| File | Why |
| --- | --- |
| `apps/api/src/instrumentation.ts` | Turns tracing on **before** the app loads, so libraries can be wrapped as they load. Started with `node --import ./dist/instrumentation.js`. |
| `apps/api/src/telemetry.ts` | `startTelemetry` / `shutdownTelemetry`, the Langfuse filter, privacy masking, and the `observe()` helper that wraps each agent. |
| `apps/api/src/ai/prompts.ts` | The four prompts are now templates (`{{topic}}`, `{{questions}}`). They are loaded from Langfuse when configured, otherwise from this file. |
| `apps/api/src/ai/langfuse.ts` | Langfuse API client and `scoreAnswer` (thumbs up/down becomes a score). |
| `apps/api/src/scripts/seedPrompts.ts` | `npm run prompts:seed` uploads the four prompts to Langfuse with the `production` label. |
| `apps/api/test/telemetry.test.ts` | A **fake Claude server** plus the real SDK: sends one interview message and lists the exported spans. |
| `docker-compose.yml` | Postgres, Redis and **Jaeger** (pinned version). |

### The rules from the spec, and how each was done

1. **Pinned versions.** Langfuse SDK v6 needs OTel SDK below 0.300, so `@opentelemetry/sdk-node ~0.223.2`, `auto-instrumentations-node ~0.81.2` and `exporter-trace-otlp-http ~0.223.2` are pinned. Don't upgrade them past that.
2. **No tsx for the API in dev.** `tsx` installs its own module hooks, which clash with OTel's. So `npm run dev` now compiles with `tsc -b -w` and runs plain `node --watch --import ./dist/instrumentation.js dist/server.js`. Saving a `.ts` file makes tsc rebuild, and then node restarts.
3. **`shouldExportSpan`.** Langfuse's default filter doesn't recognise the Anthropic instrumentation's name (`@arizeai/openinference-…`), so Claude calls would never reach Langfuse. Our `shouldExportToLangfuse` keeps them, plus BullMQ spans.
4. **Masking emails and phone numbers.** Langfuse's own `mask` only covers Langfuse fields. The test showed the Claude span **still leaked** the expert's email and phone in its own fields (`input.value`, `llm.input_messages…`). So `MaskingSpanProcessor` runs first on every span and masks all text before any exporter sees it. Dates, decimals and IDs are left alone.
5. **Flush on SIGTERM.** `server.ts` and `worker.ts` call `shutdownTelemetry()` on shutdown, so the last batch of spans is sent.
6. **`startActiveObservation` + `propagateAttributes`.** `observe()` wraps the interviewer (`interview-turn`), extraction (`extraction-job` → `extraction`), the research agent and the report agent. It attaches `sessionId` (the interview or study) and `userId` (the researcher).
7. **One interview = one trace.** Each chat message is a separate HTTP request, and extraction runs later (maybe in another process). So every part creates its trace ID from the **interview ID** (`createTraceId(interviewId)`), and all of them land in the same trace.
8. **BullMQ telemetry.** `new BullMQOtel()` is passed as `telemetry` to every `Queue` and `Worker`, so Jaeger shows the queue hop too.
9. **Prompt management.** `npm run prompts:seed` creates version 1 of `interviewer`, `extraction`, `research` and `report` with the label `production`. The app fetches the `production` version (cached for 60 s) and falls back to the local text if Langfuse is down.
10. **Feedback scores.** The Ask answer's trace ID is made from its `answerId`. A thumbs up/down then becomes a `user-feedback` score on exactly that trace.

### How to turn it on

**Langfuse (recommended):**
1. Sign up at https://cloud.langfuse.com, create a project, then go to **Settings → API Keys → Create**.
2. Put the keys in `.env` (remove the `#` in front):
   ```env
   LANGFUSE_PUBLIC_KEY=pk-lf-...
   LANGFUSE_SECRET_KEY=sk-lf-...
   LANGFUSE_BASE_URL=https://cloud.langfuse.com   # or https://us.cloud.langfuse.com for the US region
   ```
3. Run `npm run prompts:seed` once, then restart `npm run dev`. The log should say `tracing on`.
4. Do an interview. In Langfuse, open **Tracing** and you'll find one trace per interview. **Sessions** groups the turns, and **Prompts** holds the four prompts.

**Jaeger (needs Docker):** run `docker compose up -d jaeger`, set `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318` in `.env`, restart, and open http://localhost:16686.

**Check it:** `npm test` includes `telemetry.test.ts`. It prints `Anthropic Messages` and `interview-turn` as the spans sent to Langfuse, checks that both share the interview's trace ID, and checks that no email or phone number is exported.

---

## Step 6: React frontend

**Goal:** The screens researchers and experts actually use.

**What was built**

| File | Why |
| --- | --- |
| `vite.config.ts` | Dev server on 5173 that **forwards `/api` to 3000**, so cookies work without CORS. |
| `api/client.ts` | `api()` sends JSON and the cookie, and throws `ApiRequestError(status, code, message)`. |
| `api/hooks.ts` | One hook per endpoint using TanStack Query (caching, loading/error states, refetch after changes, "Load more" pagination). |
| `components/RequireAuth.tsx`, `Layout.tsx` | Redirect to `/login` when logged out, and the top bar with Log out. |
| `components/States.tsx` | `Loading`, `EmptyState` and `ErrorState`, used on every screen. |
| `pages/LoginPage.tsx` | Log in or sign up in one form, with friendly error messages (e.g. "email taken"). |
| `pages/StudiesPage.tsx` | Your studies plus a "New study" form (5–8 questions, checked with the shared schema). |
| `pages/StudyPage.tsx` | Status buttons (Activate / Close / Reopen), a **copy link** box, and four tabs: **Dashboard** (date range, chart, vendor table), **Transcripts** (Load more, open one), **Ask** (with "Deep answer" and 👍/👎) and **Reports**. |
| `components/SentimentChart.tsx` + `lib/weekly.ts` | Recharts line chart. The server groups by week (`date_trunc`), so the chart gets ~50 rows, and `toChartRows()` turns them into one row per week. |
| `pages/InterviewPage.tsx` + `lib/stream.ts` | The expert's chat. Replies stream in, `<<DONE>>` (and half-arrived pieces of it) are hidden, a refresh **resumes** the same interview (the id is saved in localStorage), and on failure your text goes back in the box for a retry. |
| `styles.css` | One stylesheet with CSS variables, dark mode, focus outlines and a mobile layout. |

**Key ideas**

- **Server state vs UI state:** data from the API lives in TanStack Query. Things like "which tab is open" live in `useState`.
- **Streaming in the browser:** `res.body.getReader()` plus `TextDecoder({ stream: true })`, which correctly joins an emoji that was split between two pieces.
- **React StrictMode** runs effects twice in development on purpose. `InterviewPage` shares one in-flight request so that doesn't create two interviews.

**Check it:** `npm run build` succeeds. `npm test` runs the frontend tests (`stream.test.ts`, `weekly.test.ts`). In the browser you can sign up, create a study, activate it, and finish an interview through the link.

---

## Step 7: Tests and evals

**Done: tests (53 total)**

| Test file | What it proves |
| --- | --- |
| `api/test/auth.test.ts` | signup + cookie, 409 duplicate email, 400 validation, bad JSON, login/logout, health, JSON 404 |
| `api/test/studies.test.ts` | 5–8 questions rule, pagination without repeats, bad cursor, **ownership 404**, status update |
| `api/test/interview.test.ts` | draft study refused, streaming works, **502 + message deleted**, `<<DONE>>` completes + queues, resume |
| `api/test/extraction.test.ts` | grounding filter, invalid signals dropped, idempotent job, Haiku forced tool vs Sonnet auto |
| `api/test/research.test.ts` | seed has 30 signals, **agent_reader cannot write or read users**, agent loop, Opus for deep, 6-step cap, reports upsert, dashboard data |
| `api/test/models.test.ts` | registry + env override, fallback only on 529, cursor + date helpers |
| `web/src/lib/*.test.ts` | stream parser (markers, split emoji), weekly grouping |

How the tests stay fast and free:

- Every file gets its **own in-memory PGlite** database.
- Claude is replaced by `fakeAnthropic()` in `test/helpers.ts`, which also **records** every call so tests can check the parameters sent.

**To do: evals** (Prompt 7). Ten hand-written transcripts in `evals/cases.json`, a vendor-recall score, an LLM judge (Qwen, output checked with zod), a Langfuse dataset run, and `npm run eval`, with the score written into the README.

**Check it:** `npm test`

---

## Step 8: Docker ⏳ (not built yet)

**Goal:** Run everything with one command, the same way it will run in the cloud.

**Plan:** a multi-stage `apps/api/Dockerfile` (one image for both the API and the worker), `.dockerignore`, and a `docker-compose.yml` with `postgres:17`, `redis:7`, `api`, `worker` and `jaeger`. Copy every workspace's `package.json` before `npm ci`.

Switching from PGlite is just two lines in `.env`:

```env
DATABASE_URL=postgres://insightpulse:insightpulse@localhost:5432/insightpulse
REDIS_URL=redis://localhost:6379
```

Then run `npm run db:migrate`, start `npm run worker -w @insightpulse/api` in a second terminal, and you're on the "real" setup.

---

## Step 9: AWS with CDK ⏳ (not built yet)

> 💸 Create a **$50 monthly AWS budget alert** first.

**Plan:**

- **Network and data:** a VPC, RDS Postgres 17, ElastiCache Redis.
- **Compute:** ECS services for the API and the worker, behind a load balancer.
- **Frontend:** S3 + CloudFront, with an SPA rewrite so page refreshes work.
- **Secrets and monitoring:** keys in Secrets Manager, an ADOT collector sending traces to X-Ray, and a CloudWatch alarm on 5xx errors that emails you through SNS.

Run `cdk synth` and `cdk diff`, **read the diff**, then deploy to a test account. `app.set("trust proxy", 1)` is already in `app.ts` for the load balancer.

---

## Step 10: CI/CD and monitoring ⏳ (not built yet)

**Plan:** `.github/workflows/ci.yml` runs lint, tests and build on every pull request, and deploys on merge to `main`. It logs in to AWS with GitHub OIDC, so no AWS keys are stored in GitHub. It will also add a request ID in every log line, a metric for failed extraction jobs, and a note in the README about daily LLM spend.

Remember: nothing is pushed to GitHub without your OK.

---

## Extra: RAG over company policies ✅

**Goal:** Let the AI answer using your company's own rules (pricing, refunds, data, AI usage) from uploaded documents.

### Training vs fine-tuning vs RAG

| | What changes | Can we do it with Claude? |
| --- | --- | --- |
| **Training** | Building the model's brain from scratch, using huge amounts of text | No, only Anthropic does this |
| **Fine-tuning** | Adjusting an existing model's brain with your examples | Not for these Claude models, and not needed for documents |
| **RAG** (Retrieval-Augmented Generation) | Nothing in the model. For each question we **find** the right passages and **give** them to Claude together with the question | **Yes, this is what we built** |

RAG is like an open-book exam: Claude doesn't memorise your policies, it looks them up every time. Edit a policy, re-upload it, and the next answer uses the new version.

### The RAG flow in this app

```
UPLOAD (once per document)                         ASK (every question)
policy.pdf                                         "Do we use client data to train AI?"
  │ 1. extract text      lib/documentText.ts         │ 5. Research agent calls search_policies
  ▼                                                  ▼
plain text                                         question → embed (or keywords)
  │ 2. cut into chunks   lib/chunking.ts             │ 6. find closest chunks  ai/policyStore.ts
  ▼                                                  ▼
~10 chunks of ~1000 characters                     top 5 passages + document title
  │ 3. embed (optional)  ai/embeddings.ts            │ 7. Claude reads them and answers,
  ▼                                                  ▼    quoting the policy
4. save: documents + document_chunks tables        answer in the Ask tab
```

### Two kinds of search

| Mode | Needs | Finds |
| --- | --- | --- |
| **Keyword** (default) | nothing | Chunks containing the same words. "money back" does **not** find "refunds". |
| **Meaning** (embeddings) | `VOYAGE_API_KEY` in `.env` | Chunks with similar **meaning**. "money back" **does** find the refunds section. |

An **embedding** is a list of 1024 numbers that describes what a text means. Similar meanings give similar numbers. The database stores them in a `vector` column (the **pgvector** extension) and finds the closest ones with **cosine distance**.

Anthropic doesn't make an embedding model. **Voyage AI** is the one Anthropic recommends. To turn it on:
1. Create a free account at https://www.voyageai.com and create an API key.
2. In `.env`, set `VOYAGE_API_KEY=pa-...`, then restart `npm run dev`.
3. **Re-upload** your documents. Only documents uploaded while the key is set get embeddings; the Policies page shows "by meaning" or "by keyword" for each one.

### Files

| File | Why |
| --- | --- |
| `apps/api/src/lib/documentText.ts` | Reads text from PDF (`unpdf`), Word (`mammoth`), .txt and .md |
| `apps/api/src/lib/chunking.ts` | Cuts text into ~1000-character chunks with a 150-character overlap |
| `apps/api/src/ai/embeddings.ts` | Calls Voyage AI to turn text into embeddings |
| `apps/api/src/ai/policyStore.ts` | `ingestDocument` (save) and `searchPolicies` (meaning or keyword search) |
| `apps/api/src/ai/researchTools.ts` | New `search_policies` tool for the Research agent (read-only role) |
| `apps/api/src/routes/documents.ts` | `GET/POST /api/documents`, `DELETE /api/documents/:id`, `POST /api/documents/search` |
| `apps/web/src/pages/PoliciesPage.tsx` | Upload, list, delete and **Test search** (shows exactly what the AI would get) |
| `apps/api/drizzle/0005_policy_documents.sql` | `documents` + `document_chunks` tables, the vector extension and the agent_reader grant |
| `docs/sample-policies/ai-platform-usage-policy.md` | A sample US AI SaaS usage policy to test with (not legal advice) |

### Safety choices

- Policies are per account: other users can never search yours (tested).
- Only the **Ask** tab (Research agent) uses them, never the customer interview, so internal rules aren't shown to customers.
- The agent searches as the **read-only** `agent_reader` role, like its other tools.

**Try it:** open **Policies** in the top menu and upload `docs/sample-policies/ai-platform-usage-policy.md`. Use **Test search** with "refund", then "money back", and compare. Then, in a study's Ask tab, ask: *"According to our policy, do we use client data to train AI?"*

**Check it:** `npm test` → `policies.test.ts` covers PDF reading, chunking, keyword search, meaning search (with a fake embedding model), the agent's tool under the read-only role, privacy between accounts, and delete.

---

## When things go wrong

| Problem | What to try |
| --- | --- |
| `Invalid environment variables: JWT_SECRET...` | Set a 32+ character `JWT_SECRET` in `.env`. |
| AI features say "ANTHROPIC_API_KEY is not set" | Add your key to `.env` and restart `npm run dev`. |
| PGlite errors, or the seed hangs | Another process has the database open. Stop `npm run dev` first. To start completely fresh, delete `apps/api/.data`. |
| "This study is not accepting interviews" | Click **Activate** on the study page. |
| `Cannot find module './x.js'` | Relative imports in the backend must end in `.js`. |
| `require is not defined` | Use `import`, never `require` (ESLint blocks it). |
| Port 3000 or 5173 already in use | Close the old terminal, or change `PORT` in `.env`. |
| Tests fail after editing `schema.ts` | Run `npm run db:generate -w @insightpulse/api` to create the migration. |
| Anything else | Copy the **full** error into Claude Code: "I ran X and got this. Explain what it means and fix it." Then ask "why did it happen?" |

---

## Exercises to learn the code

Try these yourself (or with Claude Code in plan mode). Each one touches several layers of the app.

1. **Easy:** add a 9th seed vendor quote and re-run `npm run db:seed`. Where does it show up?
2. **Easy:** change the interviewer's greeting in `routes/public.ts` → `openingMessage()`.
3. **Medium:** add a "Last 7 days" option to `RANGES` in `StudyPage.tsx`.
4. **Medium:** add a `negative_quotes` research tool to `researchTools.ts`. You'll need its zod schema, its tool description and a `case` in the switch.
5. **Medium:** show the total number of signals on the study page. You'll need a new query in `db/queries.ts`, a route, a hook and a component.
6. **Harder:** let researchers delete a study. You'll need a `DELETE /api/studies/:id` route with an ownership check, a test that a second user gets 404, and a button with a confirm step.

Build one, run `npm test`, commit, and move on. 🚀
