import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { prisma } from "../../config/database.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { authenticate, allowRoles, getActor, fail, wrap } from "../security/auth.js";

const router = Router();
const uuid = z.string().uuid();
const slug = z.string().trim().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const name = z.string().trim().min(2).max(150);
const application = z.object({ storeName: name, slug }).strict();
const category = z.object({ name, slug }).strict();
const product = z.object({ name, slug, categoryId: uuid, description: z.string().trim().min(1).max(5000) }).strict();
const productPatch = product.partial().extend({ active: z.boolean().optional() }).strict().refine(v => Object.keys(v).length > 0);
const sku = z.object({ code: z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/), priceMinor: z.number().int().min(0).max(2147483647), attributes: z.record(z.string().min(1).max(60), z.string().max(120)).refine(v => Object.keys(v).length <= 20).optional() }).strict();
const skuPatch = sku.partial().extend({ active: z.boolean().optional() }).strict().refine(v => Object.keys(v).length > 0);
const paging = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) });
const search = paging.extend({ q: z.string().trim().max(100).optional(), categoryId: uuid.optional() }).strict();
const sellerSelect = { id: true, storeName: true, slug: true, status: true, createdAt: true } as const;
const skuSelect = { id: true, code: true, attributes: true, priceMinor: true, currency: true, active: true } as const;
const publicSelect = { id: true, name: true, slug: true, description: true, category: { select: { id: true, name: true, slug: true } }, seller: { select: { id: true, storeName: true, slug: true } }, skus: { where: { active: true }, select: skuSelect, orderBy: { id: "asc" as const } } } as const;
const visible: Prisma.ProductWhereInput = { active: true, seller: { status: "APPROVED", user: { active: true } }, skus: { some: { active: true } } };
class CatalogError extends Error { constructor(public status: number, message: string) { super(message); } }
const endpoint = (fn: (req: Request, res: Response) => Promise<unknown>) => wrap(async (req, res) => {
  try { return await fn(req, res); }
  catch (e) {
    if (e instanceof CatalogError) return fail(res, e.status, e.message);
    const code = (e as { code?: string }).code;
    if (code === "P2002") return fail(res, 409, "A record with these details already exists");
    if (code === "P2003" || code === "P2025") return fail(res, 400, "Referenced record is unavailable");
    if (code === "P2034") return fail(res, 409, "Concurrent update; retry the request");
    throw e;
  }
});
function parsed<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new CatalogError(400, "Invalid request details");
  return result.data;
}
const ok = (res: Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });
async function audit(tx: Prisma.TransactionClient, res: Response, action: string, entity: string, entityId: string) {
  await tx.auditLog.create({ data: { actorId: getActor(res).id, action, entity, entityId } });
}
async function sellerWrite<T>(res: Response, fn: (tx: Prisma.TransactionClient, sellerId: string) => Promise<T>) {
  const actor = getActor(res);
  if (!actor.sellerId) throw new CatalogError(403, "Approved seller required");
  const sellerId = actor.sellerId;
  return prisma.$transaction(async tx => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Seller" WHERE id = ${sellerId} AND "userId" = ${actor.id} AND status = 'APPROVED' FOR UPDATE`;
    if (!locked.length) throw new CatalogError(403, "Approved seller required");
    return fn(tx, sellerId);
  });
}
async function ownedProduct(tx: Prisma.TransactionClient, sellerId: string, id: string) {
  const row = await tx.product.findFirst({ where: { id, sellerId } });
  if (!row) throw new CatalogError(404, "Product not found");
  return row;
}
router.use(rateLimit({ windowMs: 60_000, limit: 180, standardHeaders: "draft-7", legacyHeaders: false, handler: (_req, res) => { fail(res, 429, "Too many catalog requests"); } }));

