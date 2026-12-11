# Enterprise Service Desk

Enterprise Service Desk is a full-stack IT service management application. Employees report problems and ask for things; support teams pick the work up, talk to the requester, and resolve it under clear ownership and access rules. Administrators run the organization and its settings.

<!-- screenshot: employee request list -->

## What it does

**Roles.** There are five roles. *Employees* raise and follow their own requests. *Agents* work the tickets assigned to them; an agent can also lead a team. *Managers* take new tickets from intake, assign them to teams and agents, and see service analytics. *Admins* manage accounts, the organization, categories, routing and business settings. The *super admin* owns the system: technical and security settings, backups, company knowledge and data protection. Every staff role can read every ticket, but only the people working a ticket can change it. Admins read tickets and never change them.

**Ticket lifecycle.** A request is created with a category, description, optional form answers and attachments. Some categories first need the requester's line manager to approve. A new ticket is routed to a responsible manager, who assigns a team and an agent. The agent works it (in progress, waiting for the employee, blocked) and resolves it with a summary. The requester can close it, rate it or reopen it with a reason, which starts a new work cycle. Support can also decline a request, with a reason the requester sees. Response targets follow priority and business hours. Resolved tickets close by themselves after a set time.

**Main features.**
- Requester conversation and private internal notes, attachments with previews, watchers, and subtasks for collaborating teams.
- Live ticket pages that update without a refresh, and presence ("working on it", "viewing", "typing").
- Work queues with sorting by urgency, filters, saved views, bulk actions, reply templates, and linked tickets: duplicates and major incidents.
- In-app and email notifications with per-type settings and one-click unsubscribe.
- A help center with reviewed articles, suggestions while a request is written, and optional AI assistance.
- Analytics for managers, an admin home that lists what needs attention, an audit log and a system health page.
- Two-step sign-in, encrypted daily database backups, and data protection: retention, anonymization, erasure, legal holds, controlled exports and a public privacy notice.

<!-- screenshot: ticket page -->

<!-- screenshot: manager work queue -->

See the [user guide](docs/user-guide.md) for how each role uses the app.

## Tech stack

| Part | Choice | Why |
| --- | --- | --- |
| Frontend | React 19, TypeScript, Vite, React Router, Redux Toolkit | Typed components with fast builds; Redux keeps the session and shared state in one predictable place |
| Forms | React Hook Form, Zod | Validation the same on every form, with little re-rendering |
| Backend | NestJS 11, TypeScript, REST | Modules, guards and DTO validation give each feature one place for its rules |
| Database | PostgreSQL 17, Prisma 7, pgvector, pg_trgm | Relational data with transactions, constraints and triggers; vector and fuzzy search without another service |
| Auth | JWT access tokens in memory, rotating refresh cookie, TOTP two-step sign-in | Short-lived tokens with server-side session revocation |
| Real-time | socket.io, PostgreSQL `LISTEN/NOTIFY` | Signals fire only after a commit and work across several API instances |
| Email | Nodemailer (SMTP) with an outbox table | Emails are sent by a worker that retries, never inside a request |
| Files | Local disk or private Google Cloud Storage | Same storage adapter for both; files only go through signed-in API routes |
| AI (optional) | Gemini | Drafting help, routing and solution suggestions, with quotas; off by default |
| Testing | Jest (unit and end-to-end against a real database), headless Chrome browser flows, axe-core | Tests run against real SQL and a real browser, and check accessibility |
| Tooling | pnpm, ESLint, Prettier, TypeScript | Locked installs (`--frozen-lockfile`) and lint and type checks for both apps |

## Running it locally

**Prerequisites:** Node.js 24 (see `.node-version`), pnpm 11.9.0, PostgreSQL 17 with the pgvector extension (the Docker image `pgvector/pgvector:pg17` works), Git.

```sh
# 1. Install both apps
pnpm install:apps

# 2. Configure: copy the examples and fill in the values
cp server/.env.example server/.env   # DATABASE_URL, JWT_SECRET, INITIAL_SETUP_SECRET, MFA_ENCRYPTION_KEY, ...
cp client/.env.example client/.env   # VITE_API_URL

# 3. Prepare the database
pnpm --dir server exec prisma generate --config prisma7.config.ts
pnpm --dir server exec prisma migrate deploy --config prisma7.config.ts

# 4. Start (two terminals)
pnpm --dir server start:dev          # API on http://localhost:8000
pnpm --dir client dev                # app on http://localhost:3000
```

Open `http://localhost:3000/setup` to create the first super admin with `INITIAL_SETUP_SECRET`. A local mail catcher such as Mailpit receives the activation email. To add demo accounts on a fresh local database, run `pnpm manual-test:seed` with `MANUAL_TEST_DATABASE_URL` set to a dedicated local database named `enterprise_service_desk_manual`.

**Tests and checks:**

```sh
pnpm --dir server lint && pnpm --dir server typecheck
pnpm --dir server test               # unit tests
pnpm --dir server test:e2e           # end-to-end, needs TEST_DATABASE_URL (a separate *_test database)
pnpm --dir client lint && pnpm --dir client build
pnpm --dir client test:phone
pnpm --dir client test:browser       # browser flows with accessibility checks
pnpm --dir client test:a11y          # the same flows plus one accessibility report
```

## Project structure

```text
client/                 React app
  src/pages/            one component per screen
  src/components/       shared UI pieces
  src/services/         API calls, one file per area
  test/                 browser flows (mocked API) and phone tests
server/                 NestJS API
  src/<area>/           one module per area: auth, tickets, approvals, notifications, privacy, ...
  prisma/               schema and migrations
  test/                 end-to-end tests against PostgreSQL
docs/user-guide.md      how to use the app, by role
```
