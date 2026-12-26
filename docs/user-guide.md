# User guide

This guide explains how to use the service desk, by role. You only see the parts of the app your role allows.

- [Everyone](#everyone)
- [Employees](#employees)
- [Agents and managers](#agents-and-managers)
- [Only managers](#only-managers)
- [Approvers (line managers and department heads)](#approvers)
- [Admins](#admins)
- [Super admin](#super-admin)
- [Running the server](#running-the-server): commands that have no button in the app

---

## Everyone

### Signing in
1. Open the sign-in page and enter your work email and password.
2. If two-step sign-in is on for you, enter the 6-digit code from your authenticator app. If you lost your phone, choose **Use a recovery code**.
3. Forgot your password? Choose **Forgot password?** and follow the emailed link.

If you type a wrong password a few times, you have to wait before the next try, and the message says how long. The waits get longer, up to 15 minutes. After the 11th wrong password in a row your account is locked. To unlock it, choose **Forgot password?** and set a new password, or ask an administrator. You get an email when your account is locked. Browsers where you are signed in, or signed in before, keep working, so nobody can lock you out by guessing.

New accounts get an activation email. Open the link and choose a password: at least 8 characters, not a common password, and not containing your name or email address. If it never arrived, use **Didn't get your activation email?** on the sign-in page.

![The sign-in page](images/sign-in.png)

### Signing out
Choose **Sign out** next to your name. Your account is hidden at once in every tab. If the server can't be reached, the app says it couldn't finish. Keep the page open, or choose **Try again**; it also keeps trying by itself. On a shared computer, wait for **You have been signed out** before you leave.

### Your account
Open **Account settings** from your name at the bottom of the sidebar, or the settings icon in the top bar. There you can:
- update your details and change your password;
- set up or replace two-step sign-in, and make new recovery codes. Setting it up for the first time also asks for a code we email you (it lasts 10 minutes; choose **Send a new code** if it didn't arrive). Once you confirm, your other devices are signed out;
- choose which notifications are also emailed to you;
- see where you're signed in, and sign out other devices;
- see your line managers;
- **download your data**: choose **Download my data**. The file is prepared in the background and appears in the list when it's ready. You can download it for 24 hours, once a day.

### Long lists
Ticket lists, accounts, the audit log, company documents and the catalogs (categories, tags, regions, departments, teams, specialties) show 20 rows a page (the audit log shows 50). The bottom of the list shows which rows you see, such as "21–40 of 312", and the page numbers. Changing a search or filter goes back to page 1. The page is part of the address, so the browser's back button and refresh keep it.

### Notifications
The bell shows what's new; **Notifications** lists everything, with filters. Each email has an **Unsubscribe** link.

### Help center
Open **Help center** to read articles. Search with any words you remember: the best matches come first, and small typos are fine. Tell us if an article helped with **Was this helpful?**. If it didn't, choose **Raise a request** to ask support, with the article's title filled in.

### Assistant
If your organization has turned it on, choose **Assistant** in the header on any page. You can ask it how to fix a problem (it answers from help articles), ask about the requests you raised or follow, or ask it to prepare a request or a reply for you. Agents and managers can also ask about their work and about any ticket. Use the thumbs under an answer to say whether it helped; after a thumbs down you can pick a reason. You can change or take back your vote.
- It never sends anything by itself. It shows a draft: check it, change anything you like, and choose **Create request** or **Send reply**. If you have no home region or department, the draft starts with none selected: pick the affected ones on the draft before you can create it. Choose **Discard** if you don't want it.
- It sees only what you can see yourself, and never internal notes.
- It can look in short summaries of your older chats. They are only yours and go when you delete the chat.
- It can tell you who answered on a request, what they asked, and why a request is blocked.
- If it couldn't answer, choose **Try again**.
- **All conversations** lists your past chats. **Delete** removes one from your list.
- Old messages are removed after the period your organization sets.
- There's a limit on how much you can use it each minute, hour and day. If it's busy for the minute, it tells you how many seconds to wait; if it's busy for the day, try again tomorrow, or use **New request** as usual.

### Privacy
The **Privacy notice** link on the sign-in page explains what's kept, for how long, and who to contact.

---

## Employees

### Raise a request
1. Choose **New request**.
2. Write a short title and describe the problem (in words, up to 4,000 characters; a counter appears near the limit). Articles that might help appear under **Might help** as you type. If it says it is searching by words only, some matches may be missing; try the words an article would use. If one solves it, choose **This solved my problem**.
3. Pick a category and answer its questions, if it has any. Under **Who is affected**, choose every region and department that has the problem. Drop files on the form or choose them, if they help.
4. Choose **Submit request**.

Your draft is kept if the page reloads before you submit.

![The new request form, with a matching help article beside it](images/new-request.png)

### Follow a request
Open **My Requests** and choose a request to see its status, the expected time, the team and agent helping you, and the conversation with support.
- Write in the conversation and choose **Send message**.
- When support needs something from you, or can't continue yet, a box at the top says what, who wrote it and since when.
- **Edit details** while nobody has started working on it yet. **Edit history** shows what was changed on your request, by you or by support.
- **Cancel ticket** if you no longer need it, before support starts working on it.
- **Add follower** so colleagues (or your line manager) can follow it. A follower can read the whole ticket, so you're asked to confirm. Support can add your line managers and support staff; you're told when they do. You can remove any follower.
- **Following** on the My Requests page lists requests of others that you follow. You can read them, but not write in them.

If someone else reported the same problem, your page can say "Support is handling this together with another request", with its status. Nothing changes for you: write on your own request as always, and support answers you there. You don't see the other request, and the other person doesn't see yours. When the problem is solved, yours is resolved too.

![An employee's request with the conversation](images/employee-request.png)

### When it's resolved
- Choose **Yes, close it** if it's fixed, or **Still broken** and say what is wrong.
- **Rate** the help you got (1–5 stars, with an optional comment). You can change your rating later.
- A resolved request closes by itself after a while. You get a warning first, and a notice when it closes.
- You can open a closed request again with **Reopen ticket** and a reason. If it was closed because nobody replied, you can also write in the box on the request page and choose **Send reply and reopen**. Replying to the email doesn't reach support.

### Requests that need approval
Some categories need your line manager to approve first. The request shows who it's waiting for. Your approver may ask you a question: answer it on the request page. If it's declined, the reason is shown, and you can raise a new request.

---

## Agents and managers

Agents and managers are the support team. Any of you can work on any ticket; you don't have to be assigned. A ticket belongs to a team and can have one agent, the person doing the work.

### Find your work
- The **Dashboard**, the page you start on, shows what's overdue or due today, what waits for the employee, how many tickets are unassigned, and your subtasks. Managers see the work of their teams.
- **My work**: tickets you have, and tickets where you have a subtask.
- **My team**: the tickets of your teams, also those your team helps with. Turn on **No agent yet** to see what nobody has taken.
- **Unassigned**: new tickets without a team.
- **Subtasks**: your subtasks, and those of your teams that nobody has yet. Managers see all subtasks of their teams.
- **All tickets**: every ticket, except requests that still wait for approval.
- **Work History**: what you worked on before. **Export my work** downloads it.

You can sort, filter, and keep filters with **Save view**.

![An agent's list of work](images/agent-queue.png)

### Take a ticket or give it away
- **Take it** makes you the agent. If the ticket isn't in one of your teams, it moves to yours. You choose the team if you're in several, and say why if it had another team. If a colleague was faster, you're told who has it.
- **Assign** gives it to a team and, if you want, an agent. You see how many open tickets each person has. If you change the team, write why; other support staff can read it.
- **New** means nobody has the ticket. **Assigned** means someone has it but hasn't started.

### Work on a ticket
1. Open the ticket. You can see who else is viewing it or typing.
2. Choose **Change status** when something changes. For **Waiting for employee** you write what you need. For **Blocked** you write why. For **Resolved** you write what fixed it. The employee reads all three.
3. Write in **Conversation** to answer the employee, or in **Internal notes** for support only. You can insert a reply template or attach a help article.

The deadline stops while a ticket waits for the employee. It keeps running while a ticket is blocked.

Other useful actions:
- **Edit details** changes the title, description, category, tags and who is affected. If a colleague changes something else meanwhile, both changes are saved. If you both change the same field, you see the two versions and choose **Keep my version** or **Use the saved version**.
- **A new category moves the ticket.** If the current team doesn't handle the new category, the ticket goes to a team that does, by the routing rules. Anyone who had taken it is taken off and told. It stays where it is if no team handles the category or automatic routing is off.
- **Edit history** lists every change to those details, with the text before and after. The employee sees it too.
- **Add follower**: the employee's line managers, agents and managers. Only the employee can add other colleagues. The employee is told who you add.
- **Get suggestion** looks in the company documents and help articles for a solution, if it is switched on. Check the sources before you use it.
- Tick up to 50 tickets in a list to change their status, assign them, or (managers) set the priority.
- **Work history** on the ticket shows every change of status, team, agent and priority: who, when and why. Employees don't see it.

![A ticket as an agent sees it](images/agent-ticket.png)

### Write a help article from a ticket
1. Choose **Create draft article** under **Help article** on the ticket. It works in any status. A ticket has one article at most; if there is one already, you see who writes it or a link to it.
2. Fill in the three parts: the problem, the cause and the steps. The ticket is next to your text. Articles use simple formatting: `## heading`, `**bold**`, `- list`, `1. steps`, `[text](https://…)` links and tables.
3. If a similar article already exists, choose **Improve this one instead**. Employees keep seeing the old text until a manager publishes yours.
4. **Save draft** keeps it for later. **Send for review** gives it to the managers. The app warns you if the text has an email address or phone number.

When a manager asks you for an article, you're told, and it's under **To write** in the **Help center**. You can also **Pass it on** to someone in the ticket's teams, or choose **Not useful** and say why.

### Get help from another team
Choose **Create subtask** and pick the team. That team then sees the ticket in **My team** too, and both teams are equal: anyone in either team can work on the ticket and resolve it. An agent of the other team can choose **Take it** on the subtask.

If a subtask isn't finished when you resolve the ticket, the app asks first. After that, subtasks can't be changed.

### Two tickets about the same problem
Under **Linked tickets**, choose **Merge** and enter the number of the ticket you want to work on.
- The merged ticket stays open for its employee, who writes there as before. You see those messages in the main ticket, with the employee's name.
- When you write in the main ticket, choose under **Reply to** who gets it: its own employee, one of the others, or **Everyone**. If everyone gets it, leave out names and personal details.
- When you resolve the main ticket, the merged ones are resolved with the same text.
- Was it a mistake? Open the merged ticket and choose **Not a duplicate**. It goes back to its team.

For one big problem that many people report, choose **Link a ticket** and then **Affected by incident**. The tickets stay separate, and you can resolve them together with the main one.

### Reply templates
Under **Reply templates**, keep replies you send often. Details such as `{{requester.firstName}}` fill themselves in. Everyone in a team can use the team's templates; the team's managers change them.

---

## Only managers

You can do everything above. For the tickets of the teams you manage, and tickets those teams help with, you can also:
- set the priority. The deadlines follow from it;
- **Decline** a request, with a reason the employee sees. This is final;
- **Close ticket** after it is resolved, or **Reopen ticket** with a reason.

If a ticket has no team, or none of its teams has a manager, any manager can do this.

You're told when a ticket reaches your team, when a subtask reaches it without an agent, when an employee writes and nobody has the ticket, when a ticket is late, and when an employee gives 1 or 2 stars. If a team has several managers, all of them are told.

![The tickets of a manager's team](images/manager-queue.png)

### Analytics and exports
- **Analytics** shows volumes, response times, ratings, backlog and the work of each team for the last 7, 30 or 90 days. The **AI** tab shows how helpful assistant answers and suggested solutions were, why not, and the questions the AI couldn't answer. **Download CSV** saves the tables of every tab.
- On **All tickets**, **Export** saves the tickets matching your filters as a CSV or ZIP file. Give the reason you need it. The file is ready in a few moments and can be downloaded for 24 hours.

### Help center
Review articles that agents submit, then publish them, choose **Request changes**, or archive and restore them. An article from a ticket shows the ticket's status and rating, and you can also **Reject** it with a reason; the writer is told. Published articles are for everyone.

**Ask for an article** on a ticket of your team asks one person to write it, in any status, with a note if you want. The person who resolved the ticket is suggested first. If that person leaves the team, you're told and choose someone else.

The **Unanswered questions** tab has two lists, without names of people: what was asked in the assistant, and tickets where the suggested solution had no source or was rated as not answered or out of date. Agents see it too. Choose **Write an article** to start one, or **Dismiss** what needs none.

---

## Approvers

If someone reports to you, or you head a department, you may be asked to approve their requests.
1. Open **Approvals** (it shows a count).
2. Read the request: what was submitted and who asked.
3. Choose **Approve**, **Decline** (with a reason the requester sees), or **Ask** the requester a question.

You get reminders while a request waits. If you don't decide, it goes to your own line manager after a few days.

![A request waiting for approval](images/approval.png)

---

## Admins

Admins run the organization. They can read every ticket but don't change tickets.
- **Administration** (home) lists what needs attention: waiting approvals, accounts not activated yet, teams without a manager, and more.
- **Accounts**: create people, edit them, change roles, deactivate and reactivate them, set their line managers, unlock them after too many wrong passwords (**Unlock account**), require two-step sign-in, or **Import** them from Excel or CSV (the first step offers a CSV template with every column named). Each row's actions are in its **⋯** menu; an erased account ("Former user #id") has none, because it can't be changed. An import row for an erased account is refused. The **No line manager** and **Inactive line manager** chips narrow the list.
- **Organization**: regions, departments (with a department head), specialties and teams. A team has members, specialties, one region or all regions, and one or more managers (**Add manager**). If a team has no manager, nobody is told about its new and late tickets.
- **Ticket configuration**: categories, their question forms and approval rules, and tags.
- **Ticket routing**: how new tickets reach a team. Choose which specialty handles each category, and whether the teams that fit take turns or the one with the fewest open tickets gets the ticket. If no team fits, the ticket goes to **Unassigned**. The agent is never chosen for you.
- **Waiting approvals**: approve on behalf of an approver, or skip approval, with a reason.
- **Announcements**: show a banner to everyone.
- **Business settings**: response targets, business hours, ticket timings, two-step sign-in per role, and the privacy contact.
- Requiring two-step sign-in for a person or a role signs out, at once, everyone affected who hasn't set up an authenticator. The confirm dialog tells you how many people that is. They sign in again with their password and must set up an authenticator before they can do anything else.
- Changing someone's role to employee also stops them following tickets that someone other than the requester added them to, unless they are the requester's line manager. The dialog says how many. Giving the role back doesn't restore it.
- **Audit log**: who changed what, and when. This includes who added or removed followers.
- **All tickets**: look up any ticket, read-only, and export tickets.

![The administration home](images/administration.png)

---

## Super admin

The super admin can do everything an admin can, plus:
- **System settings**: AI features (including **Assistant chat**, off by default), help search, email timing, backups, the export limit, and **Data retention** (how long tickets, attachments, audit entries and assistant messages are kept; assistant messages at most 365 days and never longer than tickets keep their personal content). Use **Preview** before saving; shorter periods start after 7 days.
- **New accounts**, in **System settings**: list your company's email domains, and only those addresses can get an account. Empty allows any address. Existing accounts keep working.
- **System health**: background jobs, email queues, the mail server and database backups, including **Back up now**.
- **Analytics**: how helpful the assistant and the suggested solutions were, and the questions the AI couldn't answer. Choose **Upload a document** to add what is missing, or **Dismiss**. Ticket numbers stay with managers.
- **Company knowledge**: upload, review and publish documents for AI answers. For each one, choose who may get it: **Everyone** (also through the assistant), **Support staff** (agents and managers, in suggested solutions) or **Admins only** (never in AI answers). **Search inside documents** finds passages in published documents and says when it can only match words. Admins can search too.
- **Data protection**:
  - place and release **legal holds** on a ticket or a person;
  - export one person's data;
  - see every export.
- **Accounts**:
  - manage admin accounts;
  - **Erase personal data** of someone who asked for it (their remaining work must be handed over first). An erased account shows as "Former user #id" and can't be changed afterwards, by anyone: the Accounts page offers no actions for it;
  - **Transfer ownership** to another admin.

![The data protection page with a legal hold](images/data-protection.png)

---

## Running the server

This part is for the person who runs the server. These things have no button in the app on purpose: whoever can do them already has access to the server.

There are two ways to run the app, and the commands differ a little:

- **With two servers**, started with `node deploy/desk.mjs up`. Commands inside a server start with `docker exec`.
- **Directly**, with `pnpm`. Run `pnpm --dir server build` once first. The settings come from `server/.env`.

Run everything from the project folder.

### Start, stop and look

| Command | What it does |
| --- | --- |
| `node deploy/desk.mjs up` | Builds and starts everything, and prints the addresses |
| `node deploy/desk.mjs status` | Shows what is running |
| `node deploy/desk.mjs logs api-1` | Shows the last log lines of one part |
| `node deploy/desk.mjs stop` | Stops everything and keeps the data |
| `node deploy/desk.mjs delete --yes` | Stops everything and **deletes all tickets, accounts, files and backups** |

The first `up` writes passwords and keys to `deploy/.env`. **Keep a copy of that file in a password manager.** Without it, nobody can open the database, the backups or people's two-step sign-in.

### Create the first super admin

1. Open `/setup` on the service desk address.
2. Enter `INITIAL_SETUP_SECRET` from `deploy/.env` (or `server/.env`), a name and an email address.
3. Open the link in the activation email and choose a password.

The page works once. With two servers, all emails go to a test mailbox at `http://localhost:8026`.

### Close for maintenance

```sh
node deploy/desk.mjs maintenance on
node deploy/desk.mjs maintenance off
```

`on` shows everyone a maintenance page and stops both servers. The database keeps running. `off` starts the servers and lets people in once both are healthy. Post an announcement first: a message someone is still typing is lost.

Only the two-server setup has this page.

### Put a new version live

```sh
git pull
node deploy/desk.mjs update
```

One server at a time gets the new version, so people keep working. If the pages changed too, run `node deploy/desk.mjs up` instead. That restarts the gateway for a moment.

### Change the super admin without signing in

Use this when the super admin has left, or has lost both the authenticator and the recovery codes. If they can still sign in, use **Transfer ownership** in the app.

With two servers:

```sh
docker exec -it kino-desk-api-1-1 node dist/src/auth/superadmin-recover-cli.js --email new.person@company.com
```

Directly:

```sh
pnpm --dir server superadmin:recover --email new.person@company.com
```

1. The command shows who is super admin now and who will be. Type the email address again to confirm.
2. The old super admin becomes an admin. Both people are signed out everywhere and get an email.
3. The new super admin signs in with their own password and sets up two-step sign-in again. The command prints a code to use instead of the emailed one. It works once, for 1 hour.

The new person needs an active admin or employee account. With the **current** super admin's address, the command only unlocks them, resets their two-step sign-in and prints a new code.

### Backups

The app makes an encrypted backup of the database every day. The super admin sees the last one under **System health**, and can start one there with **Back up now**. Daily backups are kept for 7 days and Sunday's for 28.

**Uploaded files are not in the backup.** Copy their folder or bucket separately.

| What | With two servers: `docker exec kino-desk-api-1-1 node dist/src/backup/backup-cli.js` followed by | Directly: `pnpm --dir server` followed by |
| --- | --- | --- |
| Back up now | `run` | `backup:run` |
| List the backups | `list` | `backup:list` |
| Test the newest one | `verify` | `backup:verify` |
| Restore one | `restore`, see below | `backup:restore`, see below |

`verify` restores the newest backup into a temporary database, checks it and deletes it again. Do this now and then: only a tested backup is a backup.

If the backups are in a Google Cloud bucket, `list`, `verify` and `restore` also need `--credentials <key file>` of an account that may read the bucket. The app itself can only write there.

### Restore a backup

A backup is never restored over the live database. You restore it into a new one, look at it, and then switch. **Everything people did after that backup is missing from the new one.**

With two servers:

1. Find the name of the backup with `list`.
2. Create an empty database and restore into it:

   ```sh
   docker exec kino-desk-postgres-1 createdb -U service_desk service_desk_restored
   docker exec kino-desk-api-1-1 sh -c 'node dist/src/backup/backup-cli.js restore --object NAME --target ${DATABASE_URL}_restored'
   ```

3. Close the app, switch the two databases and open it again:

   ```sh
   node deploy/desk.mjs maintenance on
   docker exec kino-desk-postgres-1 psql -U service_desk -d postgres -c 'ALTER DATABASE service_desk RENAME TO service_desk_old' -c 'ALTER DATABASE service_desk_restored RENAME TO service_desk'
   node deploy/desk.mjs maintenance off
   ```

The old database stays as `service_desk_old`. Delete it when you are sure you don't need it.

Directly: create an empty database, run `pnpm --dir server backup:restore --object NAME --target <address of the empty database>`, put that address in `DATABASE_URL` and restart the server.

### Checks and cleaning up

These run directly, with `pnpm --dir server` in front.

| Command | What it does |
| --- | --- |
| `storage:check` | Writes, reads and deletes a small test file where uploads are kept |
| `input:audit` | Lists stored names with invisible or forbidden characters. `--fix` cleans them |
| `duplicate-watchers:cleanup` | Lists followers that an older version added by mistake. `--apply` removes them |

### Settings that need a restart

The app reads these when it starts, from `deploy/.env` or `server/.env`:

- `GEMINI_API_KEY`: turns on the AI features. The super admin then switches each one on in **System settings**.
- `AI_MODEL`, `AI_FALLBACK_MODEL` and `AI_EASY_MODEL`: which Gemini models answer.
- `MFA_ENCRYPTION_KEY` and `BACKUP_ENCRYPTION_KEY`: never change these on a running system. With another key, everyone has to set up two-step sign-in again, and older backups can't be opened.

With two servers, run `node deploy/desk.mjs up` after a change.
