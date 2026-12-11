# Enterprise Service Desk

Enterprise Service Desk is a full-stack IT service management application for organizations that need a clear, accountable way to handle employee support requests. It gives employees a place to report issues and follow progress, while support teams coordinate ownership, communication, and resolution under explicit access rules.

## Capabilities

- Create and track tickets with categories, priorities, regions, departments, tags, and validated attachments.
- Route work through managers, teams, and agents, with optional rule-based automatic Manager assignment for new tickets, collaborative subtasks, and separate requester conversations and private internal notes.
- Preserve ticket work cycles, resolution and closure facts, reopen reasons, and paginated communication and work history.
- Manage identities, activation and recovery workflows, teams, coverage, specialties, and service catalogs.
- Keep ticket pages live: changes appear without a refresh, and support staff see who else is working on the ticket, viewing it or typing a reply.
- Notify people in the app, live and with optional email, and provide manager-only operational analytics.
- Offer optional AI drafting assistance to requesters and recommendation assistance to managers.

## Roles

Authorization is enforced by the backend against the current account, session, ticket visibility, and operational relationships.

**Reading and acting on tickets.** Reading and changing are separate rules, both kept in one visibility service on the server.

- **Employees** read their own requests and the tickets they follow, and nothing else.
- **Every staff role** (`AGENT`, `MANAGER`, `ADMIN`, `SUPER_ADMIN`) reads every ticket: details, conversation, internal notes, attachments, history, subtasks and links. The exception is a request still waiting for line manager approval, which staff don't see until it is approved.
- **Acting** stays with the people working the ticket: its responsible manager, primary team lead and agent, and collaborators on their subtasks. Anyone else reading it gets 403 on any change, sees "You can view this ticket. Only the people working on it can change it." and can't post messages or notes.
- **Admins** are read-only on tickets. Every ticket change answers 403 "Administrators can read tickets but not change them.", except the requester actions on their own requests.
- **Internal notes** are for every staff role, including a staff member's own requests, and never for employees.
- **Ratings** stay with the requester and the ticket's owners (see Ticket ratings).
- **Reads are not audited.**

| Role | Responsibilities |
| --- | --- |
| `EMPLOYEE` | Create and follow own tickets, communicate with support, manage eligible request details, and perform permitted cancel, close, or reopen actions. |
| `AGENT` | Read every ticket; work the tickets assigned to them and complete assigned collaborative tasks. |
| `MANAGER` | Read every ticket; coordinate and assign support work on the tickets they are responsible for or take from intake, access aggregate analytics, and make authorized lifecycle decisions. |
| `ADMIN` | Run the organization day to day: identities, organization structure, teams, categories, routing rules and business settings (response targets, business hours, ticket timings). Reads every ticket (`/admin/tickets`) but changes none. |
| `SUPER_ADMIN` | Own the system: initial setup, admin accounts, technical settings that affect cost or security (AI switches and limits, search mode, email delay) and company knowledge. Reads every ticket (`/admin/tickets`) but changes none. |

Automatic ticket routing is configured by `ADMIN` and `SUPER_ADMIN`, alongside the categories, specialties and teams it depends on. It supports equal round-robin assignment or least-active-ticket assignment, using explicit category-to-specialty mappings and qualifying TeamManager/TeamSpecialty relationships. Routing assigns only the responsible Manager; it does not assign a Team or Agent or advance the ticket lifecycle.

Team Leads have a specific team relationship but remain Agents; that relationship does not grant general manager authority.

## Line managers

A role says what someone can do in the app; a **line manager** says who they report to in the company. It's a relationship between two accounts, not a role, and it is separate from the support structure (team managers and team leads stay as they are). The app always says "line manager", because "Manager" already means the support role.

- **Primary and additional.** A person has at most one primary line manager and up to five additional ones, of any role. Having none is a valid state; nothing is filled in for them. One person can't be both the primary and an additional line manager of the same person, and nobody is their own line manager. The database enforces all three (a unique pair, a partial unique index on the primary, a check constraint).
- **No loops.** Following primary line managers upward never comes back to the same person; the server checks the chain with a recursive query and refuses a loop with 409, naming the chain. Additional line managers don't count, so a matrix setup (Omar is Sara's primary, Sara is one of Omar's additional line managers for a project) is allowed. All changes to reporting lines take one PostgreSQL advisory lock, so two administrators can't each add half of a loop at once.
- **Who edits.** `ADMIN` and `SUPER_ADMIN` set them from the accounts page (`PUT /users/:id/line-managers` replaces the whole set). An `ADMIN` can't change the line managers of `ADMIN` or `SUPER_ADMIN` accounts (they see them read-only) but may pick any active account, admins included, as someone's line manager. New links must point to an active account. Every change is audited and the person gets an in-app notification (never emailed).
- **Deactivation.** Deactivating someone never reassigns the people who report to them. The deactivate result lists those people, and the accounts page flags and filters "Line manager inactive" until an administrator changes the link or reactivates the line manager.
- **Nobody set.** The accounts page also filters "No line manager" (`GET /users?noLineManager=true`): active people with no primary or additional line manager, whose approval requests fall back to the department head or skip approval. Combine it with the role filter to leave admin accounts out.
- **Who sees it.** Everyone sees their own line managers on their profile (`GET /users/profile/line-managers`), and nobody else's.
- **No ticket access from the relationship.** An employee line manager sees a ticket only when they are added as a watcher (staff line managers read every ticket through their role anyway). On their own ticket the requester gets an "Add my line manager" quick pick (additional line managers are offered too). Admin accounts can't follow tickets, so an admin line manager is shown but can't be picked.
- **History.** Users are never hard-deleted by the application. Reporting lines change over time, so approval decisions store their own record (who was asked, why, and what they decided) instead of reading these links.

## Line manager approval

Some requests (a purchase, access to a sensitive system) need the requester's line manager to agree before support starts. Admins switch this on per category.

- **Rule per category.** On the ticket configuration page (`PUT /ticket-configuration/categories/:id/approval`, audited) a category needs no approval, or approval by the **primary line manager** (`PRIMARY`, the usual choice), **any one** line manager (`ANY`: the primary or any additional one) or **all** of them (`ALL`).
- **Who is asked, fixed at submission.** Inactive or unverified accounts and the requester are left out. With nobody left, the requester's **department head** approves (optional, set per department on the organization page, `PUT /organization/departments/:id/head`, audited; any active account, admins included). With no head either, the request skips approval, goes straight to support, and its history records "no line manager or department head could approve". Later changes to reporting lines don't change who was asked.
- **Waiting for approval.** The ticket is created as `PENDING_APPROVAL` with no responsible manager, no routing and no deadlines; support doesn't see it in any list or by id. The requester's page shows who it is waiting for. While it waits the request can't be edited and has no conversation; the requester can cancel it (approvers are told) and submit a new one.
- **Approvers' access.** Being asked to approve gives access to that request only, through the approval record and never through a role, so admin accounts can approve too. The Approvals page (`/approvals`, in the navigation with a count for anyone ever asked) and `GET /approvals/:ticketId` show what was submitted: title, description, category and form answers, regions and departments, the requester's name, job title and department, the files attached before the decision, and the approvers with their decisions. Never the conversation, internal notes, assignment or ratings. Anyone else gets 404. An employee approver still gets 404 from the ticket routes; staff approvers read the ticket through their role once it is approved.
- **Deciding.** `POST /approvals/:ticketId/approve` (optional note for the other approvers) or `POST /approvals/:ticketId/decline` (a reason of 10 to 2,000 characters that the requester sees; no category). Decisions lock the ticket, so two approvers deciding at once are taken one at a time; a request already decided or withdrawn gets 409. Any decline ends the request. Under `PRIMARY` and `ANY` the first approval is enough; under `ALL` everyone asked must approve. The other approvers are told when someone else's decision settles it.
- **Approved.** The ticket becomes `NEW`, is routed as usual, and the response clock starts at approval (first-response and resolution deadlines count from then; analytics measure resolution time from approval too). The requester is told.
- **Declined at approval.** Final, like a support decline: the work cycle ends `DECLINED` with source `APPROVER` and the reason, the ticket can't be reopened, and the requester and watchers are always emailed. History shows "Declined at approval".
- **Reminders and escalation.** Undecided approvers are reminded every 48 hours, at most twice. After 5 days (straight away if the approver was deactivated) their own primary line manager is asked too, with their own reminders and clock; the original approver can still decide, and under `ALL` the escalated person's approval counts for the original's place. When there is nobody above (no primary line manager, inactive, the requester, or already asked), the requester is told once that it is still waiting. All three timings are business settings.
- **No way round it.** A requester can't move an open ticket into a category that needs approval ("This category needs approval. Please submit a new request."). Support may, without approval, and the ticket's history records "approval not requested", with who moved it.
- **Support declines an approved request.** The approvers who approved it are told.
- **Administrators moving a stuck request along.** `ADMIN` and `SUPER_ADMIN` see every request waiting for approval, oldest first, on **Waiting approvals** (`/admin/approvals`, `GET /admin/approvals`): title, category, requester, who was asked and since when (and whether they are inactive). Never the conversation. At any time they can:
  - **Approve on behalf of** one undecided approver (`POST /admin/approvals/:ticketId/approve-on-behalf` with `approverId` and a reason). Under `PRIMARY` and `ANY` this decides the request; under `ALL` the other approvers are still needed. The ticket's history reads "Approved by <admin> on behalf of <approver>"; the reason is shown to the approvers and kept in the audit log.
  - **Skip approval** (`POST /admin/approvals/:ticketId/skip` with a reason): the request goes to support as if no approval were needed (`SKIPPED`, `ADMIN_SKIPPED`). The history reads "Approval skipped by <admin>: <reason>".

  Both need a reason of 10 to 500 characters, take the same ticket lock as an approver's decision (409 once decided or withdrawn), are audited (`approval.approved_on_behalf`, `approval.skipped`), and notify the requester, the approvers who hadn't decided, and the responsible manager once routing has assigned one. Guards: an admin can never act on their own request (403 "You can't approve or skip approval on your own request."), and an admin who is an approver on the request gives their own decision from Approvals instead (403). The page shows why the buttons are missing in both cases.
