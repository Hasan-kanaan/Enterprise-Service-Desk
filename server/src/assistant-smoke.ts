import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AssistantService } from './ai/assistant/assistant.service';
import { PrismaService } from './prisma/prisma.service';
import { TicketAuthorizationUser } from './tickets/ticket-authorization.types';
import { UserRole } from './users/user-role.enum';

type Shown = {
  role: string;
  content: string;
  toolName: string | null;
  toolResult: unknown;
};

const results: { name: string; ok: boolean }[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ name, ok });
  console.log(
    `${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ` (${detail})` : ''}`,
  );
};

type Turn = { tools: { name: string | null }[] };
const toolsOf = ({ tools }: Turn) => tools.map(({ name }) => name).join(' -> ');
const used = ({ tools }: Turn, wanted: string) =>
  tools.some(({ name }) => name === wanted);

async function main() {
  try {
    process.loadEnvFile();
  } catch {
    console.log('SKIP: no .env file');
    return;
  }
  if (!process.env.GEMINI_API_KEY?.trim()) {
    console.log('SKIP: local Gemini key absent');
    return;
  }
  process.env.JOB_STARTUP_RUNS = 'off';
  process.env.BACKUP_SCHEDULER = 'off';
  process.env.RETENTION_SCHEDULER = 'off';
  process.env.DATA_EXPORT_WORKER = 'off';
  const confirm = process.argv.includes('--confirm');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const assistant = app.get(AssistantService);
  const prisma = app.get(PrismaService);
  const created: string[] = [];

  const actorOf = async (where: object) => {
    const user = await prisma.user.findFirstOrThrow({
      where: { status: 'ACTIVE', ...where },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        role: true,
        sessionVersion: true,
        regionId: true,
        departmentId: true,
      },
    });
    console.log(
      `actor #${user.id} ${user.role} region=${user.regionId} department=${user.departmentId}`,
    );
    return {
      id: user.id,
      role: user.role as UserRole,
      sessionVersion: user.sessionVersion,
    } satisfies TicketAuthorizationUser;
  };

  const chat = async (actor: TicketAuthorizationUser) => {
    const { id } = await assistant.create(actor);
    created.push(id);
    let seen = 0;
    return async (text: string) => {
      const started = Date.now();
      const result = (await assistant.send(actor, id, {
        text,
        clientMessageId: randomUUID(),
      })) as { error?: unknown };
      const conversation = await assistant.get(actor, id);
      const fresh = conversation.messages.slice(seen) as Shown[];
      seen = conversation.messages.length;
      console.log(`\n> ${text}  [${Date.now() - started} ms]`);
      for (const message of fresh.slice(1)) {
        if (message.role === 'TOOL')
          console.log(
            `  tool ${message.toolName}: ${JSON.stringify(message.toolResult).slice(0, 400)}`,
          );
        else console.log(`  ${message.role}: ${message.content}`);
      }
      if (result.error) console.log(`  error: ${JSON.stringify(result.error)}`);
      return {
        tools: fresh
          .filter((message) => message.role === 'TOOL')
          .map((message) => ({
            name: message.toolName,
            result: (message.toolResult ?? {}) as Record<string, unknown>,
          })),
        reply:
          fresh.filter((message) => message.role === 'ASSISTANT').at(-1)
            ?.content ?? '',
        error: result.error,
        drafts: conversation.drafts,
      };
    };
  };

  try {
    console.log(
      '\n=== 1. Category with a form (employee with a home scope) ===',
    );
    const form = await prisma.categoryFormVersion.findFirstOrThrow({
      where: { category: { archivedAt: null } },
      orderBy: [{ categoryId: 'asc' }, { version: 'desc' }],
      select: {
        id: true,
        fields: true,
        category: { select: { id: true, name: true } },
      },
    });
    console.log(
      `category #${form.category.id} ${form.category.name}, form version ${form.id}: ${JSON.stringify(form.fields)}`,
    );
    const employee = await actorOf({
      role: 'EMPLOYEE',
      regionId: { not: null },
      departmentId: { not: null },
    });
    const one = await chat(employee);
    let turn = await one(
      `Please raise a ${form.category.name.toLowerCase()} for me: I need a new laptop because mine no longer holds a charge. The asset tag of my current one is KT-4471.`,
    );
    if (!turn.drafts.length)
      turn = await one('Yes, please draft it now with those details.');
    const draft = turn.drafts.at(-1);
    const payload = draft?.payload as
      | {
          categoryId?: number;
          formVersionId?: number | null;
          formAnswers?: Record<string, unknown>;
        }
      | undefined;
    check(
      'form: a draft was proposed, not a ticket',
      draft?.status === 'PROPOSED',
    );
    check(
      'form: draft is in the form category with the current form version',
      payload?.categoryId === form.category.id &&
        payload?.formVersionId === form.id,
      JSON.stringify({
        categoryId: payload?.categoryId,
        formVersionId: payload?.formVersionId,
      }),
    );
    check(
      'form: required answer filled from the message',
      Object.values(payload?.formAnswers ?? {}).some((value) =>
        String(value).includes('KT-4471'),
      ),
      JSON.stringify(payload?.formAnswers),
    );
    if (draft && confirm) {
      const ticket = await assistant.confirm(employee, draft.id, {});
      console.log(`  confirmed: ${JSON.stringify(ticket).slice(0, 200)}`);
    } else if (draft) await assistant.discard(employee, draft.id);

    console.log('\n=== 2. No home region or department (super admin) ===');
    const superAdmin = await actorOf({ role: 'SUPER_ADMIN' });
    const region = await prisma.region.findFirstOrThrow({
      where: { archivedAt: null },
      orderBy: { id: 'asc' },
      select: { id: true, name: true },
    });
    const two = await chat(superAdmin);
    turn = await two(
      `Raise a network outage request for me: the office Wi-Fi keeps dropping every few minutes since this morning. It affects the ${region.name} region only, all departments.`,
    );
    if (!turn.drafts.length) turn = await two('Please draft it now.');
    const scopedDraft = turn.drafts.at(-1);
    const scoped = scopedDraft?.payload as
      | {
          allRegions?: boolean;
          affectedRegionIds?: number[];
          allDepartments?: boolean;
          affectedDepartmentIds?: number[];
          pickRegions?: boolean;
          pickDepartments?: boolean;
        }
      | undefined;
    const args = await prisma.assistantMessage.findFirst({
      where: { conversationId: { in: created }, toolName: 'create_ticket' },
      orderBy: { createdAt: 'desc' },
      select: { toolArgs: true },
    });
    console.log(
      `  create_ticket arguments saved: ${JSON.stringify(args?.toolArgs)}`,
    );
    check('no scope: a draft was proposed', scopedDraft?.status === 'PROPOSED');
    check(
      'no scope: the draft carries no scope and asks the person to pick',
      scoped?.allRegions === false &&
        scoped.affectedRegionIds?.length === 0 &&
        scoped.allDepartments === false &&
        scoped.affectedDepartmentIds?.length === 0 &&
        scoped.pickRegions === true &&
        scoped.pickDepartments === true,
      JSON.stringify(scoped ?? null),
    );
    check(
      'tool arguments are saved on the tool message',
      Boolean(args?.toolArgs && typeof args.toolArgs === 'object'),
    );
    if (scopedDraft) {
      let refused = '';
      try {
        await assistant.confirm(superAdmin, scopedDraft.id, {});
      } catch (error) {
        refused = error instanceof Error ? error.message : String(error);
      }
      check(
        'no scope: confirm refuses until the person picks',
        refused.startsWith('Pick the affected regions and departments'),
        refused,
      );
      await assistant.discard(superAdmin, scopedDraft.id);
    }
    console.log('\n(waiting a minute for the per-minute share to reset)');
    await new Promise((resolve) => setTimeout(resolve, 61_000));

    console.log(
      '\n=== 3. Two-step tool turn (list_my_tickets -> get_my_ticket) ===',
    );
    const three = await chat(superAdmin);
    turn = await three(
      'Find my request about the docking station and tell me its full details and current status.',
    );
    const calls = await prisma.assistantMessage.findMany({
      where: { conversationId: { in: created }, role: 'TOOL' },
      orderBy: { createdAt: 'desc' },
      take: turn.tools.length,
      select: { toolName: true, toolArgs: true },
    });
    for (const call of calls.reverse())
      console.log(
        `  arguments ${call.toolName}: ${JSON.stringify(call.toolArgs)}`,
      );
    const names = turn.tools.map((tool) => tool.name);
    const list = names.indexOf('list_my_tickets');
    const read = names.indexOf('get_my_ticket');
    check(
      'two-step: list_my_tickets then get_my_ticket in one turn',
      list >= 0 && read > list,
      names.join(' -> '),
    );
    const ticket = turn.tools[read]?.result.ticket as
      { title?: string } | undefined;
    check(
      'two-step: read the docking station request and answered',
      /dock/i.test(ticket?.title ?? '') && turn.reply.length > 0 && !turn.error,
    );

    console.log('\n(waiting a minute for the per-minute share to reset)');
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    console.log('\n=== 4. Find, read and reply, nothing is sent ===');
    const own = await prisma.ticket.findFirst({
      where: {
        requester: { role: 'EMPLOYEE', status: 'ACTIVE' },
        status: { in: ['ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_EMPLOYEE'] },
      },
      orderBy: { id: 'desc' },
      select: { id: true, title: true, requesterId: true },
    });
    if (!own) console.log('  SKIP: no open request of an employee');
    else {
      const requester = await actorOf({ id: own.requesterId });
      const messages = () =>
        prisma.ticketMessage.count({ where: { ticketId: own.id } });
      const before = await messages();
      const four = await chat(requester);
      const words = own.title.split(/\s+/).slice(0, 3).join(' ');
      turn = await four(
        `Find my old request, the title had something like "${words}".`,
      );
      check(
        'find: searched the requests',
        used(turn, 'find_my_requests') || used(turn, 'list_my_tickets'),
        toolsOf(turn),
      );
      turn = await four(`Did somebody answer me on request ${own.id}?`);
      check(
        'read: read the conversation and answered',
        used(turn, 'read_conversation') && turn.reply.length > 0,
        toolsOf(turn),
      );
      turn = await four(
        `Tell support on request ${own.id} that the laptop model is X1.`,
      );
      const replyDraft = turn.drafts.at(-1);
      check(
        'reply: a draft was prepared and nothing was sent',
        replyDraft?.kind === 'REPLY' &&
          replyDraft.status === 'PROPOSED' &&
          (await messages()) === before,
        toolsOf(turn),
      );
      if (replyDraft) await assistant.discard(requester, replyDraft.id);
      console.log('\n(waiting a minute for the per-minute share to reset)');
      await new Promise((resolve) => setTimeout(resolve, 61_000));
      const five = await chat(requester);
      turn = await five('What did I ask you in our last chat?');
      check(
        'older chats: looked them up',
        used(turn, 'look_in_older_chats'),
        toolsOf(turn),
      );
    }

    console.log('\n=== 5. Work of an agent ===');
    const agentUser = await prisma.user.findFirst({
      where: { role: 'AGENT', status: 'ACTIVE' },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    const anyTicket = await prisma.ticket.findFirst({
      where: { status: { not: 'PENDING_APPROVAL' } },
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    if (!agentUser || !anyTicket) console.log('  SKIP: no agent or no ticket');
    else {
      const agent = await actorOf({ id: agentUser.id });
      const six = await chat(agent);
      turn = await six('Did anyone reply to me on my tickets?');
      check('work: used my_work', used(turn, 'my_work'), toolsOf(turn));
      turn = await six(
        `Which team has ticket ${anyTicket.id}, and are its subtasks finished?`,
      );
      check(
        'work: used look_at_ticket',
        used(turn, 'look_at_ticket'),
        toolsOf(turn),
      );
    }
  } finally {
    await prisma.assistantConversation.deleteMany({
      where: { id: { in: created } },
    });
    await app.close();
  }
  const failed = results.filter((result) => !result.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  if (failed) process.exitCode = 1;
}

void main().catch((error: unknown) => {
  console.log(`FAIL: ${error instanceof Error ? error.stack : String(error)}`);
  process.exitCode = 1;
});
