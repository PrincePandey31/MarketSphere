import { prisma } from "../../config/database.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { InventoryError, reserveInTransaction } from "../inventory/engine.js";

export type Address = { name: string; line1: string; city: string; state: string; postalCode: string; country: "IN" };
export type CheckoutInput = { idempotencyKey: string; shippingAddress: Address; discountCode?: string };
type Tx = Prisma.TransactionClient;
const options = { timeout: 20000, maxWait: 5000 };
const orderView = { items: { include: { reservations: { select: { id: true, quantity: true, status: true, expiresAt: true } } } }, discount: { select: { code: true } }, shipments: { select: { trackingNumber: true, status: true, provider: true } } } as const;
const skuScope = { active: true, product: { active: true, seller: { status: "APPROVED" as const, user: { active: true } } } };
const cartView = { items: { orderBy: { skuId: "asc" as const }, include: { sku: { select: { id: true, code: true, priceMinor: true, currency: true, active: true, product: { select: { id: true, name: true, active: true, seller: { select: { status: true, user: { select: { active: true } } } } } } } } } } } as const;
async function lockCustomer(tx: Tx, userId: string) {
  const rows = await tx.$queryRaw<{id:string}[]>`SELECT id FROM "User" WHERE id = ${userId} AND active = true AND role = 'CUSTOMER' FOR UPDATE`;
  if (!rows.length) throw new InventoryError(403, "Customer account required");
}
async function cart(tx: Tx, userId: string) {
  return tx.cart.upsert({ where: { userId }, create: { userId }, update: {}, include: cartView });
}
export const getCart = (userId: string) => prisma.$transaction(async tx => { await lockCustomer(tx,userId); return cart(tx,userId); },options);
export const setCartItem = (userId: string, skuId: string, quantity: number) => prisma.$transaction(async tx => {
  await lockCustomer(tx,userId);
  const current = await cart(tx,userId);
  if (!quantity) await tx.cartItem.deleteMany({where:{cartId:current.id,skuId}});
  else {
    if (!await tx.sKU.findFirst({where:{id:skuId,...skuScope}})) throw new InventoryError(404,"SKU not available");
    if (current.items.length >= 100 && !current.items.some(i=>i.skuId===skuId)) throw new InventoryError(409,"Cart item limit reached");
    await tx.cartItem.upsert({where:{cartId_skuId:{cartId:current.id,skuId}},create:{cartId:current.id,skuId,quantity},update:{quantity}});
  }
  return cart(tx,userId);
},options);
export const clearCart = (userId:string) => prisma.$transaction(async tx=>{
  await lockCustomer(tx,userId);
  const current=await cart(tx,userId);
  await tx.cartItem.deleteMany({where:{cartId:current.id}});
  return cart(tx,userId);
},options);
export async function checkout(userId:string,input:CheckoutInput) {
  return prisma.$transaction(async tx=>{
    await lockCustomer(tx,userId);
    const previous=await tx.order.findUnique({where:{customerId_idempotencyKey:{customerId:userId,idempotencyKey:input.idempotencyKey}},include:orderView});
    if(previous){
      const old=previous.shippingAddress as Record<string,unknown> | null;
      if(!old || Object.entries(input.shippingAddress).some(([k,v])=>old[k]!==v) || (previous.discount?.code ?? undefined)!==input.discountCode) throw new InventoryError(409,"Checkout key already used with different details");
      return {order:previous,replayed:true};
    }
    const current=await cart(tx,userId);
    if(!current.items.length || current.items.length>100) throw new InventoryError(409,"Cart is empty or exceeds item limit");
    const skus=await tx.sKU.findMany({where:{id:{in:current.items.map(i=>i.skuId)},...skuScope},include:{product:{select:{name:true}}}});
    const byId=new Map(skus.map(s=>[s.id,s]));
    const lines=current.items.map(i=>{
      const s=byId.get(i.skuId);
      if(!s || s.currency!=="INR" || i.quantity<1 || i.quantity>100) throw new InventoryError(409,"Cart contains unavailable items");
      const lineTotalMinor=s.priceMinor*i.quantity;
      return {skuId:s.id,sellerId:s.sellerId,productName:s.product.name,skuCode:s.code,quantity:i.quantity,unitPriceMinor:s.priceMinor,lineTotalMinor};
    });
    const subtotalMinor=lines.reduce((sum,i)=>sum+i.lineTotalMinor,0);
    if(!Number.isSafeInteger(subtotalMinor)||subtotalMinor<=0||subtotalMinor>2147483647) throw new InventoryError(409,"Invalid order total");
    let discountId:string|undefined,discountMinor=0;
    if(input.discountCode){
      const rows=await tx.$queryRaw<{id:string;percentBps:number}[]>`SELECT id, "percentBps" FROM "Discount" WHERE code = ${input.discountCode} AND active = true AND "startsAt" <= CURRENT_TIMESTAMP AND "endsAt" > CURRENT_TIMESTAMP AND ("maxUses" IS NULL OR "usedCount" < "maxUses") FOR UPDATE`;
      const d=rows[0];
      if(!d) throw new InventoryError(409,"Discount is unavailable");
      discountId=d.id; discountMinor=Math.floor(subtotalMinor*d.percentBps/10000);
      await tx.discount.update({where:{id:d.id},data:{usedCount:{increment:1}}});
    }
    const totalMinor=subtotalMinor-discountMinor;
    if(totalMinor<=0) throw new InventoryError(409,"Zero-total checkout is not supported");
    const created=await tx.order.create({data:{customerId:userId,subtotalMinor,discountMinor,totalMinor,discountId,shippingMinor:0,currency:"INR",shippingAddress:input.shippingAddress,idempotencyKey:input.idempotencyKey,items:{create:lines}}});
    await reserveInTransaction(tx,userId,created.id);
    await tx.cartItem.deleteMany({where:{cartId:current.id}});
    await tx.auditLog.create({data:{actorId:userId,action:"CHECKOUT_CREATED",entity:"Order",entityId:created.id}});
    return {order:await tx.order.findUniqueOrThrow({where:{id:created.id},include:orderView}),replayed:false};
  },options);
}
export const getOrders = (customerId:string,page:number,limit:number) => prisma.order.findMany({where:{customerId},include:orderView,orderBy:[{createdAt:"desc"},{id:"asc"}],skip:(page-1)*limit,take:limit});
export const getOrder = (customerId:string,id:string) => prisma.order.findFirst({where:{id,customerId},include:orderView});
