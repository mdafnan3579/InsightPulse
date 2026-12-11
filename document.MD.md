# InsightPulse: Build with Claude Code

Dec 11, 2026 · @Mohammed Afnan

## What we are building

InsightPulse is a small AI expert-research platform: experts answer interview questions in a chat, and the app turns their answers into charts and answers for the researcher.

1. **Study:** a researcher signs up, creates a study (a topic and 5 to 8 questions), and gets a share link.
2. **Interview:** an expert opens the link with no account. The Interviewer agent asks the questions one at a time, asks a follow-up when an answer is vague, and streams each reply. Every message is saved. When all questions are covered, the model ends with a `<<DONE>>` marker and the interview is marked completed.
3. **Extraction:** completing an interview adds a job to a Redis queue (BullMQ), so slow LLM work never blocks a request. A worker runs the Extraction agent, which returns signals: vendor, sentiment from -1 to 1, purchase intent and a supporting quote. Zod checks the output, any quote not found in the transcript is dropped, and the signals go into Postgres.
4. **Dashboard:** the React app charts sentiment over time per vendor, shows a vendor table, and lists transcripts.
5. **Ask:** the researcher types a question such as "Which vendors are losing customers?". The Research agent picks database tools, your code runs them as a read-only role scoped to that study, and the agent answers with quotes.
6. **Weekly brief:** every Monday the Report agent writes a short brief for each study from the same data.

Around that flow:

- **Models:** each agent has its own Claude model, with a fallback if one is overloaded. Qwen runs the judge and can replace Haiku for extraction.
- **Langfuse and OpenTelemetry:** each interview appears as one trace, from the API through the queue to the worker. You see prompts, tokens, cost and latency, collect thumbs up and down, and run evals on saved transcripts.
- **Deploy:** one Docker image runs the API and the worker. AWS CDK sets up RDS, Redis, ECS, CloudFront and S3, and GitHub Actions deploys it.

## How to use this guide

You build InsightPulse with Claude Code in ten prompts, one per phase, using your original guide as the spec. Every prompt uses ES `import`, never `require`.

1. Export your original guide and the "Langfuse, OTel and models" tab to Markdown. Save them in an empty repo as `docs/GUIDE.md` and `docs/OBSERVABILITY.md`.
2. Run `claude` in the repo root and press Shift+Tab to start in plan mode.
3. Paste one prompt, read the plan, then let it run.
4. Check the result, commit, run `/clear`, and move to the next prompt.

Nothing here has run against real Anthropic, Langfuse or AWS accounts, so expect small fixes in prompts 5, 9 and 10.

## Corrections to the original guide

Eight things in the original guide would fail or cause trouble, and the prompts below already fix them. Node 24 is still a supported LTS line as of December 2026, so it stays.

| Where | Problem | Fix |
| --- | --- | --- |
| Phase 1 vs 3 | The data model lists `studies.status`, but the Drizzle schema has no such column. | Add a `status` enum (draft, active, closed). |
| Phase 5 extraction | Haiku 5.5 thinks by default, and a forced `tool_choice` cannot be combined with thinking. | Pass `thinking: { type: "disabled" }`. |
| Phase 5 interviewer | `max_tokens: 400` can be used up by thinking tokens before any text appears. | Raise it to 1024. |
| Phase 2 and 5 | One `LLM_MODEL` and one `LLM_MODEL_CHEAP` cannot express four tasks or a fallback. | A per-task `models.ts` registry with env overrides and a fallback on 429 and 529. |
| Phase 4 signup | A duplicate email hits the unique index and returns a 500. | Catch Postgres error 23505 and return 409 `email_taken`. |
| Phase 5 interview route | If the model call fails, the saved user message stays, and the expert's retry duplicates it. | Return 502 and delete that message. |
| Phase 2 | Nothing loads `.env`; `config.ts` only reads `process.env`. | Run with `node --env-file=.env`. |
| Phase 8 | `npm ci -w ...` can fail the lockfile check when other workspaces' `package.json` files are missing. | Copy every workspace's `package.json` before `npm ci`. |

## The four agents

The app has four AI agents, each with its own job and model. Qwen runs the judge and can replace Haiku for extraction.

| Agent | Job | Default model | Runs in |
| --- | --- | --- | --- |
| Interviewer | Chats with the expert and streams follow-up questions | Sonnet 5.5 | API request |
| Extraction | Turns a finished transcript into structured signals | Haiku 5.5, or Qwen | BullMQ worker |
| Research | Answers a researcher's question using read-only database tools | Sonnet 5.5, Opus 5.5 for deep answers | API request |
| Report | Writes a weekly brief per study: top vendors, sentiment change, three quotes | Sonnet 5.5 | Scheduled BullMQ job |

