# Features by role

What each role can do in the app today, and what's planned but not built yet. It's written from the code (routes, permission checks, settings), so when something here and the code disagree, the code wins and this file needs fixing.

Last updated: 2026-12-09 (dependency audit done).

Legend: ✅ built · 🟡 partly built · ⬜ not built yet (planned)

---

## Everyone who can sign in

| Feature | Status | Notes |
| --- | --- | --- |
| Sign in, sign out, refresh session | ✅ | JWT in memory plus a rotating refresh cookie |
| Activate account from email, forgot/reset password, resend activation | ✅ | Public pages, no sign-in needed |
| Profile: edit own details, change password | ✅ | `/profile` |
| See and revoke own sessions, "sign out everywhere else" | ✅ | |
| In-app notifications page and bell, read/unread, filters, mark all read | ✅ | `/notifications` |
| Live notifications (no refresh) | ✅ | Socket signal, then refetch |
| Email notifications with per-type on/off settings | ✅ | Sent after a delay; skipped if already read |
| One-click unsubscribe from emails | ✅ | `/unsubscribe`, no sign-in |
| See the active announcement banner | ✅ | Created by admins |
| Help center: read published articles, "Was this helpful?" | ✅ | `/help` |
| Raise own tickets ("My Requests") | ✅ | Every role, including admins, can be a requester |
| See own line managers on the profile | ✅ | Primary and additional; "No line manager set" when there are none. Read-only |
| Told in the app when an admin changes your line managers | ✅ | In-app only, never emailed |
| Approve or decline requests from people who report to you (`/approvals`, with a count in the navigation) | ✅ | Any role, admins included. Shows only what was submitted (description, answers, files attached before the decision, requester's name/job title/department), never the conversation, notes or support work. Decline needs a reason (10–2,000 characters) the requester sees. Reminders every 48 h (max 2), passed up to your own primary line manager after 5 days |
| Department head: approve when the requester has no eligible line manager | ✅ | Set by admins per department |
| Approver asks the requester a question before deciding ("Ask the requester") | ✅ | Request stays waiting. One open question per approver, can ask again after an answer; other approvers can still decide. Asker's reminders/escalation pause until answered. Requester reminded on "waiting for your reply" timings, never auto-cancelled. Closes ("No answer needed anymore") if the request is decided, skipped, approved on behalf or cancelled first |

## EMPLOYEE

### Raising a request
| Feature | Status | Notes |
| --- | --- | --- |
| Create a ticket: title, description, category, regions, departments, tags, attachments | ✅ | |
| Category questions (form per category) | ✅ | Admins define the form |
| Unsent draft survives a page refresh | ✅ | Session storage |
| "Articles that might help" while typing | ✅ | Keyword and meaning search |
| "This solved my problem" (drops the draft, counts as a ticket avoided) | ✅ | |
| AI drafting help (suggests fields from the description) | ✅ | Switch on the settings page, off by default |
| Voice dictation | ✅ | Switch on the settings page |

### Following a request
| Feature | Status | Notes |
| --- | --- | --- |
| List own tickets with filters and paging | ✅ | |
| Ticket page: status, conversation with support, attachments, history by work cycle | ✅ | Never sees internal notes |
| Ticket page updates live (new replies, status changes) | ✅ | No refresh needed. Never sees who on support is viewing |
| Expected time, "due soon" and "paused outside business hours" labels | ✅ | No countdown |
| Edit details while the ticket is NEW or ASSIGNED | ✅ | After work starts: "add it in the conversation". Can't switch into a category that needs approval ("submit a new request") |
| Cancel (NEW, ASSIGNED or waiting for approval; permanent) | ✅ | Cancelling a pending approval tells the approvers |
| Close a resolved ticket | ✅ | |
| Reopen a resolved or closed ticket with a reason | ✅ | Starts a new work cycle |
| Reply to reopen a ticket closed for no reply | ✅ | |
| Told when their ticket is closed as a duplicate, with a link to the main ticket, which they then follow | ✅ | Can still reopen with a reason if it is a different problem |
| Told when support declines their ticket: category and reason on the ticket page, "Raise a new request" with the title filled in | ✅ | Always emailed (no setting). Final: no reopening, rating or replies |
| Requests in approval categories wait for line manager approval: "Waiting for approval from…", decisions in an Approval panel | ✅ | Read-only while waiting (no edits, no messages); cancel and resubmit instead. Told when approved, declined at approval (always emailed), or still waiting with nobody left to ask |
| Answer an approver's question on a request waiting for approval | ✅ | Text only (10–2,000). The only thing you can write while it waits. Reminded if unanswered; "No answer needed anymore" once the request is decided or cancelled |
| Rate a resolved or closed ticket (1–5 stars and a review), change it any time | ✅ | |
| Add and remove watchers on own ticket | ✅ | Search by name and department, max 10 watchers |
| "Add my line manager" quick pick on own ticket | ✅ | Primary first, additional ones offered too. Admin line managers shown greyed out (admins can't follow tickets). Employee line managers never see tickets unless added as watchers (staff read every ticket through their role) |
| Watch tickets someone else added them to (read-only) | ✅ | |

## AGENT

An agent **reads every ticket** (except requests still waiting for approval), internal notes included. They can act on a ticket when they are its **assigned agent**, the **team lead** of its team, or a **collaborator** with an open subtask on it; elsewhere the page is read-only ("You can view this ticket…") and changes get 403.

### Queues and lists
| Feature | Status | Notes |
| --- | --- | --- |
| "My Work" list of assigned tickets | ✅ | `/work/tickets` |
| All tickets list (`/work/all`): every approved ticket, read-only unless it's theirs | ✅ | Paginated; filters for team, primary agent, responsible manager, requester and created dates, plus the usual ones. No bulk actions or saved views here |
| "Previous tickets of this requester" on the ticket page | ✅ | Last 5, links to the All tickets list filtered by requester |
| Presence shows "working on it" vs "viewing" | ✅ | Viewing = staff who only read it; only people working it show as typing |
| Filters: status, priority, category, rating, SLA (overdue / due soon / due today), no recent activity | ✅ | Due today = due before midnight in the business timezone, clock running (waiting is paused) |
| Subtasks assigned to me | ✅ | `/work/subtasks`. Only open subtasks of open tickets; with "Show all", subtasks of ended tickets say "Ticket ended" |
| Work history (finished work) | ✅ | `/work-history` |
| Sort: most urgent first (default), newest, oldest, recently active, longest without activity, highest priority | ✅ | |
| "No activity in N+ days" flag on quiet active tickets | ✅ | N is a system setting, default 3 |
| Saved views: save, apply, update, delete personal filter sets per work page | ✅ | Private, up to 20 per page |
| Agent home page: my open, overdue, due today, waiting on employee, recently updated, my subtasks | ✅ | `/dashboard` for agents and managers (managers also see unowned intake). Counts link to the filtered work list; each list shows 5 |
| Own 30-day average rating on the home page | ✅ | Agents: cycles they finished; managers: cycles they were responsible for. Cleared ratings do not count |

### Working a ticket
| Feature | Status | Notes |
| --- | --- | --- |
| Change status (ASSIGNED → IN_PROGRESS → WAITING / BLOCKED / RESOLVED) | ✅ | Resolving needs a resolution summary |
| Edit ticket details | ✅ | |
| Conversation with the requester, private internal notes, attachments | ✅ | Edit and delete own posts in the current cycle |
| Attach a help article link to a reply | ✅ | |
| Add and remove watchers | ✅ | |
| AI solution suggestions (from help articles and company knowledge) | ✅ | Assigned agent only, switch on the settings page |
| Create a draft help article from a resolved ticket | ✅ | |
| Ticket page updates live | ✅ | |
| See who else is viewing and typing ("Sara is typing a reply") | ✅ | Only staff working the ticket |
| "New message arrived while you were writing" warning | ✅ | Can still send |
| Stale save refused ("This ticket changed, reload") | ✅ | Edits, status changes, assignment |
| Reply templates, personal (with placeholders, optional status change) | ✅ | `/work/templates`; insert from the reply box |
| Use team reply templates | ✅ | Teams they're a member of |
| Bulk change status on several tickets | ✅ | Tick tickets in My Work; up to 50 at once; each ticket checked on its own, refused ones listed with the reason. Priority is lead/manager only (below) |
| Link tickets: related, duplicate of, affected by incident / incident affecting | ✅ | "Linked tickets" panel on the ticket page. Only the assignee, team lead or responsible manager, and only to tickets in their own support work |
| Mark a duplicate (closes it, points the requester to the main ticket) | ✅ | Not resolved, not rated, left out of resolution numbers. No chains of duplicates |

### Subtasks
| Feature | Status | Notes |
| --- | --- | --- |
| Work subtasks assigned to me, collaborate on the parent ticket | ✅ | |

### Help center
| Feature | Status | Notes |
| --- | --- | --- |
| Write and edit article drafts, submit for review, version history | ✅ | Managers publish |
| See "Was this helpful?" counts | ✅ | |

## AGENT who is a Team Lead

Everything an agent can do, plus, for their own team's tickets:

| Feature | Status | Notes |
| --- | --- | --- |
| "Led-team tickets" queue | ✅ | `/work/team` |
| Act on any ticket in the team (status, edit, conversation) | ✅ | |
| Assign or reassign agents within the team | ✅ | Can't move the ticket to another team |
| Set priority | ✅ | |
| Create subtasks for the team, assign them within the team | ✅ | |
| See ratings on the team's tickets | ✅ | |
| Create and edit team reply templates | ✅ | |
| Bulk priority and reassign (within the led team) | ✅ | |
| Missed response target alert | ✅ | When a team ticket's current deadline (first response, then resolution) passes. In app and by email; the email is skipped if the ticket is no longer overdue by then |

## MANAGER

A manager **reads every ticket** (except requests still waiting for approval), and acts on tickets they are the **responsible manager** for, plus unclaimed NEW tickets in intake. All tickets (`/work/all`) works as for agents.

| Feature | Status | Notes |
| --- | --- | --- |
| Intake queue: unclaimed NEW tickets, "Take responsibility" | ✅ | `/work/intake` |
| Sorting, stale flag and saved views on intake and My Work | ✅ | Same as agents |
| Automatic manager assignment for new tickets (rules set by the super admin) | ✅ | Round-robin or least active |
| Assign team and agent (assignment board shows load) | ✅ | Shows up to 30 teams: own teams first, then best specialty matches; when more exist it says so and offers a team name search |
| Transfer responsibility to another manager | ✅ | |
| Set priority | ✅ | Drives the response targets |
| Change any status, close, reopen | ✅ | |
| Decline an open ticket they're responsible for (category + reason the requester sees) | ✅ | Only the responsible manager; take an intake ticket first. Final, always emailed. Team leads can recommend it in an internal note. If it was approved, the approvers are told |
| See a ticket's approval history (who approved, skipped approval and why) | ✅ | Support never sees tickets still waiting for approval. Moving a ticket into an approval category is allowed and recorded as "approval not requested" |
| Create and move subtasks across teams | ✅ | |
| AI routing suggestions (team and agent) | ✅ | Switch on the settings page, off by default |
| AI solution suggestions | ✅ | |
| Ticket page live, presence, typing, stale-save protection | ✅ | |
| Low rating alert (1–2 stars) | ✅ | In app and by email |
| Overdue ticket escalation | ✅ | If a ticket is still overdue N hours after its team lead was told (setting, default 4; 0 = at once), the responsible manager is told, or the team's manager if none. Teams with no lead escalate straight to the manager. Unowned intake tickets (no team, no manager) are not escalated. Checked every 10 minutes |
| Analytics: volumes, durations, SLA, ratings per team/category/agent, self-service, declines by reason, line manager approval | ✅ | Aggregates only. Declines never count as resolved; approver declines counted apart from support's. Resolution time starts at approval |
| Help center: review, request changes, publish, archive, restore articles | ✅ | |
| Create and edit team reply templates | ✅ | For teams they manage |
| Bulk status, priority and reassign (can move tickets to another team) | ✅ | Not on the intake queue |
| Major incident: link many tickets to one main ticket; resolving it resolves the linked ones (ticked by default) and notifies everyone | ✅ | Agents and leads can do this too. Affected tickets still NEW (no team) are left open and listed |

## ADMIN

Admins run the organization. **They read every ticket but change none**: every ticket action answers 403 "Administrators can read tickets but not change them." Requester actions on their own requests still work.

| Feature | Status | Notes |
| --- | --- | --- |
| All tickets, read-only (`/admin/tickets`, `/admin/tickets/:id`) | ✅ | Same list and filters as staff; details, conversation, internal notes, files, history, links. No composer, no actions, no ratings. Requests waiting for approval stay out |
| Accounts: create, edit, change role, deactivate/reactivate, resend activation, send password reset | ✅ | Only for MANAGER, AGENT and EMPLOYEE accounts |
| Line managers: one primary and up to 5 additional per person, from the accounts page | ✅ | Not for ADMIN/SUPER_ADMIN accounts (read-only), but any active account can be picked as a line manager. No loops along primary links. Audited |
| "Line manager inactive" flag and filter on the accounts page; deactivating someone lists who reported to them | ✅ | Never reassigned automatically |
| Import accounts from Excel (.xlsx) or CSV (accounts page) | ✅ | File → match columns → check every row → save all or nothing. Matches by exact email/name, never guesses or creates departments. Never changes roles; blank cells leave fields as they are. Can't create or change admin accounts (super admin can, except super admin accounts). New people get an activation email after the import. 5 MB / 2,000 people |
| Approval categories: none, primary line manager, any one, or all line managers | ✅ | Ticket configuration → category → Approval. Audited. Fixed per request at submission |
| Department head per department (fallback approver) | ✅ | Organization → Departments. Any active account. Audited |
| Approval timings (reminder interval, reminders per approver, escalation days) | ✅ | Business settings |
| Waiting approvals (`/admin/approvals`): approve on behalf of an approver, or skip approval | ✅ | Any time, oldest first. Reason required (10–500), audited, notifies the requester, the undecided approvers and the responsible manager. Under "all line managers" approving for one leaves the others needed. History: "Approved by <admin> on behalf of <approver>" / "Approval skipped by <admin>: <reason>". Never on their own request (403); an admin who is an approver uses their own approve/decline instead (403). No conversation shown |
| "No line manager" filter on the accounts page | ✅ | Active people with no primary or additional line manager |
| Admin home overview (`/admin`: "Needs your attention") | ✅ | Waiting approvals (oldest, stuck, waiting for the requester), inactive/no line manager, not activated + failed activation emails, two-step sign-in not set up / locked, teams without a manager, categories routing can't place, current announcement, last 5 visible audit entries; super admin also gets a system health summary. Items show only when non-zero. No ticket counts |
| Sign-in with an authenticator code (MFA, TOTP) | ✅ | Required for ADMIN and SUPER_ADMIN; admins and the super admin can also require it for managers/agents/employees per role (settings) or per person (Accounts). QR setup, 10 recovery codes, replace authenticator, turn off (when not required). Super admin resets anyone below; admins reset the roles they manage (reason + own code, audited, emailed, signs the person out). See README "Two-step sign-in" |
| Organization: regions, departments, specialties (create, rename, archive) | ✅ | |
| Teams: create, coverage, members, manager, team lead, specialties, archive | ✅ | |
| Agent specialties | ✅ | |
| Ticket configuration: categories (with question forms) and tags | ✅ | |
| Announcements banner: create, edit, end | ✅ | |
| Business settings (`/admin/settings`): response targets, business hours and time zone, default priority, auto-close and reminder timings, "stale ticket" threshold, overdue escalation delay to the manager | ✅ | AI, search and email settings are shown read-only |
| Ticket routing rules (category → specialty, strategy) | ✅ | |
| Company knowledge: read-only view (list, details, download original) | ✅ | No upload, review, publish or live processing status |
| Audit log (`/admin/audit-log`) | ✅ | Business history only: accounts, roles, teams, organization, categories, tags, routing, business settings, announcements, published articles and company documents. No security events or technical setting changes. Filter by person, action, record and date. Nobody can edit or delete entries |
| System health summary (read-only) | ⬜ | Optional; the full page stays super admin only |

## SUPER_ADMIN

Everything an admin can do, plus:

| Feature | Status | Notes |
| --- | --- | --- |
| Initial setup (`/setup`, needs the setup secret) | ✅ | |
| Manage ADMIN accounts too | ✅ | Including their line managers |
| Technical settings (`/admin/settings`), apply with no restart | ✅ | AI feature switches and AI search limits, help search mode, email delay, daily backup on/off and time. Business settings are shared with admins |
| Company knowledge: upload documents, review extraction, publish, reject, retry | ✅ | Feeds AI solution suggestions. Admins only read |
| System health page (`/admin/system-health`) | ✅ | Each worker's last run and failures, queue backlogs (emails, activation emails from imports, documents, embeddings), a real mail server check (connect, greeting, EHLO/STARTTLS, sign-in; never sends mail; 10 s timeout), Docling and Gemini reachability. Refreshes every 30 s |
| Database backups | ✅ | Daily encrypted `pg_dump` (AES-256-GCM, key from env) to a separate write-only GCS bucket (`daily/` 7 days, Sunday `weekly/` 28 days, by bucket lifecycle rules) or a local folder in development. "Database backup" section on System health (last success, size, next run, red after 26 h, last restore test, `pg_dump` version check, storage estimate with a warning past 4 GB), audited "Back up now", in-app notice and email on failure, status email after each success. Terminal only: `backup:run`, `backup:list`, `backup:restore`, `backup:verify`. Locally `pg_dump`/`pg_restore` run inside the Docker database container (`PG_DOCKER_CONTAINER`); deployments ship the client tools. Attachments and company document files are not backed up |
| Audit log (everything, including security events) | ✅ | Adds sign-ins, failed sign-ins, sign-outs, session revocations, password changes and resets, technical setting changes, plus IP, session and request ID per entry |
| Metrics (Prometheus and Grafana) | ⬜ | Optional extra infrastructure; not decided |
| Transfer ownership: hand the SUPER_ADMIN role to an active ADMIN | ✅ | Accounts → "Transfer ownership". One transaction (current becomes ADMIN, target becomes SUPER_ADMIN, always exactly one). Password plus a fresh MFA code; refused if the target has no MFA. The target is signed out everywhere; the old super admin keeps the current session (as ADMIN) and their other sessions end. Both emailed, audited |
| Emergency recovery command `superadmin:recover --email <address>` | ✅ | Server terminal only, no API route. Shows current and new super admin, asks to type the email again. Target: an active ADMIN or EMPLOYEE account. One transaction: current SUPER_ADMIN → ADMIN, target → SUPER_ADMIN, target's MFA reset, both accounts signed out everywhere, audit entry marked as a server recovery. See README "Super admin ownership" |
| Real SMTP check on the system health page | ✅ | See System health above |

---

## Agent plan progress

| Part | What | Status |
| --- | --- | --- |
| 1 | Live ticket pages, presence and typing, stale-save protection | ✅ Done |
| 2 | Smarter queue: sorting, stale flag, saved views | ✅ Done |
| 3 | Reply templates (personal and team, placeholders, actions) | ✅ Done |
| 4 | Bulk actions (status, priority, reassign) | ✅ Done |
| 5 | Related and duplicate tickets, major incidents | ✅ Done |
| 6 | Agent home page with own rating | ✅ Done |

Decided not to build: merging two tickets' conversations into one (linking covers it without breaking history).

## Organization round progress

| Slice | What | Status |
| --- | --- | --- |
| 1 | Line managers (primary/additional, loop check, profile, watcher quick pick, inactive flag) | ✅ Done |
| 2 | User import (Excel and CSV) | ✅ Done |
| 3 | Decline (DECLINED status, support says no) | ✅ Done |
| 4 | Approvals (PENDING_APPROVAL, approver rules, reminders, escalation) | ✅ Done |

## Next round (agreed order, 2026-12-09)

| Step | What | Status |
| --- | --- | --- |
| 1 | Dependency audit: server and client findings split into runtime vs dev-only, upgrades/overrides, the rest explained | ✅ Done (server 25 → 5 dev-only, client 19 → 0; see README) |
| 2 | Backups (database only, separate write-only GCS bucket, Always Free tier) | ✅ Done |
| 3 | MFA (TOTP) for ADMIN and SUPER_ADMIN, optional per role/person | ✅ Done |
| 4 | Admin tools: approve/skip stuck approvals (audited), "No line manager" filter, transfer ownership, emergency recovery command, real SMTP reachability check | ✅ Done |
| 5 | Admin home overview | ✅ Done |
| 6 | Approver "request more information" ("Ask the requester") | ✅ Done |
| 7 | Automated accessibility checks | ✅ Done (axe-core in the browser flows, every role and dialog, light and dark; serious/critical fail the run; see README "Accessibility checks") |

| 8 | Access model (ServiceNow default): all staff read all tickets, admins read-only, notes for every staff role | ✅ Done |
| 9 | Data protection (retention, erasure, exports, privacy page) | ⬜ Designed, 12 decisions pending |

Not planned: translations.
