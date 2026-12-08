import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { prisma } from "../../config/database.js";
import { authenticate, allowRoles, getActor, fail, wrap } from "../security/auth.js";
import { InventoryError, cancelOrder } from "../inventory/engine.js";
import { getCart, setCartItem, clearCart, checkout, getOrders, getOrder } from "./engine.js";
const router=Router();
const uuid=z.string().uuid();
const code=z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9_-]+$/).transform(v=>v.toUpperCase());
const address=z.object({name:z.string().trim().min(2).max(100),line1:z.string().trim().min(5).max(200),city:z.string().trim().min(2).max(80),state:z.string().trim().min(2).max(80),postalCode:z.string().regex(/^\d{6}$/),country:z.literal("IN")}).strict();
const checkoutInput=z.object({idempotencyKey:z.string().trim().min(8).max(100),shippingAddress:address,discountCode:code.optional()}).strict();
const discountInput=z.object({code,percentBps:z.number().int().min(1).max(9999),startsAt:z.string().datetime(),endsAt:z.string().datetime(),maxUses:z.number().int().min(1).max(1000000).optional()}).strict().refine(v=>new Date(v.startsAt)<new Date(v.endsAt));
const paging=z.object({page:z.coerce.number().int().min(1).max(10000).default(1),limit:z.coerce.number().int().min(1).max(100).default(20)}).strict();
function parse<T>(schema:z.ZodType<T>,data:unknown):T {const parsed=schema.safeParse(data);if(!parsed.success)throw new InventoryError(400,"Invalid request details");return parsed.data;}
const ok=(res:Response,data:unknown,status=200)=>res.status(status).json({success:true,data});
const endpoint=(fn:(req:Request,res:Response)=>Promise<unknown>)=>wrap(async(req,res)=>{
  try{return await fn(req,res);}catch(e){if(e instanceof InventoryError)return fail(res,e.status,e.message);if(["P2002","P2034"].includes((e as {code?:string}).code??""))return fail(res,409,"Duplicate or concurrent request; retry with the same key");throw e;}
});
router.use((_req,res,next)=>{res.set("Cache-Control","no-store");next();});
router.use(rateLimit({windowMs:60000,limit:180,standardHeaders:"draft-7",legacyHeaders:false,handler:(_req,res)=>{fail(res,429,"Too many commerce requests");}}));
router.use(authenticate);
router.get("/cart",allowRoles("CUSTOMER"),endpoint(async(_req,res)=>ok(res,await getCart(getActor(res).id))));
router.put("/cart/items/:skuId",allowRoles("CUSTOMER"),endpoint(async(req,res)=>{
  const {quantity}=parse(z.object({quantity:z.number().int().min(1).max(100)}).strict(),req.body);
  return ok(res,await setCartItem(getActor(res).id,parse(uuid,req.params.skuId),quantity));
}));
router.delete("/cart/items/:skuId",allowRoles("CUSTOMER"),endpoint(async(req,res)=>ok(res,await setCartItem(getActor(res).id,parse(uuid,req.params.skuId),0))));
router.delete("/cart",allowRoles("CUSTOMER"),endpoint(async(_req,res)=>ok(res,await clearCart(getActor(res).id))));
router.post("/checkout",allowRoles("CUSTOMER"),endpoint(async(req,res)=>{
  const result=await checkout(getActor(res).id,parse(checkoutInput,req.body));return ok(res,result,result.replayed?200:201);
}));
router.get("/orders",allowRoles("CUSTOMER"),endpoint(async(req,res)=>{const {page,limit}=parse(paging,req.query);return ok(res,await getOrders(getActor(res).id,page,limit));}));
router.get("/orders/:id",allowRoles("CUSTOMER"),endpoint(async(req,res)=>{const row=await getOrder(getActor(res).id,parse(uuid,req.params.id));return row?ok(res,row):fail(res,404,"Order not found");}));
router.post("/orders/:id/cancel",allowRoles("CUSTOMER"),endpoint(async(req,res)=>{await cancelOrder(getActor(res).id,parse(uuid,req.params.id));return ok(res,{status:"CANCELLED"});}));
router.post("/admin/discounts",allowRoles("ADMIN"),endpoint(async(req,res)=>{
  const {startsAt,endsAt,...input}=parse(discountInput,req.body);
  const row=await prisma.$transaction(async tx=>{const d=await tx.discount.create({data:{...input,startsAt:new Date(startsAt),endsAt:new Date(endsAt)}});await tx.auditLog.create({data:{actorId:getActor(res).id,action:"DISCOUNT_CREATED",entity:"Discount",entityId:d.id}});return d;});return ok(res,row,201);
}));
export default router;
