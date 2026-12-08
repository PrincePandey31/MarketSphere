export type Role = "CUSTOMER" | "SELLER" | "WAREHOUSE_OPERATOR" | "SUPPORT_AGENT" | "ADMIN";
export type Actor = { id: string; role: Role; sellerId: string | null; sessionId: string };

export function canReadDocument(actor: Actor, document: {
  scope: "PUBLIC" | "SELLER" | "INTERNAL";
  sellerId: string | null;
  allowedRoles: Role[];
  revokedAt: Date | null;
  retentionUntil: Date | null;
}, now = new Date()): boolean {
  if (document.revokedAt || (document.retentionUntil && document.retentionUntil <= now)) return false;
  if (!document.allowedRoles.includes(actor.role)) return false;
  if (document.scope === "SELLER") return actor.role === "SELLER" && !!actor.sellerId && actor.sellerId === document.sellerId;
  if (document.scope === "INTERNAL") return actor.role === "ADMIN" || actor.role === "SUPPORT_AGENT";
  return document.scope === "PUBLIC";
}

export function ownsSeller(actor: Actor, sellerId: string): boolean {
  return actor.role === "SELLER" && actor.sellerId === sellerId;
}