router.get("/categories", endpoint(async (req, res) => {
  const { page, limit } = parsed(paging.strict(), req.query);
  const items = await prisma.category.findMany({ orderBy: [{ name: "asc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit });
  return ok(res, { items, page, limit });
}));
router.get("/products", endpoint(async (req, res) => {
  const { q, categoryId, page, limit } = parsed(search, req.query);
  const where: Prisma.ProductWhereInput = { ...visible, ...(categoryId ? { categoryId } : {}), ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { description: { contains: q, mode: "insensitive" } }] } : {}) };
  const items = await prisma.product.findMany({ where, select: publicSelect, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit });
  return ok(res, { items, page, limit });
}));
router.get("/products/:id", endpoint(async (req, res) => {
  const row = await prisma.product.findFirst({ where: { ...visible, id: parsed(uuid, req.params.id) }, select: publicSelect });
  if (!row) return fail(res, 404, "Product not found");
  return ok(res, row);
}));
router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
router.use(authenticate);
router.post("/seller/applications", allowRoles("CUSTOMER", "SELLER"), endpoint(async (req, res) => {
  const input = parsed(application, req.body);
  const row = await prisma.$transaction(async tx => {
    const user = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE id = ${getActor(res).id} AND active = true AND role IN ('CUSTOMER', 'SELLER') FOR UPDATE`;
    if (!user.length) throw new CatalogError(403, "Active customer or seller account required");
    const existing = await tx.seller.findUnique({ where: { userId: getActor(res).id }, select: { id: true } });
    if (existing) throw new CatalogError(409, "Seller application already exists");
    const created = await tx.seller.create({ data: { ...input, userId: getActor(res).id }, select: sellerSelect });
    await audit(tx, res, "SELLER_APPLIED", "Seller", created.id);
    return created;
  });
  return ok(res, row, 201);
}));
router.get("/seller/application", allowRoles("CUSTOMER", "SELLER"), endpoint(async (_req, res) => {
  const row = await prisma.seller.findUnique({ where: { userId: getActor(res).id }, select: sellerSelect });
  if (!row) return fail(res, 404, "Application not found");
  return ok(res, row);
}));
router.get("/admin/applications", allowRoles("ADMIN"), endpoint(async (req, res) => {
  const { page, limit } = parsed(paging.strict(), req.query);
  const items = await prisma.seller.findMany({ where: { status: "PENDING" }, select: sellerSelect, orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit });
  return ok(res, { items, page, limit });
}));
router.post("/admin/applications/:id/approve", allowRoles("ADMIN"), endpoint(async (req, res) => {
  const id = parsed(uuid, req.params.id);
  const row = await prisma.$transaction(async tx => {
    const current = await tx.seller.findUnique({ where: { id }, select: { userId: true } });
    if (!current) throw new CatalogError(404, "Application not found");
    const updated = await tx.seller.updateMany({ where: { id, status: "PENDING" }, data: { status: "APPROVED" } });
    if (!updated.count) throw new CatalogError(409, "Application is not pending");
    const promoted = await tx.user.updateMany({ where: { id: current.userId, active: true, role: { in: ["CUSTOMER", "SELLER"] } }, data: { role: "SELLER" } });
    if (!promoted.count) throw new CatalogError(409, "Account cannot be promoted");
    await audit(tx, res, "SELLER_APPROVED", "Seller", id);
    return tx.seller.findUniqueOrThrow({ where: { id }, select: sellerSelect });
  });
  return ok(res, row);
}));
router.post("/admin/categories", allowRoles("ADMIN"), endpoint(async (req, res) => {
  const input = parsed(category, req.body);
  const row = await prisma.$transaction(async tx => {
    const created = await tx.category.create({ data: input });
    await audit(tx, res, "CATEGORY_CREATED", "Category", created.id);
    return created;
  });
  return ok(res, row, 201);
}));
router.get("/seller/products", allowRoles("SELLER"), endpoint(async (req, res) => {
  const { page, limit } = parsed(paging.strict(), req.query);
  const items = await sellerWrite(res, (tx, sellerId) => tx.product.findMany({ where: { sellerId }, include: { skus: { select: skuSelect } }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }));
  return ok(res, { items, page, limit });
}));
router.post("/seller/products", allowRoles("SELLER"), endpoint(async (req, res) => {
  const input = parsed(product, req.body);
  const row = await sellerWrite(res, async (tx, sellerId) => {
    const created = await tx.product.create({ data: { ...input, sellerId, active: false } });
    await audit(tx, res, "PRODUCT_CREATED", "Product", created.id);
    return created;
  });
  return ok(res, row, 201);
}));
router.patch("/seller/products/:id", allowRoles("SELLER"), endpoint(async (req, res) => {
  const id = parsed(uuid, req.params.id), input = parsed(productPatch, req.body);
  const row = await sellerWrite(res, async (tx, sellerId) => {
    await ownedProduct(tx, sellerId, id);
    if (input.active === true && !await tx.sKU.count({ where: { productId: id, sellerId, active: true } })) throw new CatalogError(409, "Add an active SKU before publishing");
    const updated = await tx.product.update({ where: { id }, data: input });
    await audit(tx, res, "PRODUCT_UPDATED", "Product", id);
    return updated;
  });
  return ok(res, row);
}));
router.post("/seller/products/:id/skus", allowRoles("SELLER"), endpoint(async (req, res) => {
  const id = parsed(uuid, req.params.id), input = parsed(sku, req.body);
  const row = await sellerWrite(res, async (tx, sellerId) => {
    await ownedProduct(tx, sellerId, id);
    const created = await tx.sKU.create({ data: { ...input, productId: id, sellerId, currency: "INR" }, select: skuSelect });
    await audit(tx, res, "SKU_CREATED", "SKU", created.id);
    return created;
  });
  return ok(res, row, 201);
}));
router.patch("/seller/products/:id/skus/:skuId", allowRoles("SELLER"), endpoint(async (req, res) => {
  const id = parsed(uuid, req.params.id), skuId = parsed(uuid, req.params.skuId), input = parsed(skuPatch, req.body);
  const row = await sellerWrite(res, async (tx, sellerId) => {
    await ownedProduct(tx, sellerId, id);
    const existing = await tx.sKU.findFirst({ where: { id: skuId, productId: id, sellerId } });
    if (!existing) throw new CatalogError(404, "SKU not found");
    const updated = await tx.sKU.update({ where: { id: skuId }, data: input, select: skuSelect });
    await audit(tx, res, "SKU_UPDATED", "SKU", skuId);
    return updated;
  });
  return ok(res, row);
}));
export default router;
