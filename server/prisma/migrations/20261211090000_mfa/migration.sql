-- Two-step sign-in (TOTP)
ALTER TABLE "UserSession"
  ADD COLUMN "mfaSetupRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "mfaVerifiedAt" TIMESTAMP(3);

CREATE TABLE "UserMfa" (
    "userId" INTEGER NOT NULL,
    "secret" BYTEA,
    "confirmedAt" TIMESTAMP(3),
    "pendingSecret" BYTEA,
    "pendingExpiresAt" TIMESTAMP(3),
    "keyId" VARCHAR(32) NOT NULL,
    "lastCounter" BIGINT,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UserMfa_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "UserMfa_confirmed" CHECK (("secret" IS NULL) = ("confirmedAt" IS NULL)),
    CONSTRAINT "UserMfa_pending" CHECK (("pendingSecret" IS NULL) = ("pendingExpiresAt" IS NULL)),
    CONSTRAINT "UserMfa_failedCount" CHECK ("failedCount" >= 0)
);

CREATE TABLE "MfaRecoveryCode" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "codeHash" CHAR(64) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MfaRecoveryCode_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MfaLoginChallenge" (
    "id" SERIAL NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "userId" INTEGER NOT NULL,
    "sessionVersion" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MfaLoginChallenge_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MfaLoginChallenge_attempts" CHECK ("attempts" BETWEEN 0 AND 5)
);

CREATE UNIQUE INDEX "MfaRecoveryCode_codeHash_key" ON "MfaRecoveryCode"("codeHash");
CREATE INDEX "MfaRecoveryCode_userId_usedAt_idx" ON "MfaRecoveryCode"("userId", "usedAt");
CREATE UNIQUE INDEX "MfaLoginChallenge_tokenHash_key" ON "MfaLoginChallenge"("tokenHash");
CREATE INDEX "MfaLoginChallenge_userId_expiresAt_idx" ON "MfaLoginChallenge"("userId", "expiresAt");

ALTER TABLE "UserMfa" ADD CONSTRAINT "UserMfa_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MfaRecoveryCode" ADD CONSTRAINT "MfaRecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MfaLoginChallenge" ADD CONSTRAINT "MfaLoginChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
