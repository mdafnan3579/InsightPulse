# InsightPulse: Beginner's Step-by-Step Build Guide

This guide explains how to build **InsightPulse** from nothing to a running app on AWS. It is written for a beginner. Each step says **what** you build, **why** it matters, **how** to do it, and **how to check** that it works.

It is based on `document.MD.md`, which holds the exact prompts you paste into Claude Code. This file explains what those prompts do and what you should learn at each step.

---

## Table of contents

0. [The big picture](#0-the-big-picture)
1. [Words you need to know](#1-words-you-need-to-know)
2. [Install your tools](#2-install-your-tools)
3. [Set up the empty project](#3-set-up-the-empty-project)
4. [How to work with Claude Code](#4-how-to-work-with-claude-code)
5. [Step 1: Plan and repo](#step-1-plan-and-repo)
6. [Step 2: Database](#step-2-database)
7. [Step 3: Backend API](#step-3-backend-api)
8. [Step 4: The four AI agents](#step-4-the-four-ai-agents)
9. [Step 5: Langfuse and OpenTelemetry (watching the AI)](#step-5-langfuse-and-opentelemetry-watching-the-ai)
10. [Step 6: React frontend](#step-6-react-frontend)
11. [Step 7: Tests and evals](#step-7-tests-and-evals)
12. [Step 8: Docker](#step-8-docker)
13. [Step 9: AWS with CDK](#step-9-aws-with-cdk)
14. [Step 10: CI/CD and monitoring](#step-10-cicd-and-monitoring)
15. [Final checklist](#final-checklist)
16. [When things go wrong](#when-things-go-wrong)

---

## 0. The big picture

### What the app does

InsightPulse is a small **AI research tool**. A researcher wants to learn what experts think about some vendors (companies). Instead of doing every interview by hand, an AI does the interview and then turns the answers into charts.

The flow has six parts:

| # | Part | What happens | Who uses it |
| --- | --- | --- | --- |
| 1 | **Study** | The researcher signs up, creates a study (a topic plus 5 to 8 questions) and gets a share link. | Researcher |
| 2 | **Interview** | An expert opens the link (no account needed). An AI asks the questions one by one and asks a follow-up if an answer is vague. When it is finished, the AI writes `<<DONE>>`. | Expert |
| 3 | **Extraction** | In the background, another AI reads the finished interview and pulls out "signals": vendor name, sentiment (-1 bad to +1 good), purchase intent and a quote. | Runs automatically |
| 4 | **Dashboard** | Charts of sentiment over time per vendor, a vendor table and the transcripts. | Researcher |
| 5 | **Ask** | The researcher types a question like "Which vendors are losing customers?" and an AI answers using the database. | Researcher |
| 6 | **Weekly brief** | Every Monday an AI writes a short summary for each study. | Runs automatically |

### How the pieces fit together

```text
   Researcher's browser            Expert's browser
           │                              │
           ▼                              ▼
   ┌─────────────────────────────────────────────┐
   │      React web app  (apps/web)              │
   └─────────────────────────────────────────────┘
                        │  HTTP requests (/api/...)
                        ▼
   ┌─────────────────────────────────────────────┐
   │      API server  (apps/api, Express)        │──► Claude (Interviewer, Research)
   └─────────────────────────────────────────────┘
          │                         │
          ▼                         ▼  "please extract this interview"
   ┌──────────────┐          ┌──────────────┐
   │  PostgreSQL  │◄─────────│ Redis queue  │
   │  (database)  │          │  (BullMQ)    │
   └──────────────┘          └──────────────┘
          ▲                         │
          │                         ▼
          │                 ┌──────────────┐
          └─────────────────│   Worker     │──► Claude / Qwen (Extraction, Report)
                            └──────────────┘

   Everything sends "traces" to Langfuse + Jaeger so you can see what happened.
```

### The four AI agents

An **agent** here is simply a piece of code that calls an AI model with a specific job.

| Agent | Job | Default model | Where it runs |
| --- | --- | --- | --- |
| Interviewer | Chats with the expert, streams replies | Claude Sonnet 5.5 | API request |
| Extraction | Turns a transcript into structured signals | Claude Haiku 5.5 (or Qwen) | Background worker |
| Research | Answers researcher questions with read-only database tools | Sonnet 5.5 (Opus 5.5 for "deep" answers) | API request |
| Report | Writes the weekly brief | Sonnet 5.5 | Scheduled background job |

---

## 1. Words you need to know

Don't worry about knowing all of these deeply now. Come back here when a word confuses you.

| Word | Simple meaning |
| --- | --- |
| **Node.js** | Lets you run JavaScript outside a browser, on a server. We use Node 24. |
| **TypeScript** | JavaScript with types. It catches mistakes before the code runs. |
| **npm** | Node's package manager. It downloads libraries (`npm install`). |
| **Monorepo / workspaces** | One Git repo that holds several projects (API, web, shared code). |
| **ES `import`** | The modern way to load code: `import x from "y"`. We never use the old `require()`. |
| **API** | The server that the browser talks to, using URLs like `/api/studies`. |
| **Express** | A popular Node library for building APIs. |
| **PostgreSQL (Postgres)** | The database where all data is stored in tables. |
| **Drizzle** | A TypeScript tool to define database tables and run queries. |
| **Migration** | A file that changes the database structure (for example, "create table studies"). |
| **Seed** | A script that fills the database with demo data. |
| **Redis** | A very fast in-memory store. We use it for the job queue and rate limiting. |
| **BullMQ** | A job queue on top of Redis. The API adds a job; the worker does it later. |
| **Worker** | A separate process that does slow background jobs. |
| **Zod** | A library that checks data has the right shape (for example, "sentiment must be a number from -1 to 1"). |
| **JWT** | A signed token that proves who is logged in. We store it in a cookie. |
| **Streaming** | Sending the AI reply word by word, so the user sees it type out live. |
| **LLM** | Large Language Model, the AI (Claude, Qwen). |
| **Tool call** | When the AI asks your code to run a function (for example, "query the database") and use the result. |
| **Langfuse** | A website that shows every AI call: prompt, answer, tokens, cost, speed. |
| **OpenTelemetry (OTel)** | A standard way to record "traces" (what happened, in what order, how long). |
| **Trace / span** | A trace is one whole request; spans are the steps inside it. |
| **Jaeger** | A local tool to view traces. |
| **Eval** | A test that scores how good the AI's answers are. |
| **Docker** | Packs your app and everything it needs into an "image" that runs the same anywhere. |
| **docker compose** | Starts several containers together (database, Redis, API...). |
| **AWS** | Amazon's cloud. We run the app there. |
| **CDK** | Write AWS infrastructure as TypeScript code instead of clicking in the console. |
| **CI/CD** | GitHub automatically tests (CI) and deploys (CD) your code on every push. |

---

## 2. Install your tools

Install these once on your computer.

| Tool | Why | How to check it's installed |
| --- | --- | --- |
| **Node.js 24** | Runs the code | `node -v` shows `v24.x` |
| **Git** | Saves versions of your code | `git --version` |
| **Docker Desktop** | Runs Postgres, Redis and later the app | `docker --version` |
| **Claude Code** | Writes the code with you | `claude --version` |
| **VS Code** (optional) | Code editor | open it |
| **AWS CLI** (step 9) | Talk to AWS | `aws --version` |
| **AWS CDK** (step 9) | Deploy infrastructure | `npx cdk --version` |

Accounts you will need (some only later):

- **Anthropic** API key (for Claude) – needed from Step 4.
- **Langfuse** account (free cloud tier is fine) – needed from Step 5.
- **Qwen** endpoint (optional) – an OpenAI-compatible URL, key and model id.
- **GitHub** account – for the repo and CI/CD (Step 10).
- **AWS** account – for deployment (Step 9). Set a **$50 monthly budget alert first**.

> 🔐 **Golden rule:** API keys go in a `.env` file that is **never** committed to Git. Only `.env.example` (with empty values) is committed.

---

## 3. Set up the empty project

1. Create an empty folder and make it a Git repo:

   ```bash
   mkdir insightpulse
   cd insightpulse
   git init
   ```

2. Create a `docs` folder and put your original guide in it:
   - `docs/GUIDE.md` – your original InsightPulse guide (this is the "spec": the detailed description of every phase).
   - `docs/OBSERVABILITY.md` – the "Langfuse, OTel and models" tab exported to Markdown.

3. Make your first commit:

   ```bash
   git add .
   git commit -m "docs: add guide and observability spec"
   ```

---

## 4. How to work with Claude Code

You build the whole project in **ten prompts**, one per step. For each step, repeat this loop:

```text
 ┌──────────────────────────────────────────────────────────┐
 │ 1. Run `claude` in the repo root                          │
 │ 2. Press Shift+Tab to switch to PLAN MODE                 │
 │ 3. Paste the prompt for this step (from document.MD.md)   │
 │ 4. READ the plan Claude shows you. Ask questions if       │
 │    something is unclear. Then approve it.                 │
 │ 5. Let Claude write the code and run the commands         │
 │ 6. Do the "Check" for this step yourself                  │
 │ 7. Commit:  git add . && git commit -m "feat: ..."         │
 │ 8. Type /clear to start fresh for the next step           │
 └──────────────────────────────────────────────────────────┘
```

Why this way?

- **Plan mode** lets you see what Claude will do before it changes files. This is how you learn.
- **One step at a time** keeps each change small, so a mistake is easy to find.
- **Commit after each step** gives you a safe point to go back to (`git log`, `git diff`).
- **`/clear`** gives Claude a clean memory; it re-reads `CLAUDE.md` and `docs/` each time.

> 💡 **Beginner tip:** After each step, ask Claude "Explain the files you just created, one by one, like I'm a beginner." This is the fastest way to learn the code.

> ⚠️ The prompts were not tested against real Anthropic, Langfuse or AWS accounts, so expect small fixes in Steps 5, 9 and 10. That is normal: tell Claude the error message and ask it to fix it.

---

## Step 1: Plan and repo

**Goal:** Write the project rules and plan, and create the empty folder structure.

### What gets created

| File / folder | What it is |
| --- | --- |
| `CLAUDE.md` | Rules for Claude: TypeScript, ES `import` only, Node 24, imports end in `.js`, zod for validation, small commits (`feat:` / `fix:`). |
| `docs/PLAN.md` | User stories, data model (tables and columns) and the API table (every URL). |
| `apps/api/` | The backend server. |
| `apps/web/` | The React frontend. |
| `packages/shared/` | Code used by both (for example, zod schemas and types). |
| `infra/` | AWS CDK code (filled in Step 9). |
| `tsconfig.base.json` | Shared TypeScript settings. |
| ESLint + Prettier | Tools that check and format code style. |
| `.gitignore` | Tells Git which files to ignore (like `.env`, `node_modules`). |
| `.env.example` | A template of the environment variables, with no real secrets. |
| `config.ts` | Reads environment variables and checks them with zod. |
| `README.md` | How to run the project. |

### Important fix included

The original data model mentions `studies.status`, but the schema forgot it. We add a `status` column with three values: **draft**, **active**, **closed**.

### Do it

Paste **Prompt 1** from `document.MD.md`.

### Check

```bash
npm install
npm run lint
npm run typecheck
```

All pass → commit: `git commit -m "feat: scaffold monorepo"`.

### What you learned

How a monorepo is organized, and why a `CLAUDE.md` with clear rules makes AI coding more consistent.

---

## Step 2: Database

**Goal:** Run Postgres and Redis locally and create the tables.

### What gets created

- `docker-compose.yml` with **postgres:17** and **redis:7**.
- **Drizzle schema**: the tables (users, studies, questions, interviews, messages, signals...).
- **Migrations**: SQL files that create the tables.
- **Seed script**: a demo user, one study and about 30 signals spread over 90 days (so charts have data).
- **`agent_reader` role**: a special database user that can only **read**. The Research agent uses it later so the AI can never change or delete data.
- A **Vitest** test that runs the migrations and checks the seed data.

### Why the read-only role matters

The AI writes database queries for you. If it made a mistake (or someone tricked it), a normal user could delete data. A read-only role makes that impossible. This is called **least privilege**.

### Do it

Paste **Prompt 2**. Claude will show you the generated SQL before committing. **Read it.** You should see `CREATE TABLE` statements that match `docs/PLAN.md`.

### Check

```bash
docker compose up -d      # start Postgres and Redis in the background
npm run db:migrate        # create tables (script name may differ; see README)
npm run db:seed           # add demo data
npm test                  # run the database test
```

Tip: `docker compose ps` shows whether the containers are running.

---

## Step 3: Backend API

**Goal:** Build the server that handles sign-up, login, studies and the start of an interview.

### What gets created

| Piece | What it does |
| --- | --- |
| `createApp()` | Builds the Express app (separate from starting it, so tests can use it). |
| `server.ts` | Starts the server, and shuts down cleanly (**graceful shutdown**) when stopped. |
| `errors.ts` | Every error is returned as `{ code, message }`. |
| JWT cookie auth | Sign up / log in; the token is stored in a cookie. |
| Studies routes | Create/list/view studies. **Ownership checks**: you can only see your own studies. |
| Keyset pagination | Loads lists page by page, using `id` as a tie-breaker so items never repeat. |
| Public interview-start route | Lets the expert start an interview with no account. |
| `/health` | Returns OK if the server is alive (used by Docker and AWS). |
| Rate limiting | Limits requests on `/api/auth` and `/api/public`, using Redis. Stops abuse. |

### Important fixes included

- **Duplicate email:** signing up twice with the same email used to crash with a 500 error. Now it returns **409 `email_taken`** (Postgres error code `23505`).
- **`.env` loading:** scripts run with `node --env-file=.env` so your variables are actually read.

### Do it

Paste **Prompt 3**.

### Check

```bash
npm test
```

The **Supertest** tests check: login works, bad input is rejected, and a **second user gets 404** when trying to see the first user's study.

### Try it by hand (optional)

```bash
npm run dev -w apps/api
curl http://localhost:3000/health
```

(Port may differ; see the README Claude wrote.)

---

## Step 4: The four AI agents

**Goal:** Add the AI. This is the heart of the project.

### 4a. Model registry (`src/ai/models.ts`)

Instead of one model for everything, each task has its own model:

| Task | Model |
| --- | --- |
| interviewer, agent, report | `claude-sonnet-5-5` |
| extraction | `claude-haiku-5-5` (cheap and fast) |
| agentDeep | `claude-opus-5-5` (smartest, for "deep" answers) |
| judge | Qwen |

- You can override any one with an env variable, like `MODEL_EXTRACTION=qwen`.
- **`withFallback`**: if a model is busy (HTTP **429** too many requests or **529** overloaded), it retries once on a backup model.

### 4b. Qwen provider (`src/ai/providers/qwen.ts`)

Qwen is a second AI provider. It uses the `openai` npm package pointed at an OpenAI-compatible URL. The URL, key and model id come from `QWEN_BASE_URL`, `QWEN_API_KEY`, `QWEN_MODEL`. Nothing is hard-coded.

### 4c. The Interviewer (streaming chat)

1. The expert sends a message → it is saved in the database.
2. The API calls Claude with the conversation so far and **streams** the reply back.
3. When all questions are answered, Claude writes `<<DONE>>`, and the interview is marked **completed**.

Fixes included:
- `max_tokens` is **1024** (400 was too small: thinking could use all of it before any text appeared).
- If the Claude call fails, return **502** and **delete** the user message just saved, so a retry doesn't create a duplicate.

### 4d. The queue and the Extraction worker

```text
Interview completed ──► API adds job to BullMQ (jobId = interviewId)
                                     │
                                     ▼
                       Worker picks up the job
                                     │
                       Extraction agent reads transcript
                                     │
                       Zod checks the output shape
                                     │
                 Grounding filter: drop any quote NOT found in the transcript
                                     │
                       Save signals in Postgres (one transaction)
```

- Using `jobId = interviewId` means the same interview can't be queued twice.
- The **grounding filter** stops the AI from inventing quotes (called "hallucination").
- A **transaction** means either all signals are saved or none are.
- Claude extraction uses a **forced tool call** (the AI must reply in a fixed format), so we pass `thinking: { type: "disabled" }`; forced tool calls don't work with thinking.

### 4e. The Research agent (`POST /api/studies/:id/ask`)

- The researcher asks a question.
- Claude can call **database tools** (functions your code defines). Your code runs them as the read-only **`agent_reader`** role, limited to that one study.
- Maximum **6 steps** (tool calls), so it can't loop forever.
- `deep: true` uses Opus instead of Sonnet.

### 4f. The Report agent

- A new `reports` table (with a migration).
- A **repeatable BullMQ job** every Monday: for each active study, it uses the research tools and saves a brief (top vendors, sentiment change, three quotes).
- `GET /api/studies/:id/reports` returns them.

### 4g. Logging

Every AI call logs `response.usage` (tokens used), so you can track cost.

### Do it

Paste **Prompt 4**. It's the biggest step, so read the plan carefully.

> 🧪 Tests **mock** (fake) both Claude and Qwen. They never call a real API, so tests are free and fast.

### Check

- `npm test` passes.
- A test tries an `INSERT` as the research agent and **gets an error** (proves it's read-only).
- You can trigger the Report job by hand and a brief is saved.
- Optional real test: put your `ANTHROPIC_API_KEY` in `.env`, start API + worker, and run an interview with curl.

---

## Step 5: Langfuse and OpenTelemetry (watching the AI)

**Goal:** See everything the AI does: prompts, answers, tokens, cost, time.

### Why

AI apps are hard to debug because the AI's output changes. **Observability** lets you open one interview and see every step, from the API, through the queue, into the worker.

### What gets created

- Packages installed with **pinned versions** (Langfuse SDK v6 needs OpenTelemetry SDK below 0.300, so don't upgrade them).
- `src/instrumentation.ts`: starts tracing. It must load **before** your app, with `node --import`, from **compiled JavaScript** (the `tsx` dev runner breaks this). Dev script: build with `tsc`, then `node --watch --import ./dist/instrumentation.js`.
- `LangfuseSpanProcessor` with a `shouldExportSpan` rule that keeps Claude spans (from `@arizeai/openinference`). Without it, Claude calls don't reach Langfuse.
- **Privacy:** emails and phone numbers are masked before they are sent.
- Traces are **flushed** (sent) on shutdown (SIGTERM).
- Interviewer, extraction and agent are wrapped in `startActiveObservation`, and `userId` / `sessionId` are attached.
- **BullMQOtel** connects the API trace to the worker trace, so the whole interview is **one trace**.
- The four **system prompts** move into Langfuse **prompt management** (edit prompts without redeploying), with a local fallback if Langfuse is down.
- **Jaeger** is added to docker-compose to view traces locally.

### Do it

1. Create a Langfuse project and put its keys in `.env`.
2. Paste **Prompt 5**.

### Check

Run one interview, then open Langfuse: it should show as **one trace**, with the worker job inside it. Also open Jaeger (usually http://localhost:16686).

> ⚠️ This step was not tested against a real Langfuse account. If traces don't appear, give Claude the exact error or what you see.

---

## Step 6: React frontend

**Goal:** Build the screens people actually use.

### What gets created

| Piece | What it does |
| --- | --- |
| Vite proxy | In development, sends `/api` requests from the web app to the API server. |
| `api()` wrapper | One function for all requests, with error handling. |
| Router | Different pages for different URLs. |
| TanStack Query hooks | Load and cache data from the API. |
| Login & studies screens | Sign up, log in, list and create studies. |
| Study page | Copy share link, date range, vendor table, transcripts with "Load more", **SentimentChart**. |
| InterviewPage | The expert's streaming chat. Hides `<<DONE>>` from the text. |
| States | Loading, empty and error messages on every screen. |
| Weekly signals endpoint | `GET /api/studies/:id/signals/weekly` groups data by week (`date_trunc`), so the chart gets about 50 rows instead of thousands. |
| Ask box | Ask a question, with a "Deep answer" checkbox. |
| Thumbs up/down | Feedback on each answer, saved as a **Langfuse score**. |
| Reports tab | Shows the latest weekly brief. |

### Do it

Paste **Prompt 6**.

### Check

```bash
npm run build
npm run dev        # start API and web (see README)
```

In the browser: **sign up → create a study → copy the link → open it in a private window → finish an interview → see the signals on the dashboard.**

---

## Step 7: Tests and evals

**Goal:** Prove the code works, and measure how good the AI is.

### Two kinds of checking

| Kind | Question it answers | Example |
| --- | --- | --- |
| **Tests** | Does the code work? | "Signup returns 409 for a duplicate email." |
| **Evals** | Is the AI good? | "Out of 10 transcripts, how many vendors did extraction find correctly?" |

### What gets created

- Unit tests and API tests against a separate test database (`insightpulse_test`), with a mocked LLM.
- `evals/cases.json`: **10 hand-written transcripts** with the correct answers.
- A **Langfuse experiment**: a dataset, `runExperiment` with:
  - a **vendor-recall** evaluator (did it find the right vendors?),
  - an **LLM judge** (Qwen grades the answer; its JSON is checked with zod).
- `npm run eval` runs it. The score goes in the README.

### Do it

Paste **Prompt 7**.

### Check

```bash
npm test          # all tests pass
npm run eval      # creates a dataset run in Langfuse
```

---

## Step 8: Docker

**Goal:** Run the whole app with one command, the same way it will run in the cloud.

### What gets created

- A **multi-stage** `apps/api/Dockerfile`: one stage builds the code, a smaller final stage runs it. The **same image** runs both the API and the worker (only the start command differs).
- `.dockerignore` so `node_modules` and `.env` don't get copied into the image.
- `migrate.ts` to run migrations inside the container.
- `api`, `worker` and `jaeger` services in `docker-compose.yml`.
- `ENV NODE_OPTIONS="--import ./dist/instrumentation.js"` so tracing starts first.

### Important fix included

`npm ci -w ...` can fail if other workspaces' `package.json` files are missing. So the Dockerfile copies **every** workspace's `package.json` before `npm ci`.

### Do it

Paste **Prompt 8**.

### Check

```bash
docker compose up --build
curl http://localhost:3000/health
```

Push one interview through, then see its trace in Jaeger. The whole stack runs from **one command**.

---

## Step 9: AWS with CDK

**Goal:** Describe the cloud setup in code, and preview it. **Don't deploy yet.**

> 💸 **Before anything else:** create a **$50 monthly AWS budget alert** in the AWS console (Billing → Budgets). Cloud resources cost money while they run.

### What the AWS setup contains

| AWS service | Plain meaning | Used for |
| --- | --- | --- |
| **VPC** | Your private network in AWS | Keeps the database off the public internet |
| **RDS Postgres 17** | Managed Postgres | The database |
| **ElastiCache** | Managed Redis | The queue |
| **ECS** | Runs Docker containers | API and worker |
| **Load balancer** | Front door for the API | Sends traffic to the API containers |
| **S3 + CloudFront** | File storage + global fast delivery | Hosts the React app (with SPA rewrite so page refresh works) |
| **Secrets Manager** | Safe store for keys | Langfuse (and other) keys |
| **ADOT collector** | AWS's OpenTelemetry sidecar | Sends traces to **X-Ray** (image tag is pinned, never `latest`) |
| **CloudWatch alarm + SNS** | Monitoring + email alerts | Emails you when there are 5xx errors |

Also: `config.ts` now builds the database URL from `DB_*` parts, `WEB_ORIGIN` is optional, and "trust proxy" is on (needed behind a load balancer).

### Do it

Paste **Prompt 9**. Claude runs `cdk synth` (generate) and `cdk diff` (show what would change), then **stops**.

### Check

1. **Read the diff yourself.** Ask Claude to explain anything you don't understand.
2. Deploy to a **test** account: `npx cdk deploy`.
3. Secrets tip: when you update a secret with `aws secretsmanager put-secret-value`, send **every** key again, because it replaces the whole JSON.

> ⚠️ Not tested against a real AWS account. Expect to fix small things.

---

## Step 10: CI/CD and monitoring

**Goal:** Every pull request is tested automatically; every merge to `main` deploys automatically.

### What gets created

- `.github/workflows/ci.yml` with two jobs:
  - **test**: lint, tests, build (runs on every pull request).
  - **deploy**: runs on merge to `main`. Uses **GitHub OIDC** to log in to AWS (no long-lived AWS keys stored in GitHub). Runs migrations after deploy.
- A **request ID** in every log line and an `X-Request-Id` header, so you can follow one request through the logs.
- A metric for **failed extraction jobs**.
- A note in the README about **daily LLM spending**.
- The workflow is checked with `actionlint` if installed.

### Do it

1. Push your repo to GitHub.
2. Paste **Prompt 10**.
3. Set up the AWS OIDC role and add its ARN to the GitHub repo settings (Claude will explain exactly).

### Check

Open a pull request → lint, tests and build run. Merge to `main` → it deploys.

---

## Final checklist

- [ ] `npm run lint`, `npm test` and `npm run build` pass from a clean clone.
- [ ] `docker compose up --build` runs the app, and one interview shows as a trace in **both** Jaeger and Langfuse.
- [ ] `npm run eval` has a score recorded in the README.
- [ ] A **$50 monthly AWS budget alert** exists before the first `cdk deploy`.
- [ ] **No keys in Git**: `.env` is ignored; production keys live only in Secrets Manager.
- [ ] Steps 5, 9 and 10 are tested against your real Langfuse, AWS and GitHub accounts.

---

## When things go wrong

| Problem | What to try |
| --- | --- |
| `docker compose up` fails | Is Docker Desktop running? Is port 5432 or 6379 already in use? |
| "Cannot find module ... .js" | With NodeNext, relative imports must end in `.js` even in `.ts` files. |
| `require is not defined` | Use `import`, never `require`. |
| Env variable is `undefined` | Did you start with `node --env-file=.env`? Is the variable in `.env`? |
| Claude API returns 429 / 529 | Busy/overloaded. `withFallback` retries once on a backup model; wait and retry. |
| No traces in Langfuse | Check the keys, check `shouldExportSpan` keeps `@arizeai/openinference` spans, and that `instrumentation.ts` loads first via `--import`. |
| Tests call the real API | They shouldn't. Ask Claude to check the mocks. |
| Lost after a big change | `git diff` shows what changed; `git checkout .` throws away uncommitted changes (careful!). |

### General way to fix any error

1. Copy the **full** error message.
2. Paste it into Claude Code: "I ran `<command>` and got this error. Explain what it means and fix it."
3. Ask "why did this happen?" so you learn, not just fix.

---

## Suggested learning order (if you want to go slower)

If ten big steps feel like too much, split them:

1. Steps 1–3 → you have a normal web backend. Spend time reading this code; it's classic backend development.
2. Step 4 → learn how to call an AI, stream, use tools and queues.
3. Step 6 → learn React by reading the screens.
4. Steps 5 and 7 → learn how to observe and measure AI.
5. Steps 8–10 → learn Docker, cloud and automation.

Good luck. Build one step, understand it, commit it, then move on. 🚀
