import "dotenv/config";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { app } from "../src/app.js";
import { prisma } from "../src/config/database.js";
import { expireOrder, consumePaidOrder } from "../src/modules/inventory/engine.js";
const base = "/api/v1/inventory";
const suffix = randomUUID();
const users: string[] = [];
const sellers: string[] = [];
let categoryId = "", sellerId = "", skuId = "", warehouseId = "", inventoryId = "";
let sellerToken = "", otherToken = "", customerA = "", customerB = "", tokenA = "", tokenB = "", operatorToken = "", operatorId = "";
let winningOrder = "", winnerToken = "";
const bearer = (token: string) => `Bearer ${token}`;
async function account(role: "CUSTOMER"|"SELLER"|"WAREHOUSE_OPERATOR") {
  const user = await prisma.user.create({data:{name:"Inventory fixture",email:`${randomUUID()}@example.invalid`,passwordHash:"fixture-not-a-login-password",role}});
  users.push(user.id);
  const session = await prisma.authSession.create({data:{userId:user.id,tokenHash:randomUUID(),expiresAt:new Date(Date.now()+3600000)}});
  const token = jwt.sign({sid:session.id},process.env.AUTH_ACCESS_SECRET!,{algorithm:"HS256",subject:user.id,issuer:"marketsphere",audience:"marketsphere-api",expiresIn:"10m"});
  return {id:user.id,token};
}
async function order(customerId: string, quantity=1, items=1) {
  return prisma.order.create({data:{customerId,subtotalMinor:1000*quantity*items,totalMinor:1000*quantity*items,shippingAddress:{fixture:true},idempotencyKey:randomUUID(),items:{create:Array.from({length:items},()=>({skuId,sellerId,productName:"Fixture product",skuCode:"FIX",quantity,unitPriceMinor:1000,lineTotalMinor:1000*quantity}))}}});
}
const reserve = (id:string,token:string) => request(app).post(`${base}/orders/${id}/reserve`).set("Authorization",bearer(token));
const cancel = (id:string,token:string) => request(app).post(`${base}/orders/${id}/cancel`).set("Authorization",bearer(token));
const adjust = (delta:number,requestKey:string,token=sellerToken) => request(app).post(`${base}/items/${inventoryId}/adjust`).set("Authorization",bearer(token)).send({delta,idempotencyKey:requestKey});
const stock = () => prisma.inventory.findUniqueOrThrow({where:{id:inventoryId}});
beforeAll(async()=>{
  const url = new URL(process.env.DATABASE_URL ?? "");
  if(process.env.NODE_ENV==="production" || !["127.0.0.1","localhost"].includes(url.hostname) || url.port !== (process.env.MARKETSPHERE_ISOLATED_TEST === "1" ? "55443" : "5443") || url.pathname!=="/marketsphere_db") throw new Error("Local development database only");
  const s=await account("SELLER"), other=await account("SELLER"), a=await account("CUSTOMER"), b=await account("CUSTOMER"), op=await account("WAREHOUSE_OPERATOR");
  sellerToken=s.token; otherToken=other.token; customerA=a.id; customerB=b.id; tokenA=a.token; tokenB=b.token; operatorToken=op.token; operatorId=op.id;
  for(const u of [s,other]) {
    const row=await prisma.seller.create({data:{userId:u.id,storeName:"Fixture seller",slug:randomUUID(),status:"APPROVED"}});
    sellers.push(row.id);
  }
  sellerId=sellers[0];
  categoryId=(await prisma.category.create({data:{name:"Fixture category",slug:suffix}})).id;
  const p=await prisma.product.create({data:{sellerId,categoryId,name:"Fixture product",slug:suffix,description:"Test data",active:true}});
  skuId=(await prisma.sKU.create({data:{sellerId,productId:p.id,code:"FIX",priceMinor:1000}})).id;
},30000);
afterAll(async()=>{
  try {
    if(!users.length) return;
    const orders=await prisma.order.findMany({where:{customerId:{in:users}},select:{id:true}});
    const ids=orders.map(o=>o.id);
    await prisma.reservation.deleteMany({where:{orderItem:{orderId:{in:ids}}}});
    await prisma.payment.deleteMany({where:{orderId:{in:ids}}});
    await prisma.orderItem.deleteMany({where:{orderId:{in:ids}}});
    await prisma.order.deleteMany({where:{id:{in:ids}}});
    await prisma.stockMovement.deleteMany({where:{inventory:{sellerId:{in:sellers}}}});
    await prisma.inventory.deleteMany({where:{sellerId:{in:sellers}}});
    await prisma.warehouse.deleteMany({where:{sellerId:{in:sellers}}});
    await prisma.auditLog.deleteMany({where:{actorId:{in:users}}});
    await prisma.sKU.deleteMany({where:{sellerId:{in:sellers}}});
    await prisma.product.deleteMany({where:{sellerId:{in:sellers}}});
    await prisma.seller.deleteMany({where:{id:{in:sellers}}});
    if(categoryId) await prisma.category.deleteMany({where:{id:categoryId}});
    await prisma.user.deleteMany({where:{id:{in:users}}});
  } finally {await prisma.$disconnect();}
},30000);
describe("Inventory and reservations",()=>{
  it("creates seller warehouse and zero-stock inventory",async()=>{
    const w=await request(app).post(`${base}/warehouses`).set("Authorization",bearer(sellerToken)).send({name:"Fixture warehouse",code:"FIX"});
    expect(w.status).toBe(201); warehouseId=w.body.data.id;
    const r=await request(app).post(`${base}/items`).set("Authorization",bearer(sellerToken)).send({skuId,warehouseId});
    expect(r.status).toBe(201); inventoryId=r.body.data.id; expect(r.body.data.onHand).toBe(0);
  });
  it("rejects anonymous and cross-seller writes",async()=>{
    expect((await request(app).get(`${base}/items`)).status).toBe(401);
    expect((await adjust(1,randomUUID(),otherToken)).status).toBe(404);
    expect((await adjust(1,randomUUID(),tokenA)).status).toBe(403);
  });
  it("restricts operators to assigned warehouses",async()=>{
    expect((await adjust(1,randomUUID(),operatorToken)).status).toBe(404);
    await prisma.warehouseAccess.create({data:{userId:operatorId,warehouseId}});
    const list=await request(app).get(`${base}/items`).set("Authorization",bearer(operatorToken));
    expect(list.status).toBe(200); expect(list.body.data.map((r:{id:string})=>r.id)).toContain(inventoryId);
  });
  it("records adjustments once and rejects mismatched replay",async()=>{
    const k=randomUUID(); const a=await adjust(1,k), b=await adjust(1,k);
    expect(a.status).toBe(200); expect(b.status).toBe(200); expect(a.body.data.id).toBe(b.body.data.id);
    expect((await adjust(2,k)).status).toBe(409); expect((await stock()).onHand).toBe(1);
    expect(await prisma.stockMovement.count({where:{inventoryId}})).toBe(1);
  });
  it("rolls back a partially allocated multi-line order",async()=>{
    const o=await order(customerA,1,2); expect((await reserve(o.id,tokenA)).status).toBe(409);
    expect((await stock()).reserved).toBe(0);
    expect(await prisma.reservation.count({where:{orderItem:{orderId:o.id}}})).toBe(0);
  });
  it("lets only one concurrent buyer reserve the last item",async()=>{
    if (!inventoryId) {
      const w = await request(app)
        .post(`${base}/warehouses`)
        .set("Authorization", bearer(sellerToken))
        .send({name:"Fixture warehouse",code:"FIX"});

      expect(w.status).toBe(201);
      warehouseId = w.body.data.id;

      const r = await request(app)
        .post(`${base}/items`)
        .set("Authorization", bearer(sellerToken))
        .send({skuId,warehouseId});

      expect(r.status).toBe(201);
      inventoryId = r.body.data.id;

      expect((await adjust(1,randomUUID())).status).toBe(200);
    }

    expect((await stock()).onHand).toBe(1);
    expect((await stock()).reserved).toBe(0);
    const a=await order(customerA),b=await order(customerB);
    const results=await Promise.all([reserve(a.id,tokenA),reserve(b.id,tokenB)]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    [winningOrder,winnerToken]=results[0].status===200?[a.id,tokenA]:[b.id,tokenB];
    expect((await stock()).reserved).toBe(1);
    expect(await prisma.reservation.count({where:{inventoryId,status:"ACTIVE"}})).toBe(1);
  });
  it("rejects oversubtraction and makes reservation retry safe",async()=>{
    expect((await adjust(-1,randomUUID())).status).toBe(409);
    expect((await reserve(winningOrder,winnerToken)).status).toBe(200);
    expect((await stock()).reserved).toBe(1);
    expect((await cancel(winningOrder,winnerToken===tokenA?tokenB:tokenA)).status).toBe(404);
  });
  it("cancels and releases stock exactly once",async()=>{
    const results=await Promise.all([cancel(winningOrder,winnerToken),cancel(winningOrder,winnerToken)]);
    expect(results.map(r=>r.status)).toEqual([200,200]); expect((await stock()).reserved).toBe(0);
    expect(await prisma.stockMovement.count({where:{inventoryId,reason:"RELEASED"}})).toBe(1);
  });
  it("expires reservations exactly once and cancels the order",async()=>{
    const o=await order(customerA); expect((await reserve(o.id,tokenA)).status).toBe(200);
    await prisma.reservation.updateMany({where:{orderItem:{orderId:o.id}},data:{expiresAt:new Date(Date.now()-1000)}});
    expect((await Promise.all([expireOrder(o.id),expireOrder(o.id)])).sort()).toEqual([false,true]);
    expect((await stock()).reserved).toBe(0); expect((await prisma.order.findUniqueOrThrow({where:{id:o.id}})).status).toBe("CANCELLED");
  });
  it("consumes stock once only after a matching payment fixture",async()=>{
    const o=await order(customerB); expect((await reserve(o.id,tokenB)).status).toBe(200);
    await expect(prisma.$transaction(tx=>consumePaidOrder(tx,o.id))).rejects.toThrow("Verified payment required");
    await prisma.$transaction(async tx=>{
      await tx.payment.create({data:{orderId:o.id,provider:"fixture",idempotencyKey:randomUUID(),amountMinor:o.totalMinor,status:"SUCCEEDED"}});
      expect(await consumePaidOrder(tx,o.id)).toBe(true);
    });
    expect(await prisma.$transaction(tx=>consumePaidOrder(tx,o.id))).toBe(false);
    expect(await stock()).toMatchObject({onHand:0,reserved:0});
  });
});

