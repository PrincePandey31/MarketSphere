import "dotenv/config";
import { createHmac, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeEach, afterEach, afterAll, describe, it, expect } from "vitest";
import { app } from "../src/app.js";
import { prisma } from "../src/config/database.js";
import { allocations } from "../src/modules/fulfillment/engine.js";
import { validSignature } from "../src/modules/fulfillment/routes.js";
const base="/api/v1/fulfillment", commerce="/api/v1/commerce";
const secret="test-only-sandbox-secret-not-production-12345";
const previousSecret=process.env.MARKETSPHERE_SANDBOX_SECRET, previousEnabled=process.env.MARKETSPHERE_SANDBOX_ENABLED;
let users:string[]=[], eventIds:string[]=[], sellerId="", categoryId="", inventoryId="", skuId="", orderId="";
let a:{id:string;token:string},b:{id:string;token:string},admin:{id:string;token:string},seller:{id:string;token:string};
const bearer=(token:string)=>`Bearer ${token}`;
async function account(role:"CUSTOMER"|"SELLER"|"ADMIN"){
  const u=await prisma.user.create({data:{name:"Payment fixture",email:`${randomUUID()}@example.invalid`,passwordHash:"fixture-not-a-login-password",role}});users.push(u.id);
  const s=await prisma.authSession.create({data:{userId:u.id,tokenHash:randomUUID(),expiresAt:new Date(Date.now()+3600000)}});
  return {id:u.id,token:jwt.sign({sid:s.id},process.env.AUTH_ACCESS_SECRET!,{algorithm:"HS256",subject:u.id,issuer:"marketsphere",audience:"marketsphere-api",expiresIn:"10m"})};
}
const start=(token=a.token)=>request(app).post(`${base}/orders/${orderId}/payment`).set("Authorization",bearer(token));
const post=(path:string,token=admin.token)=>request(app).post(`${base}${path}`).set("Authorization",bearer(token));
const patch=(id:string,status:string)=>request(app).patch(`${base}/admin/returns/${id}`).set("Authorization",bearer(admin.token)).send({status});
function event(type:string,reference:string,amountMinor?:number){const eventId=randomUUID();eventIds.push(eventId);return {eventId,type,orderId,reference,...(amountMinor===undefined?{}:{amountMinor,currency:"INR"})};}
function send(payload:object,invalid=false){const raw=JSON.stringify(payload),timestamp=String(Math.floor(Date.now()/1000));const signature=invalid?"0".repeat(64):createHmac("sha256",secret).update(`${timestamp}.${raw}`).digest("hex");return request(app).post("/api/v1/webhooks/sandbox").set("Content-Type","application/json").set("X-Sandbox-Timestamp",timestamp).set("X-Sandbox-Signature",signature).send(raw);}
const stock=()=>prisma.inventory.findUniqueOrThrow({where:{id:inventoryId}});
async function paid(){const p=await start();expect(p.status).toBe(200);const e=event("payment.succeeded",p.body.data.providerRef,10000);expect((await send(e)).status).toBe(200);return p.body.data;}
async function delivered(){await paid();const s=await post(`/admin/orders/${orderId}/shipment`);expect(s.status).toBe(200);const ref=s.body.data.trackingNumber;expect((await send(event("shipping.shipped",ref))).status).toBe(200);expect((await send(event("shipping.delivered",ref))).status).toBe(200);}
async function returned(){await delivered();const item=await prisma.orderItem.findFirstOrThrow({where:{orderId}});const r=await post("/returns",a.token).send({orderItemId:item.id,reason:"Synthetic return"});expect(r.status).toBe(200);const id=r.body.data.id;expect((await patch(id,"APPROVED")).status).toBe(200);expect((await patch(id,"RECEIVED")).status).toBe(200);return id;}
beforeEach(async()=>{
  const url=new URL(process.env.DATABASE_URL??"");
  if(process.env.NODE_ENV==="production"||!["127.0.0.1","localhost"].includes(url.hostname)||url.port !== (process.env.MARKETSPHERE_ISOLATED_TEST === "1" ? "55443" : "5443")||url.pathname!=="/marketsphere_db")throw new Error("Local development database only");
  users=[];eventIds=[];sellerId=categoryId=inventoryId=skuId=orderId="";
  process.env.MARKETSPHERE_SANDBOX_SECRET=secret;process.env.MARKETSPHERE_SANDBOX_ENABLED="1";
  a=await account("CUSTOMER");b=await account("CUSTOMER");admin=await account("ADMIN");seller=await account("SELLER");
  sellerId=(await prisma.seller.create({data:{userId:seller.id,storeName:"Fixture store",slug:randomUUID(),status:"APPROVED"}})).id;
  categoryId=(await prisma.category.create({data:{name:"Fixture category",slug:randomUUID()}})).id;
  const product=await prisma.product.create({data:{sellerId,categoryId,name:"Fixture product",description:"Synthetic",slug:randomUUID(),active:true}});
  skuId=(await prisma.sKU.create({data:{sellerId,productId:product.id,code:"FIX",priceMinor:10000}})).id;
  const warehouse=await prisma.warehouse.create({data:{sellerId,name:"Fixture warehouse",code:"FIX"}});
  inventoryId=(await prisma.inventory.create({data:{sellerId,skuId,warehouseId:warehouse.id,onHand:1}})).id;
  expect((await request(app).put(`${commerce}/cart/items/${skuId}`).set("Authorization",bearer(a.token)).send({quantity:1})).status).toBe(200);
  const r=await request(app).post(`${commerce}/checkout`).set("Authorization",bearer(a.token)).send({idempotencyKey:randomUUID(),shippingAddress:{name:"Fixture customer",line1:"123 Synthetic Street",city:"Indore",state:"Madhya Pradesh",postalCode:"452001",country:"IN"}});
  expect(r.status).toBe(201);orderId=r.body.data.order.id;
},30000);
afterEach(async()=>{
  if(!users.length)return;
  const orders=await prisma.order.findMany({where:{customerId:{in:users}},select:{id:true}});const ids=orders.map(o=>o.id);
  const paymentIds=(await prisma.payment.findMany({where:{orderId:{in:ids}},select:{id:true}})).map(p=>p.id);
  if(paymentIds.length)await prisma.auditLog.deleteMany({where:{entity:"Payment",entityId:{in:paymentIds}}});
  await prisma.webhookEvent.deleteMany({where:{provider:"sandbox",eventId:{in:eventIds}}});
  await prisma.refund.deleteMany({where:{payment:{orderId:{in:ids}}}});
  await prisma.returnRequest.deleteMany({where:{orderItem:{orderId:{in:ids}}}});
  await prisma.commission.deleteMany({where:{orderItem:{orderId:{in:ids}}}});
  if(sellerId)await prisma.settlement.deleteMany({where:{sellerId}});
  await prisma.shipment.deleteMany({where:{orderId:{in:ids}}});await prisma.payment.deleteMany({where:{orderId:{in:ids}}});
  await prisma.reservation.deleteMany({where:{orderItem:{orderId:{in:ids}}}});await prisma.orderItem.deleteMany({where:{orderId:{in:ids}}});await prisma.order.deleteMany({where:{id:{in:ids}}});
  await prisma.cart.deleteMany({where:{userId:{in:users}}});
  if(inventoryId)await prisma.stockMovement.deleteMany({where:{inventoryId}});
  if(sellerId){await prisma.inventory.deleteMany({where:{sellerId}});await prisma.warehouse.deleteMany({where:{sellerId}});await prisma.sKU.deleteMany({where:{sellerId}});await prisma.product.deleteMany({where:{sellerId}});await prisma.seller.deleteMany({where:{id:sellerId}});}
  if(categoryId)await prisma.category.deleteMany({where:{id:categoryId}});
  await prisma.auditLog.deleteMany({where:{OR:[{actorId:{in:users}},{entity:"Order",entityId:{in:ids}}]}});
  await prisma.authSession.deleteMany({where:{userId:{in:users}}});await prisma.user.deleteMany({where:{id:{in:users}}});
},30000);
afterAll(async()=>{if(previousSecret===undefined)delete process.env.MARKETSPHERE_SANDBOX_SECRET;else process.env.MARKETSPHERE_SANDBOX_SECRET=previousSecret;if(previousEnabled===undefined)delete process.env.MARKETSPHERE_SANDBOX_ENABLED;else process.env.MARKETSPHERE_SANDBOX_ENABLED=previousEnabled;await prisma.$disconnect();});
describe("Sandbox fulfillment",()=>{
  it("allocates discounted totals without losing minor units",()=>{expect([...allocations([{id:"a",lineTotalMinor:1},{id:"b",lineTotalMinor:2}],3,2).values()]).toEqual([0,2]);});
  it("rejects stale and forged signatures",()=>{const raw=Buffer.from("{}"),t=String(Math.floor(Date.now()/1000)-400);expect(validSignature(raw,t,createHmac("sha256",secret).update(t+".").update(raw).digest("hex"),secret)).toBe(false);expect(validSignature(raw,String(Math.floor(Date.now()/1000)),"0".repeat(64),secret)).toBe(false);});
  it("prevents cross-customer payment access and duplicate initiation",async()=>{expect((await start(b.token)).status).toBe(404);const r=await Promise.all([start(),start()]);expect(r.map(x=>x.status)).toEqual([200,200]);expect(r[0].body.data.id).toBe(r[1].body.data.id);expect(await prisma.payment.count({where:{orderId}})).toBe(1);});
  it("rejects wrong signatures and mismatched amounts",async()=>{const p=(await start()).body.data;expect((await send(event("payment.succeeded",p.providerRef,10000),true)).status).toBe(401);expect((await send(event("payment.succeeded",p.providerRef,9999))).status).toBe(409);expect((await stock()).reserved).toBe(1);});
  it("captures duplicate concurrent payment events exactly once",async()=>{const p=(await start()).body.data;const e=event("payment.succeeded",p.providerRef,10000);const r=await Promise.all([send(e),send(e)]);expect(r.map(x=>x.status)).toEqual([200,200]);expect(r.map(x=>x.body.data.replayed).sort()).toEqual([false,true]);expect((await send(event("payment.succeeded",p.providerRef,10000))).status).toBe(200);expect((await stock()).onHand).toBe(0);expect((await stock()).reserved).toBe(0);expect(await prisma.commission.count({where:{orderItem:{orderId}}})).toBe(1);});
  it("rolls back capture after cancellation",async()=>{const p=(await start()).body.data;expect((await request(app).post(`${commerce}/orders/${orderId}/cancel`).set("Authorization",bearer(a.token))).status).toBe(200);expect((await send(event("payment.succeeded",p.providerRef,10000))).status).toBe(409);expect((await prisma.payment.findUniqueOrThrow({where:{id:p.id}})).status).toBe("PENDING");expect((await stock()).onHand).toBe(1);});
  it("rejects invalid shipment transitions and customer admin access",async()=>{expect((await post(`/admin/orders/${orderId}/shipment`,a.token)).status).toBe(403);await paid();const s=(await post(`/admin/orders/${orderId}/shipment`)).body.data;expect((await send(event("shipping.delivered",s.trackingNumber))).status).toBe(409);expect((await send(event("shipping.shipped",s.trackingNumber))).status).toBe(200);expect((await send(event("shipping.delivered",s.trackingNumber))).status).toBe(200);expect((await prisma.order.findUniqueOrThrow({where:{id:orderId}})).status).toBe("DELIVERED");});
  it("prevents cross-customer returns",async()=>{await delivered();const i=await prisma.orderItem.findFirstOrThrow({where:{orderId}});expect((await post("/returns",b.token).send({orderItemId:i.id,reason:"Not my order"})).status).toBe(404);});
  it("refunds one received return exactly once",async()=>{const id=await returned();const r=await Promise.all([post(`/admin/returns/${id}/refund`),post(`/admin/returns/${id}/refund`)]);expect(r.map(x=>x.status)).toEqual([200,200]);expect(r[0].body.data.id).toBe(r[1].body.data.id);expect(r[0].body.data.amountMinor).toBe(10000);expect(await prisma.refund.count({where:{returnId:id}})).toBe(1);expect((await stock()).onHand).toBe(0);});
  it("creates a seller settlement only after return window and replays safely",async()=>{await delivered();const body={orderId,sellerId};expect((await post("/admin/settlements").send(body)).status).toBe(409);await prisma.order.update({where:{id:orderId},data:{updatedAt:new Date(Date.now()-15*86400000)}});const r=await post("/admin/settlements").send(body);expect(r.status).toBe(200);expect(r.body.data.amountMinor).toBe(9000);expect((await post("/admin/settlements").send(body)).body.data.id).toBe(r.body.data.id);expect((await request(app).get(`${base}/seller/settlements`).set("Authorization",bearer(seller.token))).body.data).toHaveLength(1);});
});
