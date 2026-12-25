import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { DefaultEventsMap, Server, Socket } from 'socket.io';
import {
  UserRole,
  type CompanyKnowledgeSearchIndexStatus,
  type CompanyKnowledgeVersionStatus,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { securityConfig } from '../security/security.config';
import {
  authenticateSocketToken,
  isSocketAuthFailure,
  socketIdentityValidator,
  type SocketIdentity,
} from '../security/socket-identity';

const ROLES = [UserRole.SUPER_ADMIN] as const;

export const COMPANY_KNOWLEDGE_STATUS_EVENT = 'company-knowledge:status';
export const COMPANY_KNOWLEDGE_PROCESSING_STAGE = 'Extracting document text';

export type CompanyKnowledgeStatusPayload = {
  documentId: number;
  versionId: number;
  status: CompanyKnowledgeVersionStatus;
  stage: string | null;
  processingStartedAt: Date | null;
  updatedAt: Date;
  searchIndexStatus?: CompanyKnowledgeSearchIndexStatus | null;
};

type CompanyKnowledgeSocketData = {
  companyKnowledgeIdentity?: SocketIdentity;
};
type AuthenticatedSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  CompanyKnowledgeSocketData
>;
type CompanyKnowledgeServer = Server<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  CompanyKnowledgeSocketData
>;

@WebSocketGateway({
  cors: { origin: securityConfig().origins, credentials: true },
})
export class CompanyKnowledgeStatusGateway implements OnGatewayInit {
  private readonly logger = new Logger(CompanyKnowledgeStatusGateway.name);
  private emissionQueue = Promise.resolve();

  @WebSocketServer()
  private server?: CompanyKnowledgeServer;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  afterInit(server: CompanyKnowledgeServer) {
    this.server = server;
    server.use((client, next) => {
      void this.authenticate(client, next);
    });
  }

  emitStatus(payload: CompanyKnowledgeStatusPayload) {
    const delivery = this.emissionQueue.then(() => this.deliverStatus(payload));
    this.emissionQueue = delivery.catch(() => undefined);
    return delivery;
  }

  private async deliverStatus(payload: CompanyKnowledgeStatusPayload) {
    const sockets = [...(this.server?.sockets.sockets.values() ?? [])];
    if (!sockets.length) return;

    try {
      const active = sockets.flatMap((socket) => {
        const identity = socket.data.companyKnowledgeIdentity;
        if (!identity) return [];
        return [{ socket, identity }];
      });
      if (!active.length) return;

      const valid = await socketIdentityValidator(
        this.prisma,
        active.map(({ identity }) => identity),
        ROLES,
      );
      const version =
        await this.prisma.companyKnowledgeDocumentVersion.findUnique({
          where: { id: payload.versionId },
          select: {
            id: true,
            documentId: true,
            status: true,
            processingStartedAt: true,
            updatedAt: true,
            searchIndexStatus: true,
          },
        });
      if (!version || version.documentId !== payload.documentId) return;
      const currentPayload: CompanyKnowledgeStatusPayload = {
        documentId: version.documentId,
        versionId: version.id,
        status: version.status,
        stage:
          version.status === 'PROCESSING'
            ? COMPANY_KNOWLEDGE_PROCESSING_STAGE
            : null,
        processingStartedAt: version.processingStartedAt,
        updatedAt: version.updatedAt,
        searchIndexStatus: version.searchIndexStatus,
      };

      for (const { socket, identity } of active) {
        if (!valid(identity)) {
          socket.disconnect(true);
          continue;
        }
        socket.emit(COMPANY_KNOWLEDGE_STATUS_EVENT, currentPayload);
      }
    } catch {
      this.logger.error('Company Knowledge status delivery failed');
    }
  }

  private async authenticate(
    socket: AuthenticatedSocket,
    next: (error?: Error) => void,
  ) {
    try {
      socket.data.companyKnowledgeIdentity = await authenticateSocketToken(
        this.jwt,
        this.prisma,
        socket.handshake.auth?.token,
        ROLES,
      );
      next();
    } catch (error) {
      if (isSocketAuthFailure(error)) {
        next(new Error('Unauthorized'));
        return;
      }
      this.logger.error('Company Knowledge socket authentication failed');
      next(new Error('Authentication unavailable'));
    }
  }
}