- **Asking the requester a question.** An undecided approver can choose **Ask the requester** instead of deciding (`POST /approvals/:ticketId/questions` with `text`, 10 to 2,000 characters). The request stays `PENDING_APPROVAL`. The requester sees "Your approver has a question" on their request page with a box to answer (`POST /approvals/:ticketId/questions/:questionId/answer`, text only, 10 to 2,000 characters). This is the only thing they can write while it waits. Answering tells every approver who hasn't decided yet (`APPROVAL_ANSWERED`); the question goes to the requester (`APPROVAL_QUESTION`, emailed according to their settings).
  - **One open question per approver.** They can ask again once it is answered. Other approvers can still decide as usual, and so can the one who asked.
  - **The asking approver's clock pauses.** No reminders or escalation while their question is open; both restart from the answer. The requester is reminded on the "waiting for your reply" timings (`APPROVAL_QUESTION_REMINDER`, default every 48 hours, at most 2). There's no automatic cancel: the approver can still decline, for example "No answer".
  - **Closed when no longer needed.** If the request is decided or withdrawn while a question is open (another approver approves under `ANY`, anyone declines, an admin approves on behalf of the asker or skips, or the requester cancels), the question closes: the requester sees "No answer needed anymore", can't answer it, and gets no more reminders. Question emails that are still queued are dropped once the request is no longer waiting.
  - **Who sees it.** Questions and answers show on the requester's page, on the approval page for every approver, in the ticket's approval history (so support sees them once the request is approved), and as "Waiting for the requester's answer" on Approvals and Waiting approvals. Approvers' notes to each other stay among the approvers. Questions aren't audited: they are ticket conversation, like messages.

## Importing accounts

`ADMIN` and `SUPER_ADMIN` can create and update accounts in bulk from an Excel (`.xlsx`) or CSV file on the accounts page ("Import accounts").

- **Three steps, nothing stored in between.** The browser sends the same file to each step; the server never keeps it. `POST /users/import/inspect` lists the sheets, their headers and a suggested column for each field. `POST /users/import/preview` (file, `sheet`, `mapping`) shows what each row would do: *N new, N updated, N unchanged, N problems*, with the row number of every problem. `POST /users/import` (the same plus the preview's `fingerprint`) checks everything again in one transaction and saves **all rows or none**. It refuses with 400 while any problem remains, and with 409 if accounts changed after the preview (the fingerprint covers the file, the column choice and every row's outcome).
- **Columns.** Email, display name and job title are required in the mapping. Role, department, region, phone, line manager email and additional line managers are optional. Common header names are pre-selected (for the line manager: "Manager", "Manager Email", "Line Manager", "Supervisor", "Reports To"). Additional line managers are emails separated by `;`, at most five.
- **Exact matching, never guessing.** People are matched to existing accounts by email (lowercased). Line managers are matched by email only, and may be people further down the same file. Departments and regions are matched by exact name (ignoring case and surrounding spaces) and must exist and not be archived; the import never creates them.
- **Existing accounts.** Blank cells leave details as they are. A job title is still required on every row. The import **never changes roles**: a different role in the file shows as a note. When "Additional line managers" is filled in for an existing person, it replaces their current set, and the preview shows the before → after. Inactive accounts in the file are problems (reactivate them first).
- **Problems that block the import.** These include a missing or invalid email, the same email twice, a missing name (for a new person) or job title, an unknown role, department or region, a line manager who is unknown, inactive or the person themselves, more than five additional line managers, the same person as both primary and additional, and a loop along primary line managers. Loops are checked across the whole file together with the links already stored, under the reporting-line lock.
- **Administrator accounts.** An `ADMIN` can't create `ADMIN` accounts or change admin accounts by import. `SUPER_ADMIN` accounts are never created or changed by an import.
- **Activation emails.** The import never sets passwords. New accounts get an activation email *after* the import commits: the import queues rows in `AccountInvitationEmail` inside its transaction, and the notification-email worker sends them with the same claiming, retries (up to 5 attempts) and 30-day cleanup as notification emails. If the one-minute account-email throttle blocks a send (for example an admin just pressed "resend"), the row is rescheduled after the minute instead of being marked sent. An account that no longer needs one (activated another way, or deactivated) is skipped. The activation link is issued at send time, so the queue holds no tokens. The system health page shows this queue.
- **Audit and notices.** Each new account, each changed account, each line-manager change and the import as a whole are audited with the importing administrator as actor. Existing people whose line managers changed get the usual in-app notice; new people don't.
- **Limits and file safety.** Files are limited to 5 MB and 2,000 people, 50 columns and 1,000 characters per cell, all enforced by the server. What a file is comes from its bytes: a zip is read as a workbook, old binary `.xls` files are refused, anything else must be a UTF-8 `.csv`. CSV is read by our own RFC 4180 parser (`,` `;` or tab, quotes, BOM, CRLF). Before a workbook is opened, its zip is checked entry by entry, with zlib's output cap, against a 50 MB unpacked limit (zip bombs), and encrypted or ZIP64 archives are refused. Workbooks are read with `read-excel-file` (pinned to an exact version, because it and its own dependencies have one maintainer and frequent releases: upgrade deliberately). Its Node build parses each file in a short-lived `worker_threads` worker running its own code; the server does not keep workers alive.

A feature-by-feature list of what each role can do, and what is planned but not built yet, is kept in `docs/role-features.md`.

## Ticket lifecycle and work

