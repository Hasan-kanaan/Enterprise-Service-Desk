ALTER TABLE "SystemSettings" ADD COLUMN "allowedEmailDomains" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "TicketRoutingTurn" (
    "managerId" INTEGER NOT NULL,
    "turn" BIGINT NOT NULL,

    CONSTRAINT "TicketRoutingTurn_pkey" PRIMARY KEY ("managerId")
);

ALTER TABLE "TicketRoutingTurn" ADD CONSTRAINT "TicketRoutingTurn_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
