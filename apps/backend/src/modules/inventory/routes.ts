import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { prisma } from "../../config/database.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { authenticate, allowRoles, getActor, fail, wrap } from "../security/auth.js";
import { InventoryError, adjustStock, reserveOrder, cancelOrder } from "./engine.js";
const router = Router();
const uuid = z.string().uuid();
const warehouseInput = z.object({ name: z.string().trim().min(2).max(100), code: z.string().trim().min(2).max(40).regex(/^[a-zA-Z0-9_-]+$/) }).strict();
const inventoryInput = z.object({ skuId: uuid, warehouseId: uuid }).strict();
const adjustment = z.object({ delta: z.number().int().min(-1000000).max(1000000).refine(v => v !== 0), idempotencyKey: z.string().trim().min(8).max(100) }).strict();
const paging = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) }).strict();
function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new InventoryError(400, "Invalid request details");
  return parsed.data;
}
const endpoint = (fn: (req: Request, res: Response) => Promise<unknown>) => wrap(async (req,res) => {
  try { return await fn(req,res); }
  catch (error) {
    if (error instanceof InventoryError) return fail(res, error.status, error.message);
    const code = (error as {code?: string}).code;
    if (["P2002", "P2034"].includes(code ?? "")) return fail(res, 409, "Duplicate or concurrent update; retry with the same key");
    if (code === "P2003" || code === "P2025") return fail(res, 404, "Referenced record not found");
    throw error;
  }
});
const ok = (res: Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });
async function sellerScope(tx: Prisma.TransactionClient, res: Response) {
  const actor = getActor(res);
  if (!actor.sellerId) throw new InventoryError(403, "Approved seller required");
  const rows = await tx.$queryRaw<{id: string}[]>`SELECT id FROM "Seller" WHERE id = ${actor.sellerId} AND "userId" = ${actor.id} AND status = 'APPROVED' FOR UPDATE`;
  if (!rows.length) throw new InventoryError(403, "Approved seller required");
  return actor.sellerId;
}
function scope(res: Response): Prisma.InventoryWhereInput {
  const actor = getActor(res);
  if (actor.role === "SELLER" && actor.sellerId) return { sellerId: actor.sellerId, warehouse: { seller: { status: "APPROVED" } } };
  if (actor.role === "WAREHOUSE_OPERATOR") return { warehouse: { accesses: { some: { userId: actor.id } }, seller: { status: "APPROVED" } } };
  throw new InventoryError(403, "Warehouse access required");
}
router.use((_req,res,next) => { res.set("Cache-Control", "no-store"); next(); });
router.use(rateLimit({ windowMs: 60000, limit: 180, standardHeaders: "draft-7", legacyHeaders: false, handler: (_req,res) => { fail(res,429,"Too many inventory requests"); } }));
router.use(authenticate);
router.post("/warehouses", allowRoles("SELLER"), endpoint(async (req,res) => {
  const input = parse(warehouseInput, req.body);
  const row = await prisma.$transaction(async tx => {
    const sellerId = await sellerScope(tx,res);
    return tx.warehouse.create({ data: { sellerId, ...input } });
  });
  return ok(res,row,201);
}));
router.get("/warehouses", allowRoles("SELLER"), endpoint(async (req,res) => {
  const {page,limit} = parse(paging,req.query);
  const actor = getActor(res);
  if (!actor.sellerId) throw new InventoryError(403,"Approved seller required");
  return ok(res,await prisma.warehouse.findMany({ where: { sellerId: actor.sellerId }, orderBy: { id: "asc" }, skip: (page-1)*limit,take:limit }));
}));
router.post("/warehouses/:id/operators", allowRoles("ADMIN"), endpoint(async (req,res) => {
  const warehouseId = parse(uuid,req.params.id);
  const { userId } = parse(z.object({userId:uuid}).strict(),req.body);
  const row = await prisma.$transaction(async tx => {
    if (!await tx.user.findFirst({where:{id:userId,role:"WAREHOUSE_OPERATOR",active:true}})) throw new InventoryError(404,"Operator not found");
    if (!await tx.warehouse.findUnique({where:{id:warehouseId}})) throw new InventoryError(404,"Warehouse not found");
    const access = await tx.warehouseAccess.upsert({where:{userId_warehouseId:{userId,warehouseId}},create:{userId,warehouseId},update:{}});
    await tx.auditLog.create({data:{actorId:getActor(res).id,action:"WAREHOUSE_ACCESS_ASSIGNED",entity:"Warehouse",entityId:warehouseId}});
    return access;
  });
  return ok(res,row);
}));
router.post("/items", allowRoles("SELLER"), endpoint(async (req,res) => {
  const input = parse(inventoryInput,req.body);
  const row = await prisma.$transaction(async tx => {
    const sellerId = await sellerScope(tx,res);
    if (!await tx.sKU.findFirst({where:{id:input.skuId,sellerId}}) || !await tx.warehouse.findFirst({where:{id:input.warehouseId,sellerId}})) throw new InventoryError(404,"SKU or warehouse not found");
    return tx.inventory.create({data:{...input,sellerId}});
  });
  return ok(res,row,201);
}));
router.get("/items", allowRoles("SELLER","WAREHOUSE_OPERATOR"), endpoint(async (req,res) => {
  const {page,limit} = parse(paging,req.query);
  const rows = await prisma.inventory.findMany({where:scope(res),orderBy:{id:"asc"},skip:(page-1)*limit,take:limit});
  return ok(res,rows.map(r=>({...r,available:r.onHand-r.reserved})));
}));
router.post("/items/:id/adjust", allowRoles("SELLER","WAREHOUSE_OPERATOR"), endpoint(async (req,res) => {
  const id = parse(uuid,req.params.id), input = parse(adjustment,req.body), actor = getActor(res);
  const result = await prisma.$transaction(async tx => {
    if (actor.role === "SELLER") await sellerScope(tx,res);
    if (!await tx.inventory.findFirst({where:{id,...scope(res)}})) throw new InventoryError(404,"Inventory not found");
    return adjustStock(tx,id,actor.id,input.delta,input.idempotencyKey);
  });
  return ok(res,result);
}));
router.get("/items/:id/movements", allowRoles("SELLER","WAREHOUSE_OPERATOR"), endpoint(async (req,res) => {
  const id = parse(uuid,req.params.id), {page,limit} = parse(paging,req.query);
  if (!await prisma.inventory.findFirst({where:{id,...scope(res)}})) throw new InventoryError(404,"Inventory not found");
  return ok(res,await prisma.stockMovement.findMany({where:{inventoryId:id},orderBy:[{createdAt:"desc"},{id:"asc"}],skip:(page-1)*limit,take:limit}));
}));
router.post("/orders/:id/reserve", allowRoles("CUSTOMER"), endpoint(async (req,res) => {
  const rows = await reserveOrder(getActor(res).id,parse(uuid,req.params.id));
  return ok(res,rows.map(({id,orderItemId,quantity,status,expiresAt})=>({id,orderItemId,quantity,status,expiresAt})));
}));
router.post("/orders/:id/cancel", allowRoles("CUSTOMER"), endpoint(async (req,res) => {
  await cancelOrder(getActor(res).id,parse(uuid,req.params.id));
  return ok(res,{status:"CANCELLED"});
}));
export default router;
