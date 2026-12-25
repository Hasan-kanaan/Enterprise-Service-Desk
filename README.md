# Enterprise Service Desk (Kino)

A full-stack service desk for large companies. Employees report problems and ask for things, support teams work on them, and administrators run the organization and its settings. Categories and teams are up to the company, so it works for technology, facilities, payroll or anything else people need help with.

![An agent's ticket page with the conversation, status, deadlines and people](docs/images/agent-ticket.png)

**[Read the user guide](docs/user-guide.md)**: how each role uses the app, and every command for the person who runs the server.

Made by Hasan Kanaan, software engineer. See more of my work on **[my portfolio](https://hasan-kanaan.vercel.app)**.

## What it does

- **Tickets:** a conversation with the requester, private notes for support, files, followers, subtasks for other teams, merging of duplicates, and a history of every change.
- **Live pages:** tickets update without a refresh and show who is viewing, typing or editing. Two people can edit one ticket without losing text.
- **Routing and deadlines:** new tickets reach the right team by themselves. Response targets follow priority and business hours.
- **Approvals:** some requests first need the requester's line manager.
- **Help center:** reviewed articles, suggested while someone writes a request.
- **AI, optional:** an assistant that answers from help articles and prepares requests and replies, and suggested solutions for support. It never sends anything by itself.
- **Analytics:** volumes, response times, ratings and backlog per team.
- **Security and privacy:** two-step sign-in, account locks, an audit log, encrypted daily backups, retention, erasure, legal holds and exports.

| Role | What they do |
| --- | --- |
| Employee | Raises and follows their own requests |
| Agent | Works on tickets |
| Manager | Also runs teams, sets priorities and reads the analytics |
| Admin | Runs accounts, the organization, categories and routing. Reads tickets, never changes them |
| Super admin | Also runs system settings, backups, company documents and data protection |

![An employee's list of requests](docs/images/employee-requests.png)

![A manager's team queue](docs/images/manager-queue.png)

## Tech stack

| Part | Choice | Why |
| --- | --- | --- |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS + shadcn/ui, React Router, Redux Toolkit | Typed components with fast builds; Tailwind CSS + shadcn/ui (Radix) give one accessible design system; Redux keeps the session and shared state in one predictable place |
| Forms | React Hook Form, Zod | Validation the same on every form, with little re-rendering |
| Backend | NestJS 11, TypeScript, REST | Modules, guards and DTO validation give each feature one place for its rules |
| Database | PostgreSQL 17, Prisma 7, pgvector, pg_trgm | Relational data with transactions, constraints and triggers; vector and fuzzy search without another service |
| Auth | JWT access tokens in memory, rotating refresh cookie, TOTP two-step sign-in | Short-lived tokens with server-side session revocation |
| Real-time | socket.io, PostgreSQL `LISTEN/NOTIFY` | Signals fire only after a commit and work across several API instances |
| Limits | Valkey (iovalkey) | Sign-in and request limits are shared by every API instance and survive restarts; no data that matters lives there |
| Email | Nodemailer (SMTP) with an outbox table | Emails are sent by a worker that retries, never inside a request |
| Files | Local disk or private Google Cloud Storage | Same storage adapter for both; files only go through signed-in API routes |
| AI (optional) | Gemini | An assistant chat for everyone (off by default) and solution suggestions for agents and managers, with quotas; both need a Gemini key |
| Reading PDFs (optional) | Docling | Keeps headings, tables and figures of company documents. Without it, PDFs are read as plain text |
| Testing | Jest (unit and end-to-end against a real database), headless Chrome browser flows, axe-core | Tests run against real SQL and a real browser, and check accessibility |
| Several servers (optional) | Docker Compose, Nginx, Prometheus, Grafana | Two copies of the API behind a load balancer on one computer, with private networks and charts per copy; no paid service needed |
| Tooling | pnpm, ESLint, Prettier, TypeScript | Locked installs (`--frozen-lockfile`) and lint and type checks for both apps |

## Try it with one command

You need Docker and Node.js 24. This starts the whole app with two servers behind a load balancer, on your own computer:

```sh
node deploy/desk.mjs up
```

It prints the addresses. The first start takes several minutes. Then open `/setup` on the service desk address and create the first super admin with `INITIAL_SETUP_SECRET` from `deploy/.env`. The [user guide](docs/user-guide.md#running-the-server) has the next steps and all other commands.

```text
Browser -> gateway (Nginx, HTTPS) -> api-1, api-2 -> PostgreSQL, Valkey
                                          |
                                    Prometheus -> Grafana
```

- Only the gateway takes visitors. The database is on a private network.
- If a server crashes or gets a new version, people keep working on the other one.
- `node deploy/desk.mjs proof` (after `pnpm --dir client install`) starts a separate copy with test people and checks twelve points, such as a crash, an update, maintenance and restoring a backup. GitHub runs it on every change to the app.

## Develop it

You need Node.js 24, pnpm 11.9.0 and Docker.

```sh
pnpm install:apps
docker compose --profile development up -d

cp server/.env.example server/.env
cp client/.env.example client/.env
```

Docker starts PostgreSQL, Valkey and Mailpit, which catches all emails at `http://localhost:8025`. In `server/.env`, set:

- `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/enterprise_service_desk`
- `JWT_SECRET` and `INITIAL_SETUP_SECRET`: any long random text
- `MFA_ENCRYPTION_KEY` and, for backups, `BACKUP_ENCRYPTION_KEY`: `openssl rand -base64 32` for each, and a short name in `BACKUP_ENCRYPTION_KEY_ID`

```sh
pnpm --dir server exec prisma generate --config prisma7.config.ts
pnpm --dir server exec prisma migrate deploy --config prisma7.config.ts

pnpm --dir server start:dev
pnpm --dir client dev
```

Start the last two in separate terminals, then open `http://localhost:3000/setup`.

**Optional parts**
- **Gemini:** set `GEMINI_API_KEY` for the assistant, suggested solutions, company documents and search by meaning. Everything else works without it.
- **Docling:** run your own [Docling Serve](https://github.com/docling-project/docling-serve) and set `COMPANY_KNOWLEDGE_DOCLING_ENABLED=true` and `COMPANY_KNOWLEDGE_DOCLING_BASE_URL`. It isn't part of the Docker files here.
- **Google Cloud Storage:** set `STORAGE_PROVIDER=gcs` to keep files in a private bucket instead of a local folder.

**Tests**

```sh
pnpm --dir server lint && pnpm --dir server typecheck
pnpm --dir server test
pnpm --dir server test:e2e
pnpm --dir client lint && pnpm --dir client build
pnpm --dir client test:unit
pnpm --dir client test:browser
```

`test:e2e` needs `TEST_DATABASE_URL`, a separate database whose name ends in `_test`. `test:browser` needs a Chromium browser.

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
deploy/                 several copies behind a load balancer, monitoring and proofs
docs/user-guide.md      how to use and run the app
```