Qwen connects through an OpenAI-compatible endpoint. Its base URL, key and model id come from environment variables, so no Qwen model name is hard-coded.

## The ten prompts

Paste each prompt as written. The line after it says what to check before you commit.

### 1. Plan and repo

```text
Read docs/GUIDE.md fully; it is the spec. Do Phases 1 and 2 only.
1. Write CLAUDE.md: TypeScript with ES import only (never require), Node 24, NodeNext relative imports end in .js, zod for validation, small commits (feat: and fix:).
2. Write docs/PLAN.md: user stories, data model (add studies.status: draft, active or closed), API table.
3. Scaffold the npm-workspaces monorepo as in Phase 2: apps/api, apps/web, packages/shared, infra, tsconfig.base.json, ESLint flat config, Prettier, .gitignore, .env.example, zod-checked config.ts, README.
4. Run npm install, lint and typecheck. Commit.
```

Check: lint and typecheck pass.

### 2. Database

```text
Do Phase 3 of docs/GUIDE.md: docker-compose with postgres:17 and redis:7, the Drizzle schema (with studies.status), client, drizzle.config.ts, generated migrations, a seed script (demo user, one study, about 30 signals over 90 days), and the custom migration for the read-only agent_reader role. Add a Vitest test that migrates and checks the seed. Show me the generated SQL before you commit.
```

Check: `docker compose up -d` then migrate and seed run clean.

### 3. Backend API

```text
Do Phase 4: createApp(), server.ts with graceful shutdown, errors.ts, JWT cookie auth, studies routes with ownership checks and keyset pagination (id as tie-breaker), the public interview-start route, /health.
Also: signup returns 409 { code: "email_taken" } on a duplicate email (Postgres 23505); every error is { code, message }; rate limiting with express-rate-limit and rate-limit-redis on /api/auth and /api/public; zod schemas and inferred types in packages/shared; scripts that run the API with node --env-file=.env.
Write Supertest tests for auth, validation and ownership (a second user gets 404). Run them.
```

Check: tests pass.

### 4. AI: the four agents

```text
Do Phase 5 of docs/GUIDE.md with these changes. The app has four agents: Interviewer (streaming chat), Extraction (forced tool call in the BullMQ worker), Research (read-only database tools, 6-step cap) and Report (a weekly job that writes a brief per study: top vendors, sentiment change, three supporting quotes).
- Replace LLM_MODEL and LLM_MODEL_CHEAP with src/ai/models.ts: a per-task registry (interviewer, agent and report claude-sonnet-5-5; extraction claude-haiku-5-5; agentDeep claude-opus-5-5; judge Qwen), MODEL_<TASK> env overrides, and withFallback that retries once on a fallback model for 429 and 529.
- Add Qwen as a second provider in src/ai/providers/qwen.ts, using the openai package against an OpenAI-compatible endpoint. Read QWEN_BASE_URL, QWEN_API_KEY and QWEN_MODEL from env; hard-code no model id. MODEL_EXTRACTION=qwen switches extraction to it. Qwen output is still parsed as JSON and checked with zod, and the quote grounding filter still runs.
- Claude extraction uses a forced tool_choice, so pass thinking: { type: "disabled" }. Interviewer max_tokens is 1024.
- If the interviewer model call fails, return 502 and delete the user message just saved.
- Build the streaming interviewer, the BullMQ queue (jobId = interviewId), the extraction worker (transaction, grounding filter), the research agent with read-only agent_reader tools, POST /api/studies/:id/ask (deep: true uses agentDeep), and SIGTERM shutdown for the worker.
- Build the Report agent: a reports table with a migration, a BullMQ repeatable job every Monday that calls the research tools and saves a brief for each active study, and GET /api/studies/:id/reports.
- Log response.usage on every call.
Mock both the Anthropic SDK and the Qwen client in tests. Never call a real API.
```

Check: tests pass; the research agent cannot write (a test tries an INSERT and expects an error); the Report job can be triggered by hand and saves a brief.

### 5. Langfuse and OpenTelemetry

