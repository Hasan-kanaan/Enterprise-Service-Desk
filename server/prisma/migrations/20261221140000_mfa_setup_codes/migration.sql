CREATE TYPE "MfaSetupCodeKind" AS ENUM ('EMAIL', 'RECOVERY');

CREATE TABLE "MfaSetupCode" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "kind" "MfaSetupCodeKind" NOT NULL,
    "codeHash" CHAR(64) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MfaSetupCode_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MfaSetupCode_userId_kind_key" ON "MfaSetupCode"("userId", "kind");

ALTER TABLE "MfaSetupCode" ADD CONSTRAINT "MfaSetupCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
