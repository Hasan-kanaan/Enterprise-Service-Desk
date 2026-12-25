\set ON_ERROR_STOP on
insert into "Region"(name,"updatedAt") select 'Region '||n,now() from generate_series(1,8) n;
insert into "Department"(name,"updatedAt") select 'Department '||n,now() from generate_series(1,20) n;
insert into "TicketCategory"(name,"updatedAt") select 'Category '||n,now() from generate_series(1,25) n;
insert into "User"("displayName",email,password,"activatedAt",role,status,"regionId","departmentId","updatedAt")
select 'Person '||n,'proof'||n||'@desk.localhost','no password',now()-interval '300 days',
 (case when n<=1300 then 'EMPLOYEE' when n<=1450 then 'AGENT' when n<=1490 then 'MANAGER' else 'ADMIN' end)::"UserRole",'ACTIVE',
 (select min(id) from "Region")+n%8,(select min(id) from "Department")+n%20,now()
from generate_series(1,1500) n;
insert into "User"("displayName",email,password,"activatedAt",role,status,"updatedAt") values ('Proof owner','owner@desk.localhost','no password',now()-interval '300 days','SUPER_ADMIN','ACTIVE',now());
insert into "UserSession"(id,"userId") select gen_random_uuid(),id from "User" where email like 'proof%@desk.localhost';
create temp table person as select id,role,row_number() over(partition by role order by id)-1 n from "User" where email like 'proof%@desk.localhost';
insert into "Team"(name,scope,"updatedAt") select 'Team '||n,'GLOBAL',now() from generate_series(1,20) n;
create temp table crew as select id,row_number() over(order by id)-1 n from "Team";
insert into "TeamMember"("teamId","userId") select crew.id,person.id from person join crew on crew.n=person.n%20 where person.role='AGENT';
insert into "TeamManager"("teamId","managerId") select crew.id,person.id from person join crew on crew.n=person.n%20 where person.role='MANAGER';
create temp table plan as
select *,now()-case when state<.92 then interval '7 days'+random()*interval '358 days' when state<.94 then random()*interval '1 day' else random()*interval '3 hours' end as at
from (select n,random() state,floor(random()*1300)::int requester,floor(random()*20)::int team,floor(random()*7)::int agent,floor(random()*25)::int category,floor(random()*4)::int priority from generate_series(1,100000) n) numbers;
insert into "Ticket"(title,description,"requesterId","categoryId",priority,status,"allRegions","allDepartments","assignedTeamId","assignedAgentId","resolvedAt","closedAt","waitingSince","createdAt","updatedAt","lastActivityAt","requesterActivityAt","clientRequestId")
select (array['Printer on floor','VPN drops for','Laptop does not start for','Cannot open payroll in','Email stuck for','Access to folder for'])[1+plan.n%6]||' '||plan.n,
 repeat('The problem started this morning and it keeps coming back. ',4),requester.id,(select min(id) from "TicketCategory")+plan.category,
 (array['LOW','MEDIUM','HIGH','CRITICAL'])[1+plan.priority]::"TicketPriority",now_is.status::"TicketStatus",true,true,crew.id,case when now_is.status<>'NEW' then worker.id end,
 case when now_is.status in ('RESOLVED','CLOSED') then least(plan.at+interval '1 hour',now()) end,case when now_is.status='CLOSED' then least(plan.at+interval '5 days',now()) end,
 case when now_is.status='WAITING_FOR_EMPLOYEE' then now() end,plan.at,plan.at,plan.at,plan.at,gen_random_uuid()::text
from plan join person requester on requester.role='EMPLOYEE' and requester.n=plan.requester join crew on crew.n=plan.team join person worker on worker.role='AGENT' and worker.n=plan.team+20*plan.agent
cross join lateral (select case when state<.92 then 'CLOSED' when state<.94 then 'RESOLVED' when state<.95 then 'NEW' when state<.965 then 'ASSIGNED' when state<.985 then 'IN_PROGRESS' when state<.995 then 'WAITING_FOR_EMPLOYEE' else 'BLOCKED' end status) now_is;
insert into "TicketWorkCycle"("ticketId","sequenceNumber",type,"startedAt","startedById",outcome,"endedAt","endedById","closedAt","endingTeamId","endingAgentId","resolutionSummary")
select id,1,'ORIGINAL',"createdAt","requesterId",(case status when 'CLOSED' then 'CLOSED' when 'RESOLVED' then 'RESOLVED' end)::"TicketWorkCycleOutcome","resolvedAt",case when "resolvedAt" is not null then "assignedAgentId" end,"closedAt",
 case when "resolvedAt" is not null then "assignedTeamId" end,case when "resolvedAt" is not null then "assignedAgentId" end,case when "resolvedAt" is not null then 'Fixed' end from "Ticket";
insert into "TicketMessage"("ticketId","createdInCycleId","authorId",content,"createdAt","clientRequestId","creationHash")
select t.id,c.id,case when k%2=0 then t."requesterId" else coalesce(t."assignedAgentId",t."requesterId") end,'Message '||k||' about this problem.',least(t."createdAt"+(k||' hours')::interval,now()),gen_random_uuid(),repeat('a',64)
from "Ticket" t join "TicketWorkCycle" c on c."ticketId"=t.id cross join generate_series(1,3) k;
update "Ticket" set "updatedAt"="createdAt","lastActivityAt"="createdAt","requesterActivityAt"="createdAt" where "updatedAt"<>"createdAt";
insert into "Notification"("recipientUserId","actorUserId","ticketId",type,"createdAt","readAt") select "requesterId","assignedAgentId",id,'SUPPORT_MESSAGE',"createdAt",now() from "Ticket" where "assignedAgentId" is not null;
vacuum analyze;
