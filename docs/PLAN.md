# InsightPulse – Plan

## User stories

### Researcher
1. As a researcher, I can sign up and log in with email and password.
2. As a researcher, I can create a study with a topic, a company name, optional company details and 5 to 8 questions. It starts as **draft**.
3. As a researcher, I can activate a study and copy its share link. I can close it later.
4. As a researcher, I only ever see my own studies (others get 404).
5. As a researcher, I can see a dashboard: sentiment over time per vendor, a vendor table and transcripts.
6. As a researcher, I can ask a question in plain English and get an answer with quotes (optionally a "deep" answer).
7. As a researcher, I can read a weekly brief for each active study.
8. As a researcher, I can give thumbs up / down on AI answers.

### Expert
1. As an expert, I can open a share link without an account and start an interview.
2. As an expert, I see the AI's questions stream in, one at a time, with follow-ups when my answer is vague.
3. As an expert, if a reply fails I can retry without my message being duplicated.

### System
1. When an interview completes, a background job extracts signals (vendor, sentiment, purchase intent, quote).
2. Quotes not found in the transcript are dropped.
3. Every Monday a weekly brief is written for each active study.

## Data model (PostgreSQL)

All ids are `uuid` (default `gen_random_uuid()`), all times are `timestamptz`.

### users
| column | type | notes |
| --- | --- | --- |
| id | uuid | PK |
| email | text | unique (lower-cased) |
| password_hash | text | bcrypt/argon2 hash |
| created_at | timestamptz | default now() |

### studies
| column | type | notes |
| --- | --- | --- |
| id | uuid | PK |
| owner_id | uuid | FK → users.id, on delete cascade |
| topic | text | internal; never shown to people answering |
| company_name | text | who the study is for; the AI may name it |
| company_details | text | internal background notes for the AI interviewer |
| status | enum `study_status` | `draft` \| `active` \| `closed`, default `draft` |
| share_token | text | unique, random, used in the public link |
| created_at | timestamptz | default now() |
| updated_at | timestamptz | default now() |

### questions
| column | type | notes |
| --- | --- | --- |
| id | uuid | PK |
| study_id | uuid | FK → studies.id, cascade |
| position | int | 1..8, unique per study |
| text | text | |

### interviews
| column | type | notes |
| --- | --- | --- |
| id | uuid | PK |
| study_id | uuid | FK → studies.id, cascade |
| status | enum `interview_status` | `in_progress` \| `completed` |
| started_at | timestamptz | default now() |
| completed_at | timestamptz | null until done |

### messages
| column | type | notes |
| --- | --- | --- |
| id | uuid | PK |
| interview_id | uuid | FK → interviews.id, cascade |
| role | enum `message_role` | `user` \| `assistant` |
| content | text | |
| created_at | timestamptz | default now() |

### signals
| column | type | notes |
| --- | --- | --- |
| id | uuid | PK |
| study_id | uuid | FK → studies.id, cascade (denormalised for fast dashboard queries) |
| interview_id | uuid | FK → interviews.id, cascade |
| vendor | text | |
| sentiment | real | CHECK between -1 and 1 |
| purchase_intent | enum `purchase_intent` | `none` \| `low` \| `medium` \| `high` |
| quote | text | must appear in the transcript |
| created_at | timestamptz | default now() |

Index: `(study_id, vendor, created_at)`.

### reports (Step 4)
| column | type | notes |
| --- | --- | --- |
| id | uuid | PK |
| study_id | uuid | FK → studies.id, cascade |
| week_start | date | unique per study |
| body | text | the brief (markdown) |
| created_at | timestamptz | default now() |

### feedback
| column | type | notes |
| --- | --- | --- |
| id | uuid | PK |
| user_id | uuid | FK → users.id |
| study_id | uuid | FK → studies.id |
| answer_id | uuid | id returned by /ask |
| question | text | |
| value | int | +1 or -1 |
| comment | text | optional |
| created_at | timestamptz | |

### Database roles
- App role: full read/write.
- `agent_reader`: `SELECT` only on studies, questions, interviews, messages, signals, reports (not users, not feedback). Used by the Research and Report agents, always inside a READ ONLY transaction.

## API

All errors: `{ "code": string, "message": string }`. Auth = JWT in an httpOnly cookie.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | /health | – | Liveness check |
| POST | /api/auth/signup | – | Create account (409 `email_taken` on duplicate) |
| POST | /api/auth/login | – | Log in, set cookie |
| POST | /api/auth/logout | cookie | Clear cookie |
| GET | /api/auth/me | cookie | Current user |
| GET | /api/studies | cookie | List my studies (keyset pagination: `?cursor=&limit=`) |
| POST | /api/studies | cookie | Create study (topic + 5–8 questions) |
| GET | /api/studies/:id | cookie | One study (404 if not mine) |
| PATCH | /api/studies/:id | cookie | Update topic / status |
| GET | /api/studies/:id/interviews | cookie | Transcripts list (keyset pagination) |
| GET | /api/studies/:id/interviews/:interviewId | cookie | One transcript with messages |
| GET | /api/studies/:id/vendors | cookie | Vendor table: mentions, avg sentiment, high intent, `?from=&to=` |
| GET | /api/studies/:id/signals | cookie | Signals, `?from=&to=` |
| GET | /api/studies/:id/signals/weekly | cookie | Signals grouped by week (Step 6) |
| POST | /api/studies/:id/ask | cookie | Research agent; body `{ question, deep? }` |
| GET | /api/studies/:id/reports | cookie | Weekly briefs |
| POST | /api/feedback | cookie | Thumbs up/down → Langfuse score |
| POST | /api/public/interviews | – | Start interview from `shareToken` (study must be active) |
| GET | /api/public/interviews/:id | – | Resume an interview (transcript + status) |
| POST | /api/public/interviews/:id/messages | – | Send expert message, stream reply (text/plain) |

Rate limited (Redis): `/api/auth/*` and `/api/public/*`.
