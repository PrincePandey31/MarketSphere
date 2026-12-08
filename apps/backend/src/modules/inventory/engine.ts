import { createHash } from "node:crypto";
import { prisma } from "../../config/database.js";
import type { Prisma } from "../../generated/prisma/client.js";

export class InventoryError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const RESERVATION_MS = 15 * 60_000;
const key = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
type Tx = Prisma.TransactionClient;
const options = { timeout: 15000, maxWait: 5000 };

async function lockOrder(tx: Tx, orderId: string) {
  const locked = await tx.$queryRaw<{id: string}[]>`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
  if (!locked.length) throw new InventoryError(404, "Order not found");
  return tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: { orderBy: [{ skuId: "asc" }, { id: "asc" }] }, payments: true } });
}
async function movement(tx: Tx, inventoryId: string, onHandDelta: number, reservedDelta: number, reason: string, idempotencyKey: string) {
  return tx.stockMovement.create({ data: { inventoryId, onHandDelta, reservedDelta, reason, idempotencyKey } });
}
export async function adjustStock(tx: Tx, inventoryId: string, actorId: string, delta: number, requestKey: string) {
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 1000000) throw new InventoryError(400, "Invalid stock adjustment");
  const rows = await tx.$queryRaw<{id: string; onHand: number; reserved: number}[]>`SELECT id, "onHand", reserved FROM "Inventory" WHERE id = ${inventoryId} FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new InventoryError(404, "Inventory not found");
  const idempotencyKey = key("adjust", actorId, requestKey);
  const previous = await tx.stockMovement.findUnique({ where: { idempotencyKey } });
  if (previous) {
    if (previous.inventoryId !== inventoryId || previous.onHandDelta !== delta || previous.reason !== "ADJUSTMENT") throw new InventoryError(409, "Idempotency key already used");
    return previous;
  }
  const next = row.onHand + delta;
  if (next < row.reserved || next > 2147483647) throw new InventoryError(409, "Adjustment would violate stock bounds");
  await tx.inventory.update({ where: { id: inventoryId }, data: { onHand: { increment: delta }, version: { increment: 1 } } });
  const result = await movement(tx, inventoryId, delta, 0, "ADJUSTMENT", idempotencyKey);
  await tx.auditLog.create({ data: { actorId, action: "STOCK_ADJUSTED", entity: "Inventory", entityId: inventoryId } });
  return result;
}
export async function reserveInTransaction(tx: Tx, customerId: string, orderId: string) {
  const order = await lockOrder(tx, orderId);
  if (order.customerId !== customerId) throw new InventoryError(404, "Order not found");
  if (order.status !== "PENDING_PAYMENT" || order.payments.some(p => p.status === "SUCCEEDED")) throw new InventoryError(409, "Order cannot be reserved");
  if (!order.items.length || order.items.length > 100) throw new InventoryError(409, "Invalid order items");
  const existing = await tx.reservation.findMany({ where: { orderItem: { orderId } }, orderBy: { id: "asc" } });
  const now = new Date();
  if (existing.length) {
    if (existing.length === order.items.length && order.items.every(i => existing.some(r => r.orderItemId === i.id && r.quantity === i.quantity && r.status === "ACTIVE" && r.expiresAt > now))) return existing;
    throw new InventoryError(409, "Reservations are expired or inconsistent; cancel the order");
  }
  const expiresAt = new Date(now.getTime() + RESERVATION_MS);
  const reserved = [];
  for (const item of order.items) {
    const sku = await tx.sKU.findFirst({ where: { id: item.skuId, sellerId: item.sellerId, active: true, product: { active: true, seller: { status: "APPROVED", user: { active: true } } } }, select: { id: true } });
    if (!sku) throw new InventoryError(409, "Product is no longer available");
    const rows = await tx.inventory.findMany({ where: { skuId: item.skuId, sellerId: item.sellerId }, select: { id: true }, orderBy: { id: "asc" } });
    let allocated = false;
    for (const row of rows) {
      const count = await tx.$executeRaw`UPDATE "Inventory" SET reserved = reserved + ${item.quantity}, version = version + 1, "updatedAt" = CURRENT_TIMESTAMP WHERE id = ${row.id} AND "onHand" - reserved >= ${item.quantity}`;
      if (!count) continue;
      const reservation = await tx.reservation.create({ data: { inventoryId: row.id, orderItemId: item.id, quantity: item.quantity, expiresAt, idempotencyKey: key("reserve", item.id) } });
      await movement(tx, row.id, 0, item.quantity, "RESERVED", key("reserved", reservation.id));
      reserved.push(reservation);
      allocated = true;
      break;
    }
    if (!allocated) throw new InventoryError(409, "Insufficient stock");
  }
  return reserved;
}
export const reserveOrder = (customerId: string, orderId: string) => prisma.$transaction(tx => reserveInTransaction(tx, customerId, orderId), options);

