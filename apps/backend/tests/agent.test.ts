import "dotenv/config";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeEach, afterEach, afterAll, describe, it, expect } from "vitest";
import { app } from "../src/app.js";
import { prisma } from "../src/config/database.js";
const base="/api/v1/agent";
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
  const product=await prisma.product.create({data:{sellerId,categoryId,name:`Agent ${categoryId}`,description:"Synthetic",slug:randomUUID(),active:true}});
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
  await prisma.shoppingWorkflow.deleteMany({where:{userId:{in:users}}});
  await prisma.cart.deleteMany({where:{userId:{in:users}}});
  if(inventoryId)await prisma.stockMovement.deleteMany({where:{inventoryId}});
  if(sellerId){await prisma.inventory.deleteMany({where:{sellerId}});await prisma.warehouse.deleteMany({where:{sellerId}});await prisma.sKU.deleteMany({where:{sellerId}});await prisma.product.deleteMany({where:{sellerId}});await prisma.seller.deleteMany({where:{id:sellerId}});}
  if(categoryId)await prisma.category.deleteMany({where:{id:categoryId}});
  if(discountId)await prisma.discount.deleteMany({where:{id:discountId}});
  await prisma.auditLog.deleteMany({where:{actorId:{in:users}}});await prisma.user.deleteMany({where:{id:{in:users}}});users=[];
},30000);
afterAll(async()=>{await prisma.$disconnect();});
const post=(path:string,body:unknown,token=a.token)=>request(app).post(`${base}${path}`).set('Authorization',bearer(token)).send(body);
const startAgent=(key=randomUUID())=>post('/workflows',{query:categoryId,quantity:1,requestKey:key});
async function workflow(){const r=await startAgent();expect(r.status).toBe(200);expect(r.body.data.state).toBe('SEARCHED');return r.body.data.id as string;}
async function selected(){const id=await workflow();const r=await post(`/workflows/${id}/select`,{skuId});expect(r.status).toBe(200);expect(r.body.data.state).toBe('AWAITING_APPROVAL');return id;}
const cartItem=()=>prisma.cartItem.findFirst({where:{skuId,cart:{userId:a.id}}});
describe('Shopping agent',()=>{
 it('does not change the cart before approval',async()=>{await selected();expect(await cartItem()).toBeNull();});
 it('executes once under concurrent approval',async()=>{const id=await selected();const results=await Promise.all([post(`/workflows/${id}/approve`,{approve:true}),post(`/workflows/${id}/approve`,{approve:true})]);expect(results.map(r=>r.status)).toEqual([200,200]);expect((await cartItem())?.quantity).toBe(1);expect(await prisma.auditLog.count({where:{entityId:id,action:'AGENT_APPROVED_AND_EXECUTED'}})).toBe(1);});
 it('rejects another customer and admin',async()=>{const id=await selected();expect((await post(`/workflows/${id}/approve`,{approve:true},b.token)).status).toBe(404);expect((await post(`/workflows/${id}/approve`,{approve:true},admin.token)).status).toBe(403);});
 it('requires explicit approval and a valid selection',async()=>{const id=await workflow();expect((await post(`/workflows/${id}/select`,{skuId:randomUUID()})).status).toBe(400);expect((await post(`/workflows/${id}/approve`,{approve:true})).status).toBe(409);await post(`/workflows/${id}/select`,{skuId});expect((await post(`/workflows/${id}/approve`,{approve:false})).status).toBe(400);expect(await cartItem()).toBeNull();});
 it('rejects stale prices and expired proposals',async()=>{const id=await selected();await prisma.sKU.update({where:{id:skuId},data:{priceMinor:12000}});expect((await post(`/workflows/${id}/approve`,{approve:true})).status).toBe(409);await prisma.shoppingWorkflow.update({where:{id},data:{expiresAt:new Date(0)}});expect((await post(`/workflows/${id}/approve`,{approve:true})).status).toBe(409);expect(await cartItem()).toBeNull();});
 it('supports replay and cancellation',async()=>{const key=randomUUID();const first=await startAgent(key);const second=await startAgent(key);expect(first.body.data.id).toBe(second.body.data.id);const id=first.body.data.id;expect((await post(`/workflows/${id}/cancel`,{})).body.data.state).toBe('CANCELLED');expect((await post(`/workflows/${id}/approve`,{approve:true})).status).toBe(409);});
 it('rejects stale cart changes',async()=>{const id=await selected();await request(app).put(`/api/v1/commerce/cart/items/${skuId}`).set('Authorization',bearer(a.token)).send({quantity:2});expect((await post(`/workflows/${id}/approve`,{approve:true})).status).toBe(409);expect((await cartItem())?.quantity).toBe(2);});
 it('exposes read-only tools and denies arbitrary calls',async()=>{const list=await post('/mcp',{jsonrpc:'2.0',id:1,method:'tools/list'});expect(list.body.result.tools.map((t:{name:string})=>t.name)).toEqual(['search_catalog','get_my_cart']);const r=await post('/mcp',{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'search_catalog',arguments:{query:categoryId}}});expect(JSON.parse(r.body.result.content[0].text)[0].skuId).toBe(skuId);const bad=await post('/mcp',{jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'execute_sql',arguments:{sql:'SELECT 1'}}});expect(bad.body.error.code).toBe(-32602);});
});
