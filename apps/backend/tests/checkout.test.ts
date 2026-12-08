import "dotenv/config";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeEach, afterEach, afterAll, describe, it, expect } from "vitest";
import { app } from "../src/app.js";
import { prisma } from "../src/config/database.js";
const base="/api/v1/commerce";
const address={name:"Fixture customer",line1:"123 Synthetic Street",city:"Indore",state:"Madhya Pradesh",postalCode:"452001",country:"IN"};
let users:string[]=[],sellerId="",categoryId="",inventoryId="",skuId="",discountId="",discountCode="";
let a:{id:string;token:string},b:{id:string;token:string},admin:{id:string;token:string};
async function account(role:"CUSTOMER"|"SELLER"|"ADMIN"){
  const u=await prisma.user.create({data:{name:"Checkout fixture",email:`${randomUUID()}@example.invalid`,passwordHash:"fixture-not-a-login-password",role}});users.push(u.id);
  const s=await prisma.authSession.create({data:{userId:u.id,tokenHash:randomUUID(),expiresAt:new Date(Date.now()+3600000)}});
  return {id:u.id,token:jwt.sign({sid:s.id},process.env.AUTH_ACCESS_SECRET!,{algorithm:"HS256",subject:u.id,issuer:"marketsphere",audience:"marketsphere-api",expiresIn:"10m"})};
}
const bearer=(token:string)=>`Bearer ${token}`;
const add=(token:string,quantity=1)=>request(app).put(`${base}/cart/items/${skuId}`).set("Authorization",bearer(token)).send({quantity});
const buy=(token:string,key=randomUUID(),code?:string)=>request(app).post(`${base}/checkout`).set("Authorization",bearer(token)).send({idempotencyKey:key,shippingAddress:address,...(code?{discountCode:code}:{})});
const stock=()=>prisma.inventory.findUniqueOrThrow({where:{id:inventoryId}});
beforeEach(async()=>{
  const url=new URL(process.env.DATABASE_URL??"");
  if(process.env.NODE_ENV==="production"||!["127.0.0.1","localhost"].includes(url.hostname)||url.port !== (process.env.MARKETSPHERE_ISOLATED_TEST === "1" ? "55443" : "5443")||url.pathname!=="/marketsphere_db")throw new Error("Local development database only");
  users=[];sellerId=categoryId=inventoryId=skuId=discountId=discountCode="";
  a=await account("CUSTOMER");b=await account("CUSTOMER");admin=await account("ADMIN");const seller=await account("SELLER");
  sellerId=(await prisma.seller.create({data:{userId:seller.id,storeName:"Fixture store",slug:randomUUID(),status:"APPROVED"}})).id;
  categoryId=(await prisma.category.create({data:{name:"Fixture category",slug:randomUUID()}})).id;
  const product=await prisma.product.create({data:{sellerId,categoryId,name:"Fixture product",description:"Synthetic",slug:randomUUID(),active:true}});
  skuId=(await prisma.sKU.create({data:{sellerId,productId:product.id,code:"FIX",priceMinor:10000}})).id;
  const warehouse=await prisma.warehouse.create({data:{sellerId,name:"Fixture warehouse",code:"FIX"}});
  inventoryId=(await prisma.inventory.create({data:{sellerId,skuId,warehouseId:warehouse.id,onHand:1}})).id;
  discountCode=`TEST-${randomUUID().replace(/-/g,"")}`.toUpperCase();
  discountId=(await prisma.discount.create({data:{code:discountCode,percentBps:1000,startsAt:new Date(Date.now()-60000),endsAt:new Date(Date.now()+3600000),maxUses:1}})).id;
},30000);
afterEach(async()=>{
  if(!users.length)return;
  const orders=await prisma.order.findMany({where:{customerId:{in:users}},select:{id:true}});const ids=orders.map(o=>o.id);
  await prisma.reservation.deleteMany({where:{orderItem:{orderId:{in:ids}}}});
  await prisma.orderItem.deleteMany({where:{orderId:{in:ids}}});await prisma.order.deleteMany({where:{id:{in:ids}}});
  await prisma.cart.deleteMany({where:{userId:{in:users}}});
  if(inventoryId)await prisma.stockMovement.deleteMany({where:{inventoryId}});
  if(sellerId){await prisma.inventory.deleteMany({where:{sellerId}});await prisma.warehouse.deleteMany({where:{sellerId}});await prisma.sKU.deleteMany({where:{sellerId}});await prisma.product.deleteMany({where:{sellerId}});await prisma.seller.deleteMany({where:{id:sellerId}});}
  if(categoryId)await prisma.category.deleteMany({where:{id:categoryId}});
  if(discountId)await prisma.discount.deleteMany({where:{id:discountId}});
  await prisma.auditLog.deleteMany({where:{actorId:{in:users}}});await prisma.user.deleteMany({where:{id:{in:users}}});users=[];
},30000);
afterAll(async()=>{await prisma.$disconnect();});
describe("Cart and checkout",()=>{
  it("updates a cart idempotently and isolates customer carts",async()=>{
    expect((await add(a.token)).status).toBe(200);expect((await add(a.token,2)).body.data.items[0].quantity).toBe(2);
    expect((await request(app).get(`${base}/cart`).set("Authorization",bearer(b.token))).body.data.items).toHaveLength(0);
    expect((await request(app).delete(`${base}/cart/items/${skuId}`).set("Authorization",bearer(a.token))).body.data.items).toHaveLength(0);
  });
  it("rejects anonymous requests and invalid quantities",async()=>{
    expect((await request(app).get(`${base}/cart`)).status).toBe(401);expect((await add(a.token,0)).status).toBe(400);
    expect((await request(app).get(`${base}/cart`).set("Authorization",bearer(admin.token))).status).toBe(403);
  });
  it("uses current server prices and applies discounts",async()=>{
    expect((await add(a.token)).status).toBe(200);await prisma.sKU.update({where:{id:skuId},data:{priceMinor:12000}});
    const r=await buy(a.token,randomUUID(),discountCode);expect(r.status).toBe(201);expect(r.body.data.order).toMatchObject({subtotalMinor:12000,discountMinor:1200,totalMinor:10800,status:"PENDING_PAYMENT"});
    expect((await stock()).reserved).toBe(1);expect((await request(app).get(`${base}/cart`).set("Authorization",bearer(a.token))).body.data.items).toHaveLength(0);
  });
  it("replays the same checkout without duplicate order or discount use",async()=>{
    await add(a.token);const k=randomUUID();const results=await Promise.all([buy(a.token,k,discountCode),buy(a.token,k,discountCode)]);
    expect(results.map(r=>r.status).sort()).toEqual([200,201]);expect(results[0].body.data.order.id).toBe(results[1].body.data.order.id);
    expect((await prisma.discount.findUniqueOrThrow({where:{id:discountId}})).usedCount).toBe(1);
    expect((await buy(a.token,k)).status).toBe(409);expect(await prisma.order.count({where:{customerId:a.id}})).toBe(1);
  });
  it("rolls back stock failure, order creation, discount usage and cart clearing",async()=>{
    await add(a.token,2);expect((await buy(a.token,randomUUID(),discountCode)).status).toBe(409);
    expect(await prisma.order.count({where:{customerId:a.id}})).toBe(0);expect((await stock()).reserved).toBe(0);
    expect((await prisma.discount.findUniqueOrThrow({where:{id:discountId}})).usedCount).toBe(0);
    expect((await request(app).get(`${base}/cart`).set("Authorization",bearer(a.token))).body.data.items[0].quantity).toBe(2);
  });
  it("allows only one concurrent checkout for the last item",async()=>{
    await add(a.token);await add(b.token);const result=await Promise.all([buy(a.token),buy(b.token)]);
    expect(result.map(r=>r.status).sort()).toEqual([201,409]);expect((await stock()).reserved).toBe(1);expect(await prisma.order.count({where:{customerId:{in:[a.id,b.id]}}})).toBe(1);
  });
  it("enforces discount limits even under concurrent checkout",async()=>{
    await prisma.inventory.update({where:{id:inventoryId},data:{onHand:2}});await add(a.token);await add(b.token);
    const result=await Promise.all([buy(a.token,randomUUID(),discountCode),buy(b.token,randomUUID(),discountCode)]);
    expect(result.map(r=>r.status).sort()).toEqual([201,409]);expect((await prisma.discount.findUniqueOrThrow({where:{id:discountId}})).usedCount).toBe(1);expect((await stock()).reserved).toBe(1);
  });
  it("protects order privacy and releases stock on cancellation",async()=>{
    await add(a.token);const r=await buy(a.token);expect(r.status).toBe(201);const id=r.body.data.order.id;
    expect((await request(app).get(`${base}/orders/${id}`).set("Authorization",bearer(b.token))).status).toBe(404);
    expect((await request(app).get(`${base}/orders`).set("Authorization",bearer(a.token))).body.data).toHaveLength(1);
    expect((await request(app).post(`${base}/orders/${id}/cancel`).set("Authorization",bearer(a.token))).status).toBe(200);
    expect((await stock()).reserved).toBe(0);
  });
  it("rejects expired discounts and client-supplied prices",async()=>{
    await add(a.token);await prisma.discount.update({where:{id:discountId},data:{endsAt:new Date(Date.now()-1000)}});
    expect((await buy(a.token,randomUUID(),discountCode)).status).toBe(409);
    expect((await request(app).post(`${base}/checkout`).set("Authorization",bearer(a.token)).send({shippingAddress:address,idempotencyKey:randomUUID(),totalMinor:1})).status).toBe(400);
  });
  it("rejects empty carts and customer discount creation",async()=>{
    expect((await buy(a.token)).status).toBe(409);
    expect((await request(app).post(`${base}/admin/discounts`).set("Authorization",bearer(a.token)).send({})).status).toBe(403);
  });
});

