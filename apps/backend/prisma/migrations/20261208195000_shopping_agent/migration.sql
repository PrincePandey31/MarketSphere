CREATE TABLE "ShoppingWorkflow" (
 "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "requestKey" TEXT NOT NULL, "requestHash" TEXT NOT NULL, "state" TEXT NOT NULL,
 "quantity" INTEGER NOT NULL, "candidates" JSONB NOT NULL, "proposal" JSONB,
 "expiresAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "ShoppingWorkflow_state_check" CHECK ("state" IN ('SEARCHED','AWAITING_APPROVAL','COMPLETED','CANCELLED','NO_MATCH')),
 CONSTRAINT "ShoppingWorkflow_quantity_check" CHECK ("quantity" BETWEEN 1 AND 100)
);
CREATE UNIQUE INDEX "ShoppingWorkflow_userId_requestKey_key" ON "ShoppingWorkflow"("userId", "requestKey");
CREATE INDEX "ShoppingWorkflow_userId_createdAt_idx" ON "ShoppingWorkflow"("userId", "createdAt");
