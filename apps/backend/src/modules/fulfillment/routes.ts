import express, { Router, type Request, type Response } from "express";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { prisma } from "../../config/database.js";
import { authenticate, allowRoles, getActor, fail, wrap } from "../security/auth.js";
import { InventoryError } from "../inventory/engine.js";
import { startPayment, handleEvent, createShipment, requestReturn, transitionReturn, refundReturn, createSettlement } from "./engine.js";
const router=Router();
export const webhookRoutes=Router();
const uuid=z.string().uuid();
const eventSchema=z.object({eventId:z.string().min(8).max(100),type:z.enum(["payment.succeeded","payment.failed","shipping.shipped","shipping.delivered"]),orderId:uuid,reference:z.string().min(8).max(100),amountMinor:z.number().int().positive().max(2147483647).optional(),currency:z.literal("INR").optional()}).strict().refine(e=>e.type.startsWith("payment.")?e.amountMinor!==undefined && e.currency!==undefined:e.amountMinor===undefined && e.currency===undefined);
function parse<T>(schema:z.ZodType<T>,data:unknown):T {const result=schema.safeParse(data);if(!result.success)throw new InventoryError(400,"Invalid request details");return result.data;}
const ok=(res:Response,data:unknown,status=200)=>res.status(status).json({success:true,data});
const endpoint=(fn:(req:Request,res:Response)=>Promise<unknown>)=>wrap(async(req,res)=>{try{return await fn(req,res);}catch(e){if(e instanceof InventoryError)return fail(res,e.status,e.message);if(["P2002","P2034"].includes((e as {code?:string}).code??""))return fail(res,409,"Duplicate or concurrent request; retry");throw e;}});
export function validSignature(raw:Buffer,timestamp:string,signature:string,secret:string,now=Date.now()){
  if(secret.length<32 || !/^\d{10}$/.test(timestamp) || !/^[a-f0-9]{64}$/.test(signature) || Math.abs(now-Number(timestamp)*1000)>300000)return false;
  const expected=createHmac("sha256",secret).update(timestamp+".").update(raw).digest();
  return timingSafeEqual(expected,Buffer.from(signature,"hex"));
}
webhookRoutes.post("/sandbox",rateLimit({windowMs:60000,limit:120,standardHeaders:"draft-7",legacyHeaders:false}),express.raw({type:"application/json",limit:"32kb",inflate:false}),endpoint(async(req,res)=>{
  const secret=process.env.MARKETSPHERE_SANDBOX_SECRET??"";
  if(process.env.MARKETSPHERE_SANDBOX_ENABLED!=="1" || secret.length<32)return fail(res,503,"Sandbox disabled");
  if(!Buffer.isBuffer(req.body) || !validSignature(req.body,req.get("x-sandbox-timestamp")??"",req.get("x-sandbox-signature")??"",secret))return fail(res,401,"Invalid webhook signature");
  let parsed:unknown;try{parsed=JSON.parse(req.body.toString("utf8"));}catch{return fail(res,400,"Invalid JSON");}
  const event=parse(eventSchema,parsed);
  return ok(res,await handleEvent(event,createHash("sha256").update(req.body).digest("hex")));
}));
router.use((_req,res,next)=>{res.set("Cache-Control","no-store");next();});
router.use(rateLimit({windowMs:60000,limit:120,standardHeaders:"draft-7",legacyHeaders:false}));
router.use(authenticate);
router.use((_req,res,next)=>{if(process.env.MARKETSPHERE_SANDBOX_ENABLED!=="1" || (process.env.MARKETSPHERE_SANDBOX_SECRET??"").length<32){fail(res,503,"Sandbox disabled");return;}next();});
router.post("/orders/:id/payment",allowRoles("CUSTOMER"),endpoint(async(req,res)=>ok(res,await startPayment(getActor(res),parse(uuid,req.params.id)))));
router.get("/orders/:id/payment",allowRoles("CUSTOMER"),endpoint(async(req,res)=>{const order=await prisma.order.findFirst({where:{id:parse(uuid,req.params.id),customerId:getActor(res).id},select:{payments:true}});return order?ok(res,order.payments):fail(res,404,"Order not found");}));
router.post("/admin/orders/:id/shipment",allowRoles("ADMIN"),endpoint(async(req,res)=>ok(res,await createShipment(getActor(res),parse(uuid,req.params.id)))));
router.post("/returns",allowRoles("CUSTOMER"),endpoint(async(req,res)=>{const body=parse(z.object({orderItemId:uuid,reason:z.string().trim().min(5).max(500)}).strict(),req.body);return ok(res,await requestReturn(getActor(res),body.orderItemId,body.reason));}));
router.get("/returns",allowRoles("CUSTOMER"),endpoint(async(_req,res)=>ok(res,await prisma.returnRequest.findMany({where:{orderItem:{order:{customerId:getActor(res).id}}},include:{refunds:true},orderBy:{createdAt:"desc"},take:100}))));
router.get("/admin/returns",allowRoles("ADMIN"),endpoint(async(_req,res)=>ok(res,await prisma.returnRequest.findMany({orderBy:{createdAt:"desc"},take:100}))));
router.patch("/admin/returns/:id",allowRoles("ADMIN"),endpoint(async(req,res)=>{const {status}=parse(z.object({status:z.enum(["APPROVED","REJECTED","RECEIVED"])}).strict(),req.body);return ok(res,await transitionReturn(getActor(res),parse(uuid,req.params.id),status));}));
router.post("/admin/returns/:id/refund",allowRoles("ADMIN"),endpoint(async(req,res)=>ok(res,await refundReturn(getActor(res),parse(uuid,req.params.id)))));
router.post("/admin/settlements",allowRoles("ADMIN"),endpoint(async(req,res)=>{const body=parse(z.object({orderId:uuid,sellerId:uuid}).strict(),req.body);return ok(res,await createSettlement(getActor(res),body.orderId,body.sellerId));}));
router.get("/seller/settlements",allowRoles("SELLER"),endpoint(async(_req,res)=>{const id=getActor(res).sellerId;if(!id)return fail(res,403,"Approved seller required");return ok(res,await prisma.settlement.findMany({where:{sellerId:id},include:{commissions:true},orderBy:{createdAt:"desc"},take:100}));}));
export default router;
