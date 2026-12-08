import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { authenticate, allowRoles, getActor, fail, wrap } from "./auth.js";
import { canReadDocument } from "./policy.js";

const router = Router();
router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
router.use(authenticate);
const uuid = z.string().uuid();

router.get("/admin/summary", allowRoles("ADMIN"), wrap(async (_req, res) => {
  const [users, sellers, orders] = await Promise.all([prisma.user.count(), prisma.seller.count(), prisma.order.count()]);
  return res.json({ success: true, data: { users, sellers, orders } });
}));

router.get("/seller/products/:id", allowRoles("SELLER"), wrap(async (req, res) => {
  const actor = getActor(res);
  const id = uuid.safeParse(req.params.id);
  if (!id.success) return fail(res, 400, "Invalid product ID");
  if (!actor.sellerId) return fail(res, 403, "Approved seller required");
  const product = await prisma.product.findFirst({ where: { id: id.data, sellerId: actor.sellerId }, select: { id: true, name: true, slug: true, active: true, description: true } });
  if (!product) return fail(res, 404, "Product not found");
  return res.json({ success: true, data: product });
}));

router.get("/customer/orders/:id", allowRoles("CUSTOMER"), wrap(async (req, res) => {
  const id = uuid.safeParse(req.params.id);
  if (!id.success) return fail(res, 400, "Invalid order ID");
  const order = await prisma.order.findFirst({ where: { id: id.data, customerId: getActor(res).id }, select: { id: true, status: true, totalMinor: true, currency: true, createdAt: true, items: { select: { id: true, productName: true, quantity: true, unitPriceMinor: true } } } });
  if (!order) return fail(res, 404, "Order not found");
  return res.json({ success: true, data: order });
}));

router.get("/warehouse/inventory/:id", allowRoles("WAREHOUSE_OPERATOR", "SELLER"), wrap(async (req, res) => {
  const id = uuid.safeParse(req.params.id);
  if (!id.success) return fail(res, 400, "Invalid inventory ID");
  const actor = getActor(res);
  if (actor.role === "SELLER" && !actor.sellerId) return fail(res, 403, "Approved seller required");
  const row = await prisma.inventory.findFirst({ where: { id: id.data, ...(actor.role === "SELLER" ? { sellerId: actor.sellerId! } : { warehouse: { accesses: { some: { userId: actor.id } } } }) }, select: { id: true, skuId: true, warehouseId: true, onHand: true, reserved: true } });
  if (!row) return fail(res, 404, "Inventory not found");
  return res.json({ success: true, data: row });
}));

router.get("/support/orders/:id/status", allowRoles("SUPPORT_AGENT"), wrap(async (req, res) => {
  const id = uuid.safeParse(req.params.id);
  if (!id.success) return fail(res, 400, "Invalid order ID");
  const order = await prisma.order.findUnique({ where: { id: id.data }, select: { id: true, status: true, updatedAt: true } });
  if (!order) return fail(res, 404, "Order not found");
  return res.json({ success: true, data: order });
}));

router.get("/ai/documents/:id", wrap(async (req, res) => {
  const id = uuid.safeParse(req.params.id);
  if (!id.success) return fail(res, 400, "Invalid document ID");
  const document = await prisma.knowledgeDocument.findUnique({ where: { id: id.data }, select: { id: true, title: true, sourceRef: true, scope: true, sellerId: true, allowedRoles: true, revokedAt: true, retentionUntil: true } });
  if (!document || !canReadDocument(getActor(res), document)) return fail(res, 404, "Document not found");
  return res.json({ success: true, data: { id: document.id, title: document.title, sourceRef: document.sourceRef } });
}));

export default router;
