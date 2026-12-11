# User guide

This guide explains how to use the service desk, by role. You only see the parts of the app your role allows.

- [Everyone](#everyone)
- [Employees](#employees)
- [Agents](#agents)
- [Team leads](#team-leads)
- [Managers](#managers)
- [Approvers (line managers and department heads)](#approvers)
- [Admins](#admins)
- [Super admin](#super-admin)

---

## Everyone

### Signing in
1. Open the sign-in page and enter your work email and password.
2. If two-step sign-in is on for you, enter the 6-digit code from your authenticator app. If you lost your phone, choose **Use a recovery code**.
3. Forgot your password? Choose **Forgot password** and follow the emailed link.

New accounts get an activation email. Open the link and choose a password. If it never arrived, use **Didn't receive your activation email?** on the sign-in page.

<!-- screenshot: sign-in page -->

### Your account
Open **Account settings** from your name in the top bar. There you can:
- update your details and change your password;
- set up or replace two-step sign-in, and make new recovery codes;
- choose which notifications are also emailed to you;
- see where you're signed in, and sign out other devices;
- see your line managers;
- **download your data**: choose **Download my data**. The file is prepared in the background and appears in the list when it's ready. You can download it for 24 hours, once a day.

### Notifications
The bell shows what's new; **Notifications** lists everything, with filters. Each email has an **Unsubscribe** link.

### Help center
Open **Help** to read articles. Tell us if an article helped with **Was this helpful?**.

### Privacy
The **Privacy notice** link on the sign-in page explains what's kept, for how long, and who to contact.

---

## Employees

### Raise a request
1. Choose **New request**.
2. Write a short title and describe the problem. Articles that might help appear as you type. If one solves it, choose **This solved my problem**.
3. Pick a category and answer its questions, if it has any. Add regions, departments, tags or files if they help.
4. Choose **Submit**.

Your draft is kept if the page reloads before you submit.

<!-- screenshot: new request form -->

### Follow a request
Open **My Requests** and choose a request to see its status, the expected time, and the conversation with support.
- **Reply** to answer support's questions.
- **Edit** the details while nobody has started working on it yet.
- **Cancel** it if you no longer need it, while it's new or waiting for approval.
- **Add watcher** so colleagues (or your line manager) can follow it.

<!-- screenshot: employee request page -->

### When it's resolved
- **Close** it if you're happy, or **Reopen** it with a reason if the problem isn't fixed.
- **Rate** the help you got (1–5 stars, with an optional comment). You can change your rating later.
- If it was closed because nobody replied, just reply to reopen it.

### Requests that need approval
Some categories need your line manager to approve first. The request shows who it's waiting for. Your approver may ask you a question: answer it on the request page. If it's declined, the reason is shown, and you can raise a new request.

---

## Agents

### Your work
- **Home** shows your open tickets, what's overdue or due today, what's waiting on the employee, and your subtasks.
- **My Work** lists the tickets assigned to you. Sort by urgency (the default) or other orders, filter, and save filters as views.
- **All tickets** lets you look up any ticket. You can only change the ones you work on; the others open read-only.
- **Work History** lists the work you've finished. **Export my work (CSV)** downloads it.

<!-- screenshot: agent work queue -->

### Work a ticket
1. Open the ticket. You can see who else is viewing it or typing.
2. Change the status as you go: **In progress**, **Waiting for employee** or **Blocked**.
3. **Reply** to the employee, or write an **internal note** that only staff can see. Insert a **reply template** or **attach a help article**.
4. **Resolve** the ticket with a short resolution summary.

Other useful actions:
- **Link tickets**: related, duplicate of, or part of an incident.
- **Bulk change status**: tick several tickets in My Work.
- **Create draft article** from a resolved ticket.

<!-- screenshot: agent ticket page -->

### Subtasks
When another team needs your help, it arrives as a subtask under **Subtasks**. Work it and mark it done; you can also post on the main ticket.

### Reply templates
Under **Reply templates**, keep your own reply templates. Placeholders such as `{{requester.firstName}}` are filled in when you insert one.

---

## Team leads

Team leads are agents with extra rights on their team's tickets:
- the **Led-team tickets** queue;
- assigning and reassigning agents in the team, and setting priority (also in bulk);
- creating subtasks for the team;
- managing the team's shared reply templates;
- alerts when a team ticket misses its response target.

---

## Managers

### Intake and assignment
1. Open **New ticket intake** and choose **Take responsibility** on a ticket. Some tickets are given to you automatically.
2. Assign a team and an agent. The board shows each person's current load.
3. Set the priority. Response targets follow from it.

<!-- screenshot: manager intake -->

### Running the work
- Change status, close and reopen tickets you're responsible for, or transfer them to another manager.
- **Decline** a request you can't fulfil, choosing a reason the employee will see. A decline is final.
- Create subtasks for other teams.
- Link affected tickets to an incident, and resolve them all together.
- Bulk change status, priority or assignment.

### Analytics and exports
- **Analytics** shows volumes, response times, ratings, backlog and team workload for the last 7, 30 or 90 days. **Download CSV** saves the tables.
- On **All tickets**, **Export these tickets** saves the tickets matching your filters as a CSV or ZIP file. Give the reason you need it. The file is ready in a few moments and can be downloaded for 24 hours.

### Help center
Review articles that agents submit, then publish, archive or restore them.

---

## Approvers

If someone reports to you, or you head a department, you may be asked to approve their requests.
1. Open **Approvals** (it shows a count).
2. Read the request: what was submitted and who asked.
3. Choose **Approve**, **Decline** (with a reason the requester sees), or **Ask the requester** a question.

You get reminders while a request waits. If you don't decide, it goes to your own line manager after a few days.

<!-- screenshot: approval page -->

---

## Admins

Admins run the organization. They can read every ticket but don't change tickets.
- **Administration** (home) lists what needs attention: waiting approvals, accounts not activated yet, teams without a manager, and more.
- **Accounts**: create people, edit them, change roles, deactivate and reactivate them, set their line managers, require two-step sign-in, or **Import accounts** from Excel or CSV.
- **Organization**: regions, departments (with a department head), specialties and teams.
- **Ticket configuration**: categories, their question forms and approval rules, and tags.
- **Ticket routing**: which specialty handles which category, and how managers are picked.
- **Waiting approvals**: approve on behalf of an approver, or skip approval, with a reason.
- **Announcements**: show a banner to everyone.
- **System settings**: response targets, business hours, ticket timings, two-step sign-in per role, and the privacy contact.
- **Audit log**: who changed what, and when.
- **All tickets**: look up any ticket, read-only, and export tickets.

<!-- screenshot: administration home -->

---

## Super admin

The super admin can do everything an admin can, plus:
- **System settings**: AI features, help search, email timing, backups, the export limit, and **Data retention** (how long tickets, attachments and audit entries are kept). Use **Preview** before saving; shorter periods start after 7 days.
- **System health**: background jobs, email queues, the mail server and database backups, including **Back up now**.
- **Company knowledge**: upload, review and publish documents that help agents find solutions.
- **Data protection**:
  - place and release **legal holds** on a ticket or a person;
  - export one person's data;
  - see every export.
- **Accounts**:
  - manage admin accounts;
  - **Erase personal data** of someone who asked for it (their remaining work must be handed over first);
  - **Transfer ownership** to another admin.

<!-- screenshot: data protection page -->