```text
Read docs/OBSERVABILITY.md and do Steps 1 to 5. Hard rules:
- Install @langfuse/tracing, @langfuse/otel, @langfuse/client, @opentelemetry/sdk-node ~0.223.2, @opentelemetry/auto-instrumentations-node ~0.81.2, @opentelemetry/exporter-trace-otlp-http ~0.223.2, @arizeai/openinference-instrumentation-anthropic and bullmq-otel. Langfuse SDK v6 needs OTel SDK below 0.300, so do not upgrade past the pins.
- src/instrumentation.ts loads with node --import and runs from compiled JS even in dev, because tsx breaks the OTel ESM hook. Dev script: tsc, then node --watch --import ./dist/instrumentation.js.
- LangfuseSpanProcessor needs a shouldExportSpan that also keeps spans from @arizeai/openinference; without it Claude calls never reach Langfuse. Mask emails and phone numbers. Flush on SIGTERM.
- Wrap interviewer, extraction and agent in startActiveObservation, use propagateAttributes for userId and sessionId, and pass BullMQOtel as telemetry to both Queue and Worker.
- Move the four system prompts into Langfuse prompt management with a seed script, labels and a local fallback. Add Jaeger to docker-compose.
Test with a fake Anthropic server: send one interview message and list the exported span names.
```

Check: one interview shows as one trace in Langfuse, with the worker job under it.

### 6. React frontend

```text
Do Phase 6: Vite proxy, api() wrapper, router, TanStack Query hooks, login and studies screens, the study page (copy link, date range, vendor table, transcripts with Load more, SentimentChart), the streaming InterviewPage (strip <<DONE>> from visible text), loading, empty and error states.
Also: a GET /api/studies/:id/signals/weekly endpoint using date_trunc so the chart gets about 50 rows; an Ask box with a "Deep answer" checkbox; thumbs up and down on each answer, posting to a feedback route that creates a Langfuse score. Add Vitest tests for the week grouping and the stream parser. Add a Reports tab on the study page showing the latest weekly brief. Run npm run build.
```

Check: you can sign up, create a study, and finish an interview in the browser.

### 7. Tests and evals

```text
Do Phase 7: unit tests, API tests against insightpulse_test, a mocked LLM, and the extraction eval over 10 hand-written transcripts in evals/cases.json. Then add the Langfuse experiment from docs/OBSERVABILITY.md Step 6: a dataset, runExperiment with the vendor-recall evaluator and the LLM judge (validate the judge's JSON with zod), and npm run eval. Put the score in the README.
```

Check: `npm test` passes; `npm run eval` creates a dataset run in Langfuse.

### 8. Docker

```text
Do Phase 8: a multi-stage apps/api/Dockerfile (one image for API and worker), .dockerignore, migrate.ts, and api, worker and jaeger services in docker-compose. Copy every workspace's package.json before npm ci. Set ENV NODE_OPTIONS="--import ./dist/instrumentation.js". Run docker compose up --build, curl /health, push one interview through the worker, and show me the trace in Jaeger.
```

Check: the stack runs from one command.

### 9. AWS with CDK

```text
Do Phase 9 in infra/: config.ts built from DB_* parts (WEB_ORIGIN optional, trust proxy on), and the CDK stack (VPC, RDS Postgres 17, ElastiCache, ECS API and worker, load balancer, S3 plus CloudFront with the SPA rewrite). Add: Langfuse keys in Secrets Manager; OTEL settings in the task environment; an ADOT collector sidecar on both tasks (pin the image tag, not latest) sending traces to X-Ray; a CloudWatch alarm on 5xx to an SNS email topic. Run cdk synth and cdk diff, show me the diff, and stop. Do not deploy.
```

Check: read the diff yourself, then deploy to a test account. When you update a secret with `put-secret-value`, resend every key, because it replaces the whole JSON.

### 10. CI/CD and monitoring

```text
Do Phase 10: .github/workflows/ci.yml with a test job and a deploy job (GitHub OIDC, migrations after deploy), a request ID in every log line and an X-Request-Id header, a failed-extraction-job metric, and a daily LLM spend note in the README. Use current major versions of each action. Lint the workflow with actionlint if it is installed.
```

Check: a pull request runs lint, tests and build; a merge to main deploys.

## Before you call it done

- [ ] `npm run lint`, `npm test` and `npm run build` pass from a clean clone.
- [ ] `docker compose up --build` runs the app, and one interview shows as a trace in both Jaeger and Langfuse.
- [ ] `npm run eval` has a score recorded in the README.
- [ ] A $50 monthly AWS budget alert exists before the first `cdk deploy`.
- [ ] No keys are in git: `.env` is ignored and production keys live only in Secrets Manager.
- [ ] Prompts 5, 9 and 10 are tested against your real Langfuse, AWS and GitHub accounts, since those were not run here.
