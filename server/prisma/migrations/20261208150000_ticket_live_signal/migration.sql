-- Live ticket screens: any committed change to a ticket or to something shown
-- on its page queues a NOTIFY carrying only the ticket id. Postgres delivers
-- it on commit (never on rollback) and folds duplicates within a transaction,
-- so open pages refetch once per save, whichever code path made the change.
CREATE FUNCTION "TicketLiveSignal"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
    row_data jsonb;
    ticket_id integer;
BEGIN
    IF TG_OP = 'DELETE' THEN
        row_data := to_jsonb(OLD);
    ELSE
        row_data := to_jsonb(NEW);
    END IF;
    IF TG_TABLE_NAME = 'Ticket' THEN
        ticket_id := (row_data ->> 'id')::integer;
    ELSE
        ticket_id := (row_data ->> 'ticketId')::integer;
    END IF;
    -- Message and note attachments may carry only their parent's id.
    IF ticket_id IS NULL AND TG_TABLE_NAME = 'Attachment' THEN
        SELECT m."ticketId" INTO ticket_id FROM "TicketMessage" m
        WHERE m."id" = (row_data ->> 'messageId')::integer;
        IF ticket_id IS NULL THEN
            SELECT n."ticketId" INTO ticket_id FROM "TicketInternalNote" n
            WHERE n."id" = (row_data ->> 'internalNoteId')::integer;
        END IF;
    END IF;
    IF ticket_id IS NOT NULL THEN
        PERFORM pg_notify('ticket_changed', ticket_id::text);
    END IF;
    RETURN NULL;
END
$fn$;

CREATE TRIGGER "Ticket_live_signal"
    AFTER UPDATE ON "Ticket"
    FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
    EXECUTE FUNCTION "TicketLiveSignal"();

CREATE TRIGGER "TicketMessage_live_signal"
    AFTER INSERT OR UPDATE OR DELETE ON "TicketMessage"
    FOR EACH ROW EXECUTE FUNCTION "TicketLiveSignal"();

CREATE TRIGGER "TicketInternalNote_live_signal"
    AFTER INSERT OR UPDATE OR DELETE ON "TicketInternalNote"
    FOR EACH ROW EXECUTE FUNCTION "TicketLiveSignal"();

CREATE TRIGGER "Subtask_live_signal"
    AFTER INSERT OR UPDATE OR DELETE ON "Subtask"
    FOR EACH ROW EXECUTE FUNCTION "TicketLiveSignal"();

CREATE TRIGGER "Attachment_live_signal"
    AFTER INSERT OR UPDATE OR DELETE ON "Attachment"
    FOR EACH ROW EXECUTE FUNCTION "TicketLiveSignal"();

CREATE TRIGGER "TicketTagOnTicket_live_signal"
    AFTER INSERT OR UPDATE OR DELETE ON "TicketTagOnTicket"
    FOR EACH ROW EXECUTE FUNCTION "TicketLiveSignal"();

CREATE TRIGGER "TicketWorkCycle_live_signal"
    AFTER INSERT OR UPDATE OR DELETE ON "TicketWorkCycle"
    FOR EACH ROW EXECUTE FUNCTION "TicketLiveSignal"();

CREATE TRIGGER "TicketRating_live_signal"
    AFTER INSERT OR UPDATE OR DELETE ON "TicketRating"
    FOR EACH ROW EXECUTE FUNCTION "TicketLiveSignal"();

CREATE TRIGGER "TicketWatcher_live_signal"
    AFTER INSERT OR UPDATE OR DELETE ON "TicketWatcher"
    FOR EACH ROW EXECUTE FUNCTION "TicketLiveSignal"();
