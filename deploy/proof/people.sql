\set ON_ERROR_STOP on
insert into "Region"(name,"updatedAt") values ('Proof region',now());
insert into "Department"(name,"updatedAt") values ('Proof department',now());
insert into "TicketCategory"(name,"updatedAt") values ('Proof category',now());
insert into "User"("displayName",email,password,"activatedAt",role,status,"regionId","departmentId","updatedAt")
select 'Proof person '||n,'proof'||n||'@desk.localhost','no password',now()-interval '30 days',
 (case when n=1 then 'MANAGER' when n<=20 then 'AGENT' else 'EMPLOYEE' end)::"UserRole",'ACTIVE',
 (select id from "Region" where name='Proof region'),(select id from "Department" where name='Proof department'),now()
from generate_series(1,300) n;
insert into "User"("displayName",email,password,"activatedAt",role,status,"updatedAt") values ('Proof owner','owner@desk.localhost','no password',now()-interval '30 days','SUPER_ADMIN','ACTIVE',now());
insert into "UserSession"(id,"userId") select gen_random_uuid(),id from "User" where email like 'proof%@desk.localhost';
insert into "Team"(name,scope,"updatedAt") values ('Proof team','GLOBAL',now());
insert into "TeamManager"("teamId","managerId") select t.id,u.id from "Team" t,"User" u where t.name='Proof team' and u.email='proof1@desk.localhost';
insert into "TeamMember"("teamId","userId") select t.id,u.id from "Team" t,"User" u where t.name='Proof team' and u.role='AGENT';
insert into "Ticket"(title,description,"requesterId","categoryId",status,"allRegions","allDepartments","assignedTeamId","assignedAgentId","createdAt","updatedAt","lastActivityAt","requesterActivityAt","clientRequestId")
select 'Proof request '||n,'The printer on this floor does not print.',e.id,(select id from "TicketCategory" where name='Proof category'),'IN_PROGRESS',true,true,(select id from "Team" where name='Proof team'),a.id,now()-n*interval '1 minute',now()-n*interval '1 minute',now()-n*interval '1 minute',now()-n*interval '1 minute',gen_random_uuid()::text
from generate_series(1,5000) n
join (select id,row_number() over(order by id)-1 r from "User" where role='EMPLOYEE') e on e.r=n%280
join (select id,row_number() over(order by id)-1 r from "User" where role='AGENT') a on a.r=n%19;
insert into "TicketWorkCycle"("ticketId","sequenceNumber",type,"startedAt","startedById") select id,1,'ORIGINAL',"createdAt","requesterId" from "Ticket";
analyze;