async function activeRows(tx: Tx, orderId: string) {
  const rows = await tx.reservation.findMany({ where: { orderItem: { orderId }, status: "ACTIVE" }, include: { inventory: { select: { skuId: true } } } });
  return rows.sort((a,b) => a.inventory.skuId.localeCompare(b.inventory.skuId) || a.inventoryId.localeCompare(b.inventoryId));
}
async function finish(tx: Tx, orderId: string, customerId: string | null, expire: boolean) {
  const order = await lockOrder(tx, orderId);
  if (customerId && order.customerId !== customerId) throw new InventoryError(404, "Order not found");
  if (order.status === "CANCELLED") return false;
  if (order.status !== "PENDING_PAYMENT" || order.payments.some(p => p.status === "SUCCEEDED")) {
    if (expire) return false;
    throw new InventoryError(409, "Order cannot be cancelled");
  }
  const rows = await activeRows(tx, orderId);
  const now = new Date();
  if (expire && !rows.some(r => r.expiresAt <= now)) return false;
  for (const row of rows) {
    const status = expire ? "EXPIRED" : "RELEASED";
    await tx.inventory.update({ where: { id: row.inventoryId }, data: { reserved: { decrement: row.quantity }, version: { increment: 1 } } });
    await tx.reservation.update({ where: { id: row.id }, data: { status } });
    await movement(tx, row.inventoryId, 0, -row.quantity, status, key("finish", row.id));
  }
  await tx.order.update({ where: { id: orderId }, data: { status: "CANCELLED" } });
  return true;
}
export const cancelOrder = (customerId: string, orderId: string) => prisma.$transaction(tx => finish(tx, orderId, customerId, false), options);
export const expireOrder = (orderId: string) => prisma.$transaction(tx => finish(tx, orderId, null, true), options);
export async function expireBatch(limit = 50) {
  const rows = await prisma.reservation.findMany({ where: { status: "ACTIVE", expiresAt: { lte: new Date() }, orderItem: { order: { status: "PENDING_PAYMENT", payments: { none: { status: "SUCCEEDED" } } } } }, select: { orderItem: { select: { orderId: true } } }, take: limit, orderBy: [{ expiresAt: "asc" }, { id: "asc" }] });
  let expired = 0;
  for (const id of new Set(rows.map(r => r.orderItem.orderId))) if (await expireOrder(id)) expired++;
  return expired;
}

// Internal payment integration boundary; never exposed as a public endpoint.
export async function consumePaidOrder(tx: Tx, orderId: string) {
  const order = await lockOrder(tx, orderId);
  if (order.status === "PAID") return false;
  if (order.status !== "PENDING_PAYMENT") throw new InventoryError(409, "Order cannot be paid");
  const paid = order.payments.filter(p => p.status === "SUCCEEDED" && p.currency === order.currency);
  if (paid.length !== 1 || paid[0].amountMinor !== order.totalMinor) throw new InventoryError(409, "Verified payment required");
  const rows = await activeRows(tx, orderId);
  const now = new Date();
  if (!order.items.length || rows.length !== order.items.length || !order.items.every(i => rows.some(r => r.orderItemId === i.id && r.quantity === i.quantity && r.expiresAt > now))) throw new InventoryError(409, "Active reservations required");
  for (const row of rows) {
    await tx.inventory.update({ where: { id: row.inventoryId }, data: { onHand: { decrement: row.quantity }, reserved: { decrement: row.quantity }, version: { increment: 1 } } });
    await tx.reservation.update({ where: { id: row.id }, data: { status: "CONSUMED" } });
    await movement(tx, row.inventoryId, -row.quantity, -row.quantity, "CONSUMED", key("finish", row.id));
  }
  await tx.order.update({ where: { id: orderId }, data: { status: "PAID" } });
  return true;
}
