import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PgChannelListener } from '../../common/pg-listener';
import { TicketLiveGateway } from './ticket-live.gateway';
import {
  TICKET_CHANGED_CHANNEL,
  TICKET_PRESENCE_CHANNEL,
  parsePresence,
  parseTicketChange,
} from './ticket-live-signal';

/** Forwards committed ticket changes and other instances' presence. */
@Injectable()
export class TicketLiveListener implements OnModuleInit, OnModuleDestroy {
  private readonly listener: PgChannelListener;

  constructor(gateway: TicketLiveGateway) {
    this.listener = new PgChannelListener(
      'Ticket live listener',
      [TICKET_CHANGED_CHANNEL, TICKET_PRESENCE_CHANNEL],
      (channel, payload) => {
        if (channel === TICKET_CHANGED_CHANNEL) {
          const change = parseTicketChange(payload);
          if (change)
            void gateway.ticketChanged(change.ticketId, change.staffOnly);
          return;
        }
        const announcement = parsePresence(payload);
        if (announcement) gateway.remotePresence(announcement);
      },
      () => void gateway.resync(),
    );
  }

  onModuleInit() {
    this.listener.start();
  }

  onModuleDestroy() {
    return this.listener.stop();
  }
}