Tickets use the persisted statuses `PENDING_APPROVAL` (see [Line manager approval](#line-manager-approval)), `NEW`, `ASSIGNED`, `IN_PROGRESS`, `WAITING_FOR_EMPLOYEE`, `BLOCKED`, `RESOLVED`, `CLOSED`, `CANCELLED`, and `DECLINED`. These are not one simple linear sequence: assignment and status changes are separate operations, and assignment alone does not imply work has started. First primary-team assignment moves a new ticket to `ASSIGNED`; an individual Agent can remain unassigned. Active work, employee responses, resolution, closure, cancellation, and declining each follow distinct authorization and transition rules.

Employees may cancel only eligible `NEW` or `ASSIGNED` tickets; cancellation is permanent. Resolution and closure are distinct actions. A resolved ticket can be closed explicitly, and eligible resolved or closed tickets can be reopened with a requester-visible reason. Reopening starts a new work cycle, preserves prior cycle history, and applies the approved ownership-validity rules; it is not a status value. Subtasks belong to a work cycle and do not change the parent ticket's status.

**Declining (support says no).** The responsible manager can decline an open ticket (`POST /tickets/:id/decline`) with a reason category (`OUT_OF_SCOPE`, `NOT_SUPPORTED`, `AGAINST_POLICY` or `OTHER`, a fixed list) and a reason of 10 to 2,000 characters that the requester sees. Nobody else may decline: team leads can recommend it in an internal note. An unclaimed intake ticket must be taken first, so every decline has an owner. A stale `expectedUpdatedAt` gets 409. Declining ends the work cycle as `DECLINED` (source `SUPPORT`, the category, the reason, who and when, and the team, manager and agent at that moment); a database check keeps those details present exactly on declined cycles. A declined ticket is final: it can't be reopened (including the requester's "reply to reopen"), rated or changed, and its conversation is read-only. Open subtasks stay frozen as they are, as on resolve and cancel. The decision counts as the first response (so a late decline still shows the first response as missed), and there is no resolution clock. The requester and watchers are notified in the app and always by email, whatever their email settings. The requester's page shows the category and reason and offers "Raise a new request" with the title filled in. Analytics count declines separately, grouped by category, and never as resolved; declines at line manager approval are counted apart from support's.

**Subtasks on ended tickets.** "Subtasks assigned to me", the home page and the subtask counter show only to-do and in-progress subtasks of the current work cycle on open tickets. With "Show all", a subtask whose ticket has ended (resolved, closed, cancelled or declined) is labelled "Ticket ended" next to its status.

## Notifications

- **In-app:** a notifications page (`/notifications`) with read/unread and type filters, paging, mark one or all read, and the person who acted. The header bell shows the latest few.
- **Live:** the bell and page update without a refresh. Notification writes queue a Postgres `NOTIFY` inside their transaction, so it fires only on commit. Each API instance listens and signals the recipient's open tabs over the `/notifications` socket.io namespace. The signal carries no content; tabs refetch.
- **Email:** per-user, per-type email settings on the profile page, on by default. Emails go through an outbox table and are sent by a background worker after a short delay (default 120 seconds, a system setting). They're skipped if the notification was already read, the account is inactive, the setting was turned off, or the ticket has moved on. The exception is a decline (by support or at approval): it is always emailed, even if already read, and has no setting. Approval requests, reminders and escalations open the approval page and aren't emailed once the request is decided. Failures retry with backoff, and finished rows are purged after 30 days. Emails contain only a one-line summary and a link, never message content. Account security emails are separate and can't be turned off.
- **Unsubscribe:** every email except a decline has one-click unsubscribe without signing in. Mail apps get RFC 8058 `List-Unsubscribe` headers (a direct POST when `API_PUBLIC_URL` is set), and the footer links to a `/unsubscribe` page with one button and a "stop all" option.
- **Scheduled:** requesters are warned once before a resolved ticket closes automatically (default 24 hours before; resolved tickets close after 72 hours). They're reminded while a ticket waits on them (every 48 hours, up to 2 times; 0 turns reminders off). All of these are system settings.
- **Closed for no reply:** a ticket waiting on the requester closes automatically after 168 hours (7 days) by default, a system setting; 0 turns it off. The requester is told "Closed because we didn't hear back. Reply to reopen." and the ticket page shows a reply box that reopens the ticket and posts the reply. While waiting, the page shows when the ticket will close. This closure isn't a resolution: it isn't rated and isn't counted as resolved in analytics.

## Live ticket pages

- **Live updates:** an open ticket page (employee or support) picks up new messages, notes, status changes, reassignments, subtasks, attachments, watchers and ratings without a refresh. A database trigger (`TicketLiveSignal`) queues a Postgres `NOTIFY` with only the ticket id whenever any of those rows change, so it fires once per committed save, whatever code made the change, and never on rollback. Each API instance listens and signals the pages watching that ticket over the `/tickets` socket.io namespace. Pages refetch through the normal REST checks, quietly, without interrupting someone typing.
- **Who may watch:** a page joins a ticket only after the server checks the person can read it (any staff member, or an employee who requested or follows it). On every change the server rechecks; someone who lost access gets one last signal, their refetch is refused, and they stop receiving updates.
- **Presence:** staff on a ticket see who else is there: "Sara is working on it" for people who may act on it, "Lina is viewing" for staff who only read it, and "Sara is typing a reply". Only people working the ticket can show as typing. This way two people don't answer the same employee at once. Employees never see presence and never appear in it. Instances share presence over Postgres `NOTIFY` (refreshed every 15 seconds, dropped after 40 seconds of silence), so it works with several API instances.
- **Conflicts:** if a new message arrives while someone is writing a reply, the composer says so and they can read it first. Sending still works. Ticket edits, status changes and reassignment carry the version the person started from (`expectedUpdatedAt`), and the server refuses a stale save with 409 "This ticket changed while you were working on it. Reload it and try again."

## Work queues

- **Sorting:** support work lists (intake, my work, led-team tickets) open **most urgent first**: the deadline that matters now (first response until support replies, then resolution) earliest first, so overdue tickets lead, then due soon; same deadline, higher priority first. Tickets waiting on the requester, finished tickets and tickets without a target come last. The deadline is a PostgreSQL generated column (`currentDueAt`), so paging stays correct. Other sorts: newest, oldest, recently active, longest without activity, highest priority. The employee's own list stays newest first.
- **Stale flag:** an active ticket waiting on support with no activity for a number of days (default 3, a system setting; 0 turns it off) shows "No activity in 3+ days", even if it is on time, and lists can filter to just those. Activity means a message, internal note, subtask change, or a change of status, priority, ownership or details; triggers keep `lastActivityAt` up to date, and scheduler bookkeeping doesn't count.
- **More filters:** status and category, alongside priority, due time and rating.
- **All tickets:** every staff role has an All tickets list (`/work/all` for agents and managers, `/admin/tickets` for admins; `GET /tickets?queue=all`). It is paginated like the other lists and adds filters for team, primary agent, responsible manager, requester and creation dates (`teamId`, `assignedAgentId`, `assignedManagerId`, `requesterId`, `createdFrom`/`createdTo` as business-time dates, end inclusive). The pickers use `GET /ticket-options/teams` and `GET /ticket-options/people` (names only, a two-letter search, at most 20). Each filter has a composite index with `createdAt, id`. Ticket pages show the requester's other tickets from the same list.
- **Saved views:** agents and managers save the current filters and sort under a name per work page ("My urgent ones", "Network, overdue") and apply them in one click, or update a view with what's on screen. Views are private (up to 20 per page) and stored server-side (`/ticket-views`), so they follow the person between browsers.

## Linked tickets, duplicates and major incidents

The "Linked tickets" panel on the support ticket page (`/tickets/:id/links`) links a ticket to another one by number. Only the ticket's assigned agent, team lead or responsible manager can link it, and only to tickets in their own support work. One link per pair of tickets.

- **Related to:** a plain reference.
- **Duplicate of:** closes the ticket without resolving it (close source `DUPLICATE`: not rated, not counted as resolved in analytics). Its requester gets a "closed as a duplicate" notification, follows the main ticket from then on (as a watcher, if there's room), and sees a link to it on their request. They can still reopen with a reason. A duplicate can't point at another duplicate, and removing the link doesn't reopen the ticket.
- **Major incidents:** link affected tickets to one main ticket, from either side ("Affected by incident" / "Incident affecting"). A ticket belongs to at most one incident, and incidents don't nest. When the main ticket is resolved, the dialog offers "Also resolve the N affected tickets still open" (ticked by default). Each one is then resolved in its own transaction with the incident's resolution summary, and its requester and followers are notified. Affected tickets still waiting for a team are left open and listed.

## Bulk actions

In My Work and the led-team queue, agents and managers can tick tickets (or "Select all shown", up to 50) and apply one change to all of them (`POST /tickets/bulk`):

- **Change status**: anyone who could change each ticket's status by hand. Resolving asks for one resolution summary, added to every ticket.
- **Change priority** and **Reassign**: team leads (agents within their team) and managers (who can also move tickets to another team they may assign to).

Each ticket goes through the same checks, version check and notifications as the single-ticket action, in its own transaction, so one refused ticket never blocks or undoes the others. A ticket that changed since the list was loaded is skipped. The result lists every ticket that wasn't changed with the reason, and those stay selected.

## Reply templates

- **Personal and team templates:** any agent or manager keeps personal templates at `/work/templates`. Each team also has shared templates that its members, lead and manager can use; only the team lead and the team's manager create, edit or delete them. Up to 100 per person and per team.
- **Placeholders:** `{{requester.firstName}}`, `{{requester.name}}`, `{{ticket.number}}`, `{{ticket.title}}`, `{{ticket.category}}`, `{{agent.firstName}}`, `{{agent.name}}`. The server fills them in for the ticket when the template is inserted (`POST /tickets/:id/reply-templates/:templateId/render`); a template using any other placeholder is rejected when saved. The agent can edit the text before sending.
- **Follow-up status:** a template can set the ticket to In progress, Waiting for employee or Blocked once its reply is sent ("Ask for details" → waiting on the employee). It's a separate, normally checked status change: if the person couldn't make that change by hand, only the text is inserted, and if the status can no longer change when they send, the reply still goes out and they're told. Resolving isn't offered, since it needs a resolution summary.

## Ticket ratings

- **Who rates:** only the requester, once a ticket is resolved or closed. It's optional: 1–5 stars and an optional review (up to 2,000 characters). The requester can change it at any time with no deadline. The resolved notification and email ask them to rate.
- **Reopening:** a reopen clears the current rating (kept in the database for history), and the next resolution asks again.
- **Who sees it:** the requester, the ticket's primary Agent, the assigned team's lead, and the responsible Manager. Subtask collaborators and other staff who only read the ticket don't: for them the rating panel is hidden (`visible: false`) and the rating filter ignores the ticket.
- **Low ratings:** a rating of 1–2 stars notifies the responsible Manager (`LOW_RATING`, in-app and email) so they can follow up. It fires again only if the rating rises above 2 and drops back.
- **Overdue escalation:** when a ticket misses its current response target, its team lead is notified (`SLA_BREACHED`); if it is still overdue after the configured delay (`/admin/settings`, default 4 hours, 0 = at once), its responsible manager is notified too (`SLA_ESCALATED`). Teams without a lead go straight to the manager. Each missed deadline escalates once; a new deadline (reopen, priority change) can escalate again.
- **Lists and analytics:** support work lists show the stars and can filter by rating (low, okay, high, resolved but not rated). Analytics shows the rating count, average, distribution, and averages per Team, category and Agent, credited to the owners at resolution.

## AI assistance

AI is optional and server-configured through Gemini. Requester assistance first classifies whether a draft concerns an in-scope IT service request, then may suggest ticket fields. The requester reviews and can edit the populated form before normal submission. Manager routing assistance returns recommendations for explicit human review and application through existing authorized workflows.

AI does not create tickets, assign work, mutate business state, or bypass authorization. Inputs are bounded projections that exclude identity/session data, conversations, notes, attachments, and object keys. Candidate IDs and output schemas are validated. Provider access has bounded process-local quotas; there is no paid fallback or autonomous tool use.

**AI quotas.** All AI features share 12 calls a minute and 400 a day across the server, plus per-person hourly and daily limits (managers 10/25, requesters 5/10, agent solution suggestions 15/40), and a pool of 225,000 tokens a minute. Before each call the server reserves an estimate from the token pool: the request's characters divided by 4, plus the 2,048 tokens the answer may use at most. When Gemini answers, the reservation is replaced by the token total Gemini reports (even if the answer is then refused as invalid). A call that fails without an answer (network error, provider error, timeout) gives its whole reservation back. Request counts are never given back. With full candidate lists, twelve calls a minute fit within the token pool; only requests near the 96 KB prompt cap are limited by tokens first, as they would be by Gemini's own quota. AI availability depends on external configuration and provider service, and suggestions may be incomplete or incorrect.

Settings live at `/admin/settings` and are split by who may change them:

- **Business settings** (`ADMIN` and `SUPER_ADMIN`): response targets, business hours and time zone, default priority, ticket timings (when resolved tickets close, the warning before that, "waiting on you" reminders, closing tickets with no requester reply) and the "no recent activity" threshold.
- **Technical settings** (`SUPER_ADMIN` only, read-only for admins): each AI feature switch (AI assistance on new tickets, voice dictation, manager routing suggestions, off by default, and agent solution suggestions), hybrid or keyword-only help article search and its AI search limits, and the email notification delay. These affect cost and how the system behaves. The server refuses a save from an admin that includes any of them (403).
 Settings are stored in the database and apply immediately with no restart; each server process also re-reads them every 30 seconds. Secrets, URLs, mail, storage and security rate limits stay in `server/.env`. The server rejects a switched-off feature with 403 "Disabled by administration", and the UI disables its button with that tooltip.

## Help center

Help articles live at `/help`. Agents and managers write drafts; managers review, request changes, publish, archive and restore. Every save keeps a version, and readers only ever see the published version, so edits to a live article wait for review. Readers can answer "Was this helpful?"; support staff see the counts.

On a ticket, agents and managers can **Attach help article** to a reply: it adds a line ending in `/help/<id>`, which shows as an "Open article" link in the conversation. On a resolved or closed ticket, the assigned agent or responsible manager can **Create draft article**, prefilled from the ticket title and resolution; the server only accepts a source ticket that is resolved or closed and that the author worked on.

While an employee writes a new ticket, **Articles that might help** lists up to five published articles (they open in a new tab so the draft stays). The client waits for a one-second pause and at least 20 characters, and remembers answers for text it already sent. The server ranks articles by matching words (title matches count more; misspelled words of four or more letters also match the closest word used in published articles, via PostgreSQL `pg_trgm`) and, in hybrid mode, by meaning, merging both lists so articles that match both ways come first. Each article's embedding is computed once by a background worker when a version is published. Search text is embedded at most once: embeddings are cached by a SHA-256 fingerprint of the normalized text and deleted after 30 days unused. A per-person hourly limit (default 20) and a daily cap (default 1000), both system settings, apply to new text; past them, or without `GEMINI_API_KEY`, or in keyword mode, suggestions use keywords only.

Self-service is measured without a row per view. Article opens are daily counters per article, split into opens from ticket suggestions and other opens (support staff aren't counted). "Was this helpful?" answers remember whether the article was opened from a suggestion. A suggested article also shows **This solved my problem**: clicking it discards the employee's ticket draft in the other tab, and stores one row (article, person, time). After 24 hours that row is deleted, and it adds one to the article's "tickets avoided" count only if the person didn't submit a ticket in those 24 hours. Manager analytics shows tickets avoided, opens by source, helpful rates and the 20 most-used articles.

## Authentication and security

The application manages authentication with JWT access tokens and rotating refresh sessions in Secure/HttpOnly cookies according to deployment configuration. Tokens remain in memory on the client and in the refresh cookie; server guards and services check current account/session authority. The backend also applies request validation, rate limits, security headers, CORS restrictions, bounded request bodies, and safe error handling. Initial administrator setup uses a separately configured secret.

Authorization is based on explicit role policies and ticket/team relationships, not possession of an identifier or organization membership alone. Keep server secrets out of client `VITE_` variables. Use synthetic data for local evaluation.

### Two-step sign-in (authenticator apps)

Accounts can add a code from an authenticator app (TOTP: 6 digits, 30 seconds, SHA-1, the kind Google Authenticator, Microsoft Authenticator and 1Password read from a QR code) to their password.

- **Who must use it.** ADMIN and SUPER_ADMIN always. On top of that, admins and the super admin can require it for whole roles (managers, agents, employees: the "Two-step sign-in" section of `/admin/settings`, each off by default) or for one person (Accounts → "Require two-step sign-in", for the roles they manage; audited, and the person is emailed). Required people can't turn it off, only replace their authenticator. Removing a requirement never deletes a set-up authenticator: the person may then turn it off themselves.
- **Signing in.** With an authenticator, a correct password returns a code step (`{ mfaRequired, challenge }`) instead of a session. The challenge is single-use, lasts 5 minutes, allows 5 tries and is stored only as a SHA-256 hash. `POST /auth/login/mfa` with the challenge and a code (or a recovery code) then creates the session and the refresh cookie as usual, so refreshes never ask again. Account activation and password reset never sign anyone in: both end at "sign in".
- **Forced setup.** A required person without an authenticator gets a session that can only set one up (`/two-step-setup` in the client; the API answers everything else with 403 "Set up two-step sign-in before continuing", and live updates are refused). It applies immediately: turning a requirement on moves the affected people's open sessions to this state in the same transaction, and admins already signed in when this feature shipped were moved by the migration.
- **Codes.** Codes from the previous, current and next 30-second step are accepted (clock drift), compared in constant time, and never twice: a code from the last used step or earlier is refused. Setup ends with 10 single-use recovery codes, shown once and stored as keyed HMAC hashes; new ones can be made with a code. Using one sends an email.
- **Limits.** Besides the sign-in limits, each challenge allows 5 tries, and 10 wrong codes in a row lock codes for that account for 15 minutes everywhere (sign-in, turning off, resets), with an email. Failures, lockouts and recovery code use are security audit events.
- **Replacing an authenticator** needs a code from the current one, which keeps working until the new one is confirmed with a valid code.
- **Resetting someone else's.** The super admin may reset anyone below them, admins may reset managers, agents and employees: a reason and a fresh code from their own authenticator are required. The person's authenticator and recovery codes are removed and all their sessions signed out in one transaction; the reset is audited with the reason and the person is emailed. Nobody resets their own. The `superadmin:recover` terminal command also resets the new super admin's two-step sign-in (see below).
- **The key.** Authenticator secrets are encrypted with AES-256-GCM using `MFA_ENCRYPTION_KEY` (32 random bytes, base64: `openssl rand -base64 32`), with `MFA_ENCRYPTION_KEY_ID` saved beside each secret. The server refuses to start without it. Keep a copy in a password manager: with a lost or changed key, nobody's authenticator works and each must be reset (and the super admin recovered from the terminal).

### Super admin ownership

There is always exactly one super admin. It changes hands in two ways, each a single transaction that demotes the current super admin to admin and then promotes the new one:

- **Transfer ownership** (Accounts → "Transfer ownership" on an active admin, `POST /users/:id/transfer-ownership`, super admin only). Needs the super admin's password and a fresh code from their authenticator, and refuses an admin who hasn't set up two-step sign-in. The new super admin is signed out everywhere; the old one keeps the session they used (now as an admin) and their other sessions are signed out. Both are emailed, and it is audited (`account.ownership_transferred`). Wrong codes count towards the two-step lockout.
- **Emergency recovery from the server** when the super admin can't sign in: `pnpm --dir server superadmin:recover --email <address>` (after `pnpm --dir server build`; no API route). It shows the current and the new super admin and asks for the email again; a mismatch changes nothing. The new super admin must be an active admin or employee account (managers and agents hold team and ticket duties: an admin can change their role to employee first). Their two-step sign-in is reset, so they set it up at their next sign-in, and both accounts are signed out everywhere. It is audited with no signed-in actor and marked as a server recovery (`account.ownership_recovered`), and both are emailed when mail is configured.

### Dependency audit

Both apps are checked with `pnpm audit` (run it inside `server/` and inside `client/`). New versions must pass pnpm's minimum release age; never bypass it. Last reviewed 2026-12-09.

**Temporary overrides** (`server/pnpm-workspace.yaml`):

- `'@prisma/config>effect': 3.22.6`: Prisma 7.10 pins `effect` 3.20.0, which has a slow-regex issue (GHSA-7589-6fvf-x4pw). It runs only in Prisma's config loader (`prisma migrate`/`generate`), never in the running API. **Remove this override once Prisma ships a release that pins `effect` 3.22.1 or later.**
- `'engine.io-client>ws': 8.23.1`: `engine.io-client` pins `ws ~8.21.0` (GHSA-37g9-w4hg-h9qr). On the server it is used only by the e2e tests through `socket.io-client`. Remove it once `engine.io-client` allows 8.23 or later.

**Accepted findings (server, development tools only):** 5 moderate findings in `glob` (7, 10 and 13) and `minimatch` (9 and 10), pulled in by `@nestjs/cli` 11 (which pins `glob` 13.0.6) and by Jest (`glob` 7 and 10, which have no fixed release). They cover slow pattern expansion, an abort signal not stopping a scan, `ignore` patterns being weaker than expected, and braces in the working folder's path. These tools only scan this repository with patterns written in its own configuration, never user input, and none of them is part of the running API. Fixing them would mean moving to `@nestjs/cli` 12 (a major upgrade) or forcing `minimatch` 11 onto `glob` versions that were not built for it. Revisit when Nest CLI 12 or Jest 31 is adopted.

**Client:** no known findings. `client/pnpm-workspace.yaml` carries the same `'engine.io-client>ws': 8.23.1` override; in the browser `socket.io-client` uses the built-in WebSocket, so this only keeps the audit clean. Remove it together with the server one.

## Administration home

`/admin` opens with **Needs your attention** (`GET /admin/overview`, `ADMIN` and `SUPER_ADMIN`): short items, each a count with a link to where you fix it, shown only when there is something to report ("Nothing needs your attention" otherwise). The list of administration areas follows.

- **Waiting approvals:** how many, how long the oldest has waited, how many have an approver who is inactive or past the escalation time, and how many wait for the requester's answer.
- **Line managers:** active employees, managers and agents whose line manager is inactive, and those with none (links to the filtered Accounts list).
- **Accounts not activated yet,** and how many activation emails failed.
- **Two-step sign-in:** people required to use it who haven't set it up, and people locked out right now.
- **Teams without a manager.**
- **Categories routing can't place** (only while automatic routing is on): no team with an active manager covers them.
- **The announcement showing now,** if any.
- **Recent changes:** the last 5 audit entries the viewer may see (business history only for admins).
- **System health** (super admin only): background workers that are failing, stuck or late, failed emails, a backup alert with the last good backup, and an unreachable mail server, from the same data as the System health page.

No ticket counts: admins read tickets (All tickets) but don't work them, so nothing here asks them to act on one. Approvals are the exception, and admins can act on them.

## Audit log, logs and monitoring

**Audit log (business history).** Every change to accounts, roles, teams, organization records, categories, tags, routing, settings, announcements, published help articles and company documents is written to the `AuditEvent` table, together with sign-ins, failed sign-ins, sign-outs, session revocations and password changes. Each row records who did it, the action, the record, only the fields that changed (before and after), the time, the session and the request ID. The row is written in the same database transaction as the change: if either fails, both roll back. A database trigger refuses updates, deletes and truncation, the application included. Passwords, tokens and email bodies are never stored. Admins read business history at `/admin/audit-log`; the super admin also sees security events and technical setting changes. Ticket changes stay in each ticket's own history.

**Application logs.** The server writes one JSON object per line with a request ID (also returned as the `X-Request-Id` header, and kept from the request when the caller sends a valid one) and the signed-in user's ID, so all the lines one request produced can be found together. Every request gets an access log line with its route pattern, status and duration; requests over 2 seconds are logged as warnings. Emails, phone numbers, tokens, passwords and other secrets are removed before anything is written. `LOG_LEVEL` (`trace`, `debug`, `info`, `warn`, `error`) sets the minimum level; `LOG_FORMAT=pretty` switches back to Nest's coloured output for local work.

**Health checks.** `GET /health/live` answers while the process is up. `GET /health/ready` returns 503 unless the database answers and the mail and Docling settings are valid. Neither needs a sign-in or reveals details. The super admin's **System health** page (`/admin/system-health`) shows each background worker (email queue, auto-close, reminders, help and company knowledge embeddings, document processing) with its last successful run and recent failures, flags workers that have stopped, shows queue backlogs such as waiting and failed emails, checks whether Docling and Gemini answer, checks the mail server for real (connects, waits for the greeting, says EHLO, upgrades with STARTTLS when offered and signs in if credentials are set, within 10 seconds and without sending anything; cached for a minute), and shows the state of database backups (see [Database backups](#database-backups)).

## Attachments and private storage

Attachments are validated and stored through a backend storage adapter. Local filesystem storage is the default for development. The optional Google Cloud Storage adapter uses private objects; uploads, previews, and downloads pass through authenticated backend routes that recheck current ticket and attachment authorization. The application does not provide public object URLs. GCS requires bucket and runtime identity configuration; real cloud credentials and bucket access must be configured separately. The codebase documents a successful local GCS smoke probe, but a local probe is not evidence for another deployment's identity or bucket configuration.

## Database backups

The server backs up the **database** once a day: `pg_dump` (custom format) is streamed through AES-256-GCM encryption straight into a separate Google Cloud Storage bucket, with nothing written to the server's disk. Every attempt is recorded in the `BackupRun` table (time, trigger, result, object name, size, SHA-256 of the stored bytes, key ID), never the backup itself.

**Not covered.** Attachments and company document files are **not** backed up, and neither is anything written after the last backup. A restored database can name files that no longer exist: their downloads answer 404 "This file is no longer available", and the app shows that as a note, not an error.

### What happens each day

- At the time set on `/admin/settings` (super admin, technical settings; default 02:00 in the business time zone) one server process takes the day's slot (a unique `BackupRun.slot`) and a PostgreSQL advisory lock, so several API instances still make one backup. A failed day is not retried automatically; the super admin is told and can press **Back up now**.
- Sundays (business time) go to `weekly/`, every other day to `daily/`: one upload per run, e.g. `daily/2026-12-10T020000Z-run42.dump.enc`. The server never deletes backups; the bucket's lifecycle rules do.
- The upload is create-only (`ifGenerationMatch: 0`). If `pg_dump` fails part-way, the upload is abandoned, so a truncated backup is never stored.
- After a success the super admin gets a short status email (time, size, object name). After a failure they get an in-app notice (`BACKUP_FAILED`) that is always emailed, with retries. The file itself is never sent anywhere.
- **System health** (`/admin/system-health`) has a "Database backup" section: last success, size, next run, the last restore test, the `pg_dump` version check and the storage estimate. It turns red when the last run failed, when nothing has succeeded for 26 hours, or when backups can't run (missing key, missing or too old `pg_dump`). **Back up now** (super admin) starts a backup at once (`POST /system-health/backups`, 409 while one is running) and is written to the audit log (`backup.requested`, technical scope).

### Size and the free tier

The bucket is meant to stay inside Google Cloud's Always Free tier (5 GB-months of Standard storage in `us-central1`). With 7 days of daily backups and 4 weeks of weekly ones, at most about 12 objects exist at once (lifecycle deletion can lag by a day). On 2026-12-10 an encrypted, compressed dump of the development database was about **0.5 MB** (the test database: also about 0.5 MB), so roughly **10,000** backups of that size fit in 5 GB and a full retention window takes about 6 MB. System health shows the current figure ("about N backups this size fit in the free 5 GB") and warns when the retained backups, or a full window of backups the size of the latest, would pass **4 GB**. Real data, and company knowledge embeddings in particular, grow the dump: watch that line.

### Setting up the bucket (once)

1. **Bucket:** a new bucket used only for backups (never the attachments bucket; the server refuses that). Location **`us-central1`** (single region), storage class **Standard**, **uniform bucket-level access** on, **public access prevention** enforced, **object versioning off**, **soft delete off** (soft-deleted bytes count towards storage), no retention lock.
2. **Lifecycle rules** (Bucket → Lifecycle → Add a rule → Delete object):
   - *Age* 7 days, *object name matches prefix* `daily/`
   - *Age* 28 days, *object name matches prefix* `weekly/`
3. **Write-only identity (deployment step).** Create a dedicated service account (for example `esd-backup-writer`) and grant it **`roles/storage.objectCreator` on the backup bucket only**: no project-level roles. That role can create objects but can't read, list, overwrite or delete them, so a compromised server can't read or destroy existing backups. Attach it to the runtime that runs the API (Cloud Run, GCE and others), **without a key file**. The server uses Google Application Default Credentials, as it does for attachments. Make sure the identity that reads and writes attachments has **no** access to the backup bucket: a project-level Storage role (Storage Admin, Storage Object Viewer) would reach it too, so grant that identity its role on the attachments bucket only. Locally, Application Default Credentials are your own `gcloud auth application-default login`.
4. **Read access for the operator only.** Restores need to read the bucket, which the server can't. Grant `roles/storage.objectViewer` on the backup bucket to your own Google account, and use it from a terminal only when needed (`gcloud auth application-default login`, or `--credentials <key file>` for a reader service account key kept outside the server). Nothing is stored by the app.

### Configuration (`server/.env`)

| Variable | Purpose |
| --- | --- |
| `BACKUP_ENCRYPTION_KEY` | 32 random bytes, base64: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `BACKUP_ENCRYPTION_KEY_ID` | A short label stored with every backup, e.g. `2026-12` |
| `BACKUP_GCS_BUCKET` | The backup bucket; `BACKUP_GCS_PROJECT_ID` optional (defaults to `GCS_PROJECT_ID`) |
| `BACKUP_LOCAL_DIR` | Development only: with no backup bucket and `STORAGE_PROVIDER=local`, backups go here (default `.backups`) with the same `daily/` and `weekly/` folders, pruned after 7 and 28 days like the bucket |
| `PG_BIN_DIR` | Folder holding `pg_dump` and `pg_restore` when they aren't on `PATH` |
| `PG_DOCKER_CONTAINER` | Local development: the name of a running Docker container that has the tools (the database container, `enterprise-service-desk-db`). They then run through `docker exec` and `PG_BIN_DIR` is ignored. Leave it empty in deployments |

**The key.** Keep the key and its ID in a password manager **outside the server** (and outside this repository). Without it every backup is unreadable, and nobody, Google included, can recover it. The key ID is written into each backup's header and authenticated with it. When you change the key, keep the old one (with its ID): backups made with it still need it until the lifecycle rules delete them. A restore with the wrong key stops with `This backup was encrypted with key "<id>"`.

**`pg_dump` is a deployment requirement.** The deployment image includes the PostgreSQL client tools, at least as new as the database server (PostgreSQL 17 here): the matching `postgresql-client` package, with `PG_BIN_DIR` set if they aren't on `PATH`. System health compares `pg_dump --version` with the server's `server_version_num` and stays red while `pg_dump` is missing or older; this works the same in both modes below.

**Local development: the tools inside the database container.** Nothing needs installing on Windows: the Docker database container (`pgvector/pgvector:pg17`) already has `pg_dump` and `pg_restore`. Set `PG_DOCKER_CONTAINER=enterprise-service-desk-db` in `server/.env` (as `.env.example` does), with `docker compose up -d postgres` running. The server then runs `docker exec -i -e PGHOST -e PGPORT … <container> pg_dump …` with an argument list, never a shell command, and the container name must match Docker's naming rules. Each `-e` names a variable without a value, so Docker copies the value (the password included) from its own environment and nothing secret appears on a command line or in a process list. Inside the container `localhost` is the database itself, so a URL pointing at this machine's loopback address (`localhost`, `127.0.0.1`, `::1`) is redirected to the container's own server on its internal port 5432; other hosts are used as they are. Backups, `backup:restore` and `backup:verify` (including its temporary database) all work this way, and `pg_restore` reads the dump from stdin, since the container can't see this machine's files. The e2e tests read `PG_DOCKER_CONTAINER` and `PG_BIN_DIR` from `server/.env` too.

### Terminal commands (no API routes)

Run from `server/` after `pnpm build` (they use the built `dist`, so they work on a server without development tools):

```sh
pnpm backup:run                                          # back up now, wait for the result
pnpm backup:list [--credentials <key file>]              # objects in the bucket, matched to recorded runs
pnpm backup:restore --object <name> --target <url> [--credentials <key file>]
pnpm backup:verify [--credentials <key file>] [--admin-url <url>]
```

- **`backup:restore`** refuses the live database (`DATABASE_URL`, however the host is spelled) and any target that already has tables. It downloads into a private temporary folder, checks the SHA-256 against the recorded run when the database is reachable, decrypts (the GCM tag must match before anything is restored), runs `pg_restore --no-owner --no-privileges --exit-on-error`, and deletes the temporary files. The target needs the `vector` and `pg_trgm` extensions available.
- **`backup:verify`** restores the latest successful backup into a temporary `esd_verify_…` database, checks that `User`, `SystemSettings`, `AuditEvent` and `_prisma_migrations` have rows (and reports the ticket count), always drops it, and records the result on that `BackupRun`, which System health shows. Creating the database needs `CREATEDB`; pass `--admin-url` (a URL on the same server with that right) when the app's database user doesn't have it.

### Restore drill (do it once, then every few months)

1. Sign in as the operator: `gcloud auth application-default login` (an account with read access to the backup bucket), and make sure `BACKUP_ENCRYPTION_KEY` and `BACKUP_ENCRYPTION_KEY_ID` in `server/.env` are the ones the backup was made with.
2. `pnpm backup:list` and pick an object.
3. Create an empty database, e.g. `CREATE DATABASE esd_restore_drill;`.
4. `pnpm backup:restore --object daily/2026-12-10T020000Z-run42.dump.enc --target postgresql://USER:PASSWORD@HOST:5432/esd_restore_drill`
5. Point a local API at it (`DATABASE_URL`), sign in, and open a few tickets. Files show "This file is no longer available" if they were deleted since.
6. Drop the drill database. Run `pnpm backup:verify` between drills; System health shows when it last passed.

For a real recovery, restore into a new database, check it, then point `DATABASE_URL` at it and restart the API.

## Analytics and privacy

Operational analytics are available to Managers as aggregate statistics. They include line manager approval: requests waiting now, approved and declined in the period, the median wait for a decision, and how many skipped approval (nobody could approve, an administrator skipped it, or support moved them into an approval category). Responses contain bounded counts, catalog names, scope labels, and aggregate durations rather than ticket records, requester identities, or communications. The one per-person figure is each Agent's average requester rating (with its rating count); individual ratings and reviews stay on the tickets. Analytics access does not grant ticket-detail or employee-directory access.

## AI knowledge base (decided; implementation in progress)

The knowledge base will provide advisory solution suggestions grounded in approved company knowledge. It is separate from requester drafting assistance and Manager AI routing.

Decisions:

- **Storage.** Store vectors in the existing PostgreSQL 17 database using pgvector, not a separate vector database. Use Prisma for ordinary data operations and raw SQL for vector operations.
- **Embeddings and chunking.** Use Gemini embeddings and deterministic server-side chunking. The planned vector dimension is 768, but verify the selected Gemini embedding model and supported output dimension before creating the application vector column or migration. Initial content is English only.
- **Company documents.** Approved company documents such as policies, runbooks, API documentation and project briefings are knowledge sources. They must be reviewed for personal, confidential or classified information before indexing. Their audience is `ALL_STAFF`. Only `SUPER_ADMIN` manages document uploads and lifecycle (upload, review, publish, retry). `ADMIN` gets a read-only view: the document list, details and original files.
- **Ticket-derived cases.** A resolved work cycle contributes only its resolution summary and selected ticket metadata: category, tags, priority, affected regions and affected departments. Do not create a second AI-generated or sanitized problem description from the original ticket description. Do not index the original ticket title/description, requester identity, assigned personnel, conversations, internal notes, attachments, or invoice/financial records.
- **Resolution quality.** A non-empty resolution summary is mandatory when changing a ticket to `RESOLVED`; whitespace-only content is invalid. The existing summary remains visible to the requester. The person resolving the ticket should document: the problem addressed, the confirmed cause if known, the action taken, and how the result was verified. Unknown causes must be stated as unknown rather than invented. The summary is the primary ticket-derived knowledge content; metadata supplies retrieval context.
- **Ticket sanitization.** The resolution summary and selected metadata must be checked for personal or sensitive information before embedding. Sanitization must not invent or alter technical facts. AI may assist with detecting or removing sensitive data, but it must not generate causes, fixes or verification claims. The original ticket and work-cycle history remain unchanged; only a sanitized knowledge copy may be indexed.
- **Ticket audience and authorization.** Ticket-derived cases use the `SUPPORT_STAFF` audience. The initial assistant is for Agents and Managers and must reuse existing ticket authorization; it must not introduce a parallel ticket-visibility policy. Approved company documents use `ALL_STAFF`. Retrieval filters by audience server-side before content reaches a model. Suggestions are advisory and never change ticket state.
- **Background processing.** Ticket knowledge ingestion runs asynchronously and must not delay resolve or reopen transactions. Only eligible ended work cycles with outcome `RESOLVED` or `CLOSED` and a non-empty resolution summary may be considered. Reopening immediately deactivates the previous cycle's knowledge source in the same transaction; a worker must recheck eligibility before publishing embeddings. A later resolution creates knowledge for the new work cycle. Preserve old work-cycle history.
- **Excluded sources.** Do not ingest invoices or derive license/asset facts from them. HR and financial knowledge should come from approved company policies and procedures, not personal invoices or financial records.
- **Historical examples.** Synthetic historical incidents for testing are standalone knowledge records, never fake `Ticket` rows.
- **Limits.** The knowledge feature has its own quota, separate from requester drafting and Manager AI routing.

The human-review policy for automatically prepared ticket-derived cases before indexing remains to be decided. Do not implement ticket-case publication until that policy is approved.

### Company document conversion operations

PDF conversion attempts are recorded per Company Knowledge document version. A `SUBMISSION_UNKNOWN` attempt means the API request may have been accepted but its task ID was not durably received. The worker must not submit that attempt again. Do not resolve an unknown attempt merely because time has passed.

Before resolving one, a `SUPER_ADMIN` must use the Docling deployment's operational records to establish that the ambiguous request was not accepted or that no corresponding task can still run. If that cannot be established, leave the attempt unresolved and escalate rather than risk duplicate processing. Use the attempt ID and version ID from the database, without reading or copying document contents:

```sql
SELECT "id", "versionId", "attemptNumber", "state", "createdAt"
FROM "CompanyKnowledgeDoclingAttempt"
WHERE "state" = 'SUBMISSION_UNKNOWN'
ORDER BY "createdAt" ASC;
```

After confirming it is safe to abandon, submit an authenticated request as `SUPER_ADMIN` to `POST /company-knowledge/versions/{versionId}/docling-attempts/{attemptId}/resolve-unknown` with a non-empty `reason` (maximum 1000 characters). The reason should record the operational evidence, not document contents, credentials, or raw upstream errors. The service records the administrator, timestamp, and reason on the attempt. Abandonment does not submit or retry the PDF; when Docling is enabled, a separate explicit request to `POST /company-knowledge/versions/{versionId}/retry` is required to create a new attempt.

The durable task lifecycle is separated from its HTTP transport. The Docling HTTP adapter is disabled by default and is registered with the Company Knowledge worker only when `COMPANY_KNOWLEDGE_DOCLING_ENABLED=true`. With Docling disabled, PDFs without an existing Docling attempt continue through the local extraction path; versions with a durable attempt remain queued rather than being rerouted. When enabled, the worker resumes durable Docling attempts and stores each successful extraction as an immutable revision while maintaining the legacy extracted-text record.

## Technology and architecture

| Area | Technology |
| --- | --- |
| Web client | React 19, TypeScript, Vite, React Router, Redux Toolkit |
| API | NestJS 11, TypeScript, REST |
| Data | PostgreSQL 17, Prisma 7 |
| Validation and forms | Zod, React Hook Form, class-validator |
| Authentication | JWT access tokens, rotating refresh sessions, HTTP-only cookies |
| Attachments | Local filesystem adapter; optional Google Cloud Storage |
| Email | Nodemailer with configurable SMTP provider |
| AI | Optional Gemini API integration |
| Package manager | pnpm |

The repository contains two independently installed pnpm applications, not a pnpm workspace. The React client calls the NestJS API over HTTP. The server owns business rules, authorization, validation, storage access, and Prisma/PostgreSQL operations; the browser never connects directly to the database. The root package contains convenience scripts only.

## Repository layout

```text
client/          React application, UI, API services, and browser checks
server/          NestJS application, Prisma schema/migrations, and server tests
docs/            role-features.md, the current feature tracker (the rest of the folder is gitignored older notes)
README.md         Project overview and local setup
package.json      Root convenience scripts
```

## Local development

### Prerequisites

- Node.js 24.x (the repository's `.node-version` specifies the local version)
- pnpm 11.9.0
- PostgreSQL 17
- For backups and the backup tests, `pg_dump` and `pg_restore` 17: locally the Docker database container's own (`PG_DOCKER_CONTAINER`), in deployments the image's client tools
- Git

### Install dependencies

Run from the repository root:

```sh
pnpm install:apps
```

This invokes the root script to install the server and client independently using their frozen lockfiles.

### Configure the environment

Copy `server/.env.example` to `server/.env` and `client/.env.example` to `client/.env`. Configure local values in those ignored files. The backend uses `DATABASE_URL` for PostgreSQL and requires `INITIAL_SETUP_SECRET`; set `MFA_ENCRYPTION_KEY` (required, see "Two-step sign-in"); configure `JWT_SECRET`, `ALLOWED_ORIGINS`, and other values as appropriate for your environment. `start:dev` loads `server/.env`. The client-side `VITE_API_URL` is public configuration and must not contain secrets.

Optional integration variables are listed by name in the examples: `GEMINI_API_KEY`, `AI_MODEL`, `MAIL_PROVIDER`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`, `APP_PUBLIC_URL`, `API_PUBLIC_URL`, `HELP_SEARCH_MIN_SIMILARITY`, `STORAGE_PROVIDER`, `ATTACHMENT_STORAGE_DIR`, `GCS_BUCKET_NAME`, `GCS_PROJECT_ID`, `COMPANY_KNOWLEDGE_DOCLING_ENABLED`, `COMPANY_KNOWLEDGE_DOCLING_BASE_URL`, `COMPANY_KNOWLEDGE_DOCLING_API_KEY`, `COMPANY_KNOWLEDGE_DOCLING_SUBMISSION_TIMEOUT_MS`, `COMPANY_KNOWLEDGE_DOCLING_POLLING_TIMEOUT_MS`, and `COMPANY_KNOWLEDGE_DOCLING_RESULT_TIMEOUT_MS`, `LOG_LEVEL` and `LOG_FORMAT`, and for backups `BACKUP_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY_ID`, `BACKUP_GCS_BUCKET`, `BACKUP_GCS_PROJECT_ID`, `BACKUP_LOCAL_DIR`, `PG_BIN_DIR` and `PG_DOCKER_CONTAINER`. GCS uses standard Google Application Default Credentials (`GOOGLE_APPLICATION_CREDENTIALS` is optional); do not commit credential files. Review all options and security constraints in the [server environment example](server/.env.example) and [client environment example](client/.env.example).

### Prepare the database

For an evaluation with the included manual fixtures, create a fresh local PostgreSQL database named `enterprise_service_desk_manual`. Keep it separate from any existing development or production database. Set `DATABASE_URL` in `server/.env` to that database. From the repository root:

```sh
pnpm --dir server exec prisma generate --config prisma7.config.ts
pnpm --dir server exec prisma migrate deploy --config prisma7.config.ts
```

These commands generate the Prisma client and apply committed migrations to the configured local database. They are not reset commands. The protected setup flow creates the initial administrator using `INITIAL_SETUP_SECRET`.

### Start both applications

In separate terminals from the repository root:

```sh
pnpm --dir server start:dev
pnpm --dir client dev
```

The API defaults to `http://localhost:8000` and the client to `http://localhost:3000`. Set `VITE_API_URL` in the client environment if the API uses another base URL. Configure a local SMTP sink such as Mailpit if you want to receive the initial administrator activation email; the setup flow requires completing that activation before fixture provisioning.

### Create the initial administrator and provision local fixtures

Open the application and follow the protected `/setup` flow to create the initial `SUPER_ADMIN`. You choose the identity and complete account activation from the email link; the seed utility never creates or sets a password for this account. Sign in, then confirm setup is locked. Stop the backend temporarily before provisioning.

The supported root command `pnpm manual-test:seed` provisions **10 synthetic manual-test accounts** plus organization and catalog fixtures. It requires exactly one active, activated, password-bearing `SUPER_ADMIN` and an otherwise empty manual database. It accepts only a loopback PostgreSQL URL for the exact `enterprise_service_desk_manual` database through `MANUAL_TEST_DATABASE_URL`; it does not fall back to `DATABASE_URL` or `TEST_DATABASE_URL`. In PowerShell, from the repository root, set that variable to the same dedicated manual database and run:

```powershell
$env:MANUAL_TEST_DATABASE_URL = 'postgresql://USER:PASSWORD@127.0.0.1:5432/enterprise_service_desk_manual'
pnpm manual-test:seed
```

Restart the backend, then sign in at `http://localhost:3000/login` with one of the login-enabled synthetic accounts below. The fixture emails use the reserved `example.test` domain. This command is for a **fresh local evaluation database only**; it refuses to merge into an existing scenario. It never deletes data. A complete existing fixture set is a no-op, preserving account changes and manual progress; a partial set or other preexisting non-bootstrap data is rejected. It creates no tickets.

#### LOCAL DEMO ACCOUNTS — local evaluation only

The current seed provisions 10 accounts rather than a five-account set. Usernames are not part of the current identity model; log in with email. The eight active, activated accounts with passwords can sign in. All password-bearing fixtures share the synthetic local-only password shown below. The seed sets activation timestamps directly but leaves email verification unset for every seeded account; these are test fixtures, not production identities. `manual-pending` has no password and needs the documented activation flow; `manual-inactive` cannot sign in while inactive.

| Role | Username | Email | Password |
| --- | --- | --- | --- |
| `ADMIN` | — | `manual-admin@example.test` | `ManualDesk!2026` |
| `MANAGER` | — | `manual-manager-a@example.test` | `ManualDesk!2026` |
| `MANAGER` | — | `manual-manager-b@example.test` | `ManualDesk!2026` |
| `AGENT` | — | `manual-agent-a@example.test` | `ManualDesk!2026` |
| `AGENT` | — | `manual-agent-b@example.test` | `ManualDesk!2026` |
| `AGENT` | — | `manual-agent-c@example.test` | `ManualDesk!2026` |
| `EMPLOYEE` | — | `manual-employee-a@example.test` | `ManualDesk!2026` |
| `EMPLOYEE` | — | `manual-employee-b@example.test` | `ManualDesk!2026` |
| `AGENT` | — | `manual-pending@example.test` | Not set |
| `AGENT` | — | `manual-inactive@example.test` | `ManualDesk!2026` |

These published credentials apply only to the synthetic accounts in the dedicated manual database. Do not use them outside a local evaluation environment. The initial `SUPER_ADMIN` credentials are chosen by you and are not listed here.

## Build, lint, and tests

Commands below correspond to scripts in the root, client, and server package manifests:

```sh
pnpm build
pnpm --dir server lint
pnpm --dir server typecheck
pnpm --dir server test
pnpm --dir server test:e2e
pnpm --dir server test:db:reset
pnpm --dir server test:dependencies
pnpm --dir client lint
pnpm --dir client build
pnpm --dir client test:phone
pnpm --dir client test:browser
pnpm --dir client test:a11y
```

Server end-to-end tests require a separately configured isolated PostgreSQL test database (`TEST_DATABASE_URL`). The backup suite runs the real `pg_dump` and `pg_restore` (inside `PG_DOCKER_CONTAINER`, or on `PATH`/in `PG_BIN_DIR`). Do not point tests at a development or production database. The suites share that database, so `test:e2e` always runs them one at a time (`--runInBand`, `maxWorkers: 1`); the test setup refuses to start in a second Jest worker. Every e2e suite deletes what it creates; `pnpm --dir server test:db:reset` empties the test database and applies all migrations again (it refuses any database whose name doesn't end in `_test`, or that is also `DATABASE_URL`). Prisma asks for explicit confirmation when an AI agent runs it. `pnpm --dir client test:browser` runs browser workflows and needs a running local API and a built client. `pnpm --dir server test:dependencies` is an offline compatibility check.

### Accessibility checks

The browser flows check accessibility as they go, with [axe-core](https://github.com/dequelabs/axe-core) (a client dev dependency, loaded into the page by the test harness; nothing ships to users).

- **What is scanned.** Every page state the flows reach, for each role they use (employee, manager, agent, admin, super admin, and signed out): pages, open dialogs and confirmations, sign-in, activation and password reset, the two-step sign-in code and setup steps, and phone width where the flows resize. Each state is scanned once in light mode and once in dark mode. A state is the role, the page (ids collapsed), its main heading, the open dialog, the visible form fields and the screen width. Loading screens are skipped, toasts are checked on their own (so one covering a button isn't blamed on the button), and results are dropped if the page changes during a scan.
- **Rules.** WCAG 2.0, 2.1 and 2.2 at levels A and AA, plus axe's best-practice rules.
- **When it fails.** Any **serious** or **critical** violation fails the flow at its end, listing each one (rule, role, page, dialog, theme). **Moderate** and **minor** findings, and every best-practice rule, are reported without failing.
- **Running it.** `pnpm --dir client test:browser` scans by default. `pnpm --dir client test:a11y` runs the same flows and then prints one merged report grouped by rule and page, saved as `eds-a11y-report.md` in the system temp folder (each flow also writes `eds-a11y-<flow>.json` there). `A11Y=0 pnpm --dir client test:browser` turns scanning off for a quicker local run; don't use it to get a failing change through.
- **Fixing a finding.** The report names the rule, links to its explanation, and shows example elements and, for contrast or overlap, the colours or covering element involved. Fix the component rather than the test: these rules describe what a person using a screen reader, voice control, a keyboard or a small screen runs into.

**What automated checks don't catch.** Axe only finds problems a machine can measure, which is a part of what people actually run into. It can't tell whether:

- the keyboard order makes sense, focus is visible everywhere, focus moves to a dialog and back when it closes, and nothing traps the keyboard;
- names and labels are meaningful ("Delete" vs "Delete ticket #142"), and announcements (toasts, live updates, errors) are spoken at the right moment and not twice;
- a screen reader (NVDA or JAWS on Windows, VoiceOver on macOS and iOS, TalkBack on Android) actually reads the page in a sensible order;
- the layout still works at 200% and 400% zoom and with larger text, beyond the widths the flows test;
- colour is the only way something is shown, motion respects "reduce motion", and time limits can be extended;
- the wording is plain and the instructions are understandable.

So keep testing by hand for new screens and big changes: go through the flow with only the keyboard, then with a screen reader, then zoomed in.
