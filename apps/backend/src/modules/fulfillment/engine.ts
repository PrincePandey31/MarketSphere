import { createHash, randomUUID } from "node:crypto";
import { prisma } from "../../config/database.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { consumePaidOrder, InventoryError } from "../inventory/engine.js";
import type { Actor } from "../security/policy.js";

type Tx = Prisma.TransactionClient;
const provider = "sandbox";
const options = { timeout: 20000, maxWait: 5000 };
const conflict = (message: string): never => { throw new InventoryError(409, message); };
const missing = (): never => { throw new InventoryError(404, "Resource not found"); };
const hash = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const windowMs = 14 * 86400000;
export type Event = { eventId: string; type: "payment.succeeded" | "payment.failed" | "shipping.shipped" | "shipping.delivered"; orderId: string; reference: string; amountMinor?: number; currency?: string };
async function lockOrder(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<{id:string}[]>`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
  if (!rows.length) missing();
  return tx.order.findUniqueOrThrow({where:{id},include:{items:{orderBy:{id:"asc"}},payments:true,shipments:true}});
}
async function audit(tx: Tx, actorId: string|null, action: string, entity: string, entityId: string) {
  await tx.auditLog.create({data:{actorId,action,entity,entityId}});
}
export function allocations(items: {id:string;lineTotalMinor:number}[], subtotal: number, total: number) {
  if (subtotal <= 0 || total <= 0 || total > subtotal || items.reduce((s,i)=>s+i.lineTotalMinor,0)!==subtotal) conflict("Unsupported order totals");
  let cumulative = 0n, previous = 0n;
  const result = new Map<string,number>();
  for (const item of [...items].sort((a,b)=>a.id.localeCompare(b.id))) {
    cumulative += BigInt(item.lineTotalMinor);
    const next = cumulative * BigInt(total) / BigInt(subtotal);
    result.set(item.id,Number(next-previous)); previous=next;
  }
  return result;
}
export const startPayment = (actor: Actor, orderId: string) => prisma.$transaction(async tx=>{
  const order=await lockOrder(tx,orderId);
  if(order.customerId!==actor.id) missing();
  const existing=order.payments.find(p=>p.provider===provider);
  if(existing) return existing;
  if(order.status!=="PENDING_PAYMENT" || order.payments.length || order.totalMinor<=0 || order.currency!=="INR") conflict("Order cannot be paid");
  const reservations=await tx.reservation.findMany({where:{orderItem:{orderId},status:"ACTIVE",expiresAt:{gt:new Date()}}});
  if(!order.items.length || !order.items.every(i=>reservations.some(r=>r.orderItemId===i.id && r.quantity===i.quantity))) conflict("Active reservations required");
  const row=await tx.payment.create({data:{orderId,provider,providerRef:`pay_${randomUUID()}`,idempotencyKey:hash("payment",orderId),amountMinor:order.totalMinor,currency:order.currency}});
  await audit(tx,actor.id,"PAYMENT_STARTED","Payment",row.id);return row;
},options);
export const handleEvent = (event: Event,payloadHash: string) => prisma.$transaction(async tx=>{
  // Serialize all events for an order before touching payment or inventory rows.
  const order=await lockOrder(tx,event.orderId);
  const previous=await tx.webhookEvent.findUnique({where:{provider_eventId:{provider,eventId:event.eventId}}});
  if(previous){if(previous.payloadHash!==payloadHash) conflict("Event ID reused with different payload");return {replayed:true};}
  await tx.webhookEvent.create({data:{provider,eventId:event.eventId,eventType:event.type,payloadHash}});
  if(event.type.startsWith("payment.")){
    const p=order.payments.find(p=>p.provider===provider && p.providerRef===event.reference);
    if(!p || p.amountMinor!==event.amountMinor || p.currency!==event.currency || p.amountMinor!==order.totalMinor) conflict("Payment reference or amount mismatch");
    if(event.type==="payment.succeeded"){
      if(p!.status==="PENDING"){
        if(order.status!=="PENDING_PAYMENT" || order.shippingMinor!==0) conflict("Order cannot be captured");
        await tx.payment.update({where:{id:p!.id},data:{status:"SUCCEEDED"}});
        await consumePaidOrder(tx,order.id);
        const net=allocations(order.items,order.subtotalMinor,order.totalMinor);
        for(const item of order.items){
          const seller=await tx.seller.findUniqueOrThrow({where:{id:item.sellerId}});
          const amountMinor=Math.floor(net.get(item.id)!*seller.commissionBps/10000);
          await tx.commission.create({data:{orderItemId:item.id,sellerId:item.sellerId,rateBps:seller.commissionBps,amountMinor}});
        }
        await audit(tx,null,"PAYMENT_CAPTURED","Payment",p!.id);
      }else if(p!.status!=="SUCCEEDED" && p!.status!=="REFUNDED") conflict("Payment is terminal");
    }else if(p!.status==="PENDING"){
      await tx.payment.update({where:{id:p!.id},data:{status:"FAILED"}});
      await audit(tx,null,"PAYMENT_FAILED","Payment",p!.id);
    }else if(p!.status!=="FAILED") conflict("Payment is terminal");
  }else{
    const shipment=order.shipments.find(s=>s.provider===provider && s.trackingNumber===event.reference);
    if(!shipment) conflict("Unknown shipment reference");
    const target=event.type==="shipping.shipped"?"SHIPPED":"DELIVERED";
    const prior=target==="SHIPPED"?"PROCESSING":"SHIPPED";
    if(order.status!==target && !(target==="SHIPPED" && order.status==="DELIVERED")){
      if(order.status!==prior || shipment!.status!==prior) conflict("Invalid shipping transition");
      await tx.shipment.update({where:{id:shipment!.id},data:{status:target}});
      await tx.order.update({where:{id:order.id},data:{status:target}});
      await audit(tx,null,`ORDER_${target}`,"Order",order.id);
    }
  }
  await tx.webhookEvent.update({where:{provider_eventId:{provider,eventId:event.eventId}},data:{processedAt:new Date()}});
  return {replayed:false};
},options);
export const createShipment = (actor: Actor, id:string) => prisma.$transaction(async tx=>{
  const order=await lockOrder(tx,id);
  const existing=order.shipments.find(s=>s.provider===provider);
  if(existing)return existing;
  if(order.status!=="PAID" || order.shipments.length) conflict("Paid order required");
  const row=await tx.shipment.create({data:{orderId:id,provider,trackingNumber:`ship_${randomUUID()}`,status:"PROCESSING"}});
  await tx.order.update({where:{id},data:{status:"PROCESSING"}});
  await audit(tx,actor.id,"SHIPMENT_CREATED","Shipment",row.id);return row;
},options);
export const requestReturn = (actor: Actor, itemId:string, reason:string) => prisma.$transaction(async tx=>{
  const item=await tx.orderItem.findUnique({where:{id:itemId}});if(!item)return missing();
  const order=await lockOrder(tx,item.orderId);if(order.customerId!==actor.id)missing();
  const previous=await tx.returnRequest.findFirst({where:{orderItemId:itemId}});if(previous)return previous;
  if(order.status!=="DELIVERED" || Date.now()-order.updatedAt.getTime()>=windowMs) conflict("Return window closed");
  const row=await tx.returnRequest.create({data:{orderItemId:itemId,quantity:item.quantity,reason}});
  await audit(tx,actor.id,"RETURN_REQUESTED","ReturnRequest",row.id);return row;
},options);
async function returnContext(tx:Tx,id:string){
  const initial=await tx.returnRequest.findUnique({where:{id},include:{orderItem:true}});if(!initial)return missing();
  const order=await lockOrder(tx,initial.orderItem.orderId);
  const row=await tx.returnRequest.findUniqueOrThrow({where:{id},include:{orderItem:true}});
  return {row,order};
}
export const transitionReturn = (actor:Actor,id:string,target:"APPROVED"|"REJECTED"|"RECEIVED") => prisma.$transaction(async tx=>{
  const {row}=await returnContext(tx,id);if(row.status===target)return row;
  if((target==="RECEIVED" && row.status!=="APPROVED") || (target!=="RECEIVED" && row.status!=="REQUESTED")) conflict("Invalid return transition");
  // Returned goods remain quarantined; no automatic increase in sellable inventory.
  const result=await tx.returnRequest.update({where:{id},data:{status:target}});
  await audit(tx,actor.id,`RETURN_${target}`,"ReturnRequest",id);return result;
},options);
export const refundReturn = (actor:Actor,id:string) => prisma.$transaction(async tx=>{
  const {row,order}=await returnContext(tx,id);
  const previous=await tx.refund.findUnique({where:{idempotencyKey:hash("refund",id)}});if(previous)return previous;
  if(row.status!=="RECEIVED" || row.quantity!==row.orderItem.quantity) conflict("Received full-line return required");
  const p=order.payments.find(p=>p.provider===provider && p.status==="SUCCEEDED");if(!p)return conflict("Captured payment required");
  const commission=await tx.commission.findUnique({where:{orderItemId:row.orderItemId}});if(!commission || commission.settlementId)conflict("Settlement reconciliation required");
  const amountMinor=allocations(order.items,order.subtotalMinor,order.totalMinor).get(row.orderItemId)!;
  const total=(await tx.refund.aggregate({where:{paymentId:p.id,status:"SUCCEEDED"},_sum:{amountMinor:true}}))._sum.amountMinor??0;
  if(amountMinor<=0 || total+amountMinor>p.amountMinor)conflict("Invalid refundable amount");
  const refund=await tx.refund.create({data:{paymentId:p.id,returnId:id,amountMinor,idempotencyKey:hash("refund",id),providerRef:`refund_${randomUUID()}`,status:"SUCCEEDED"}});
  await tx.returnRequest.update({where:{id},data:{status:"REFUNDED"}});
  if(total+amountMinor===p.amountMinor)await tx.payment.update({where:{id:p.id},data:{status:"REFUNDED"}});
  await audit(tx,actor.id,"SANDBOX_REFUND_COMPLETED","Refund",refund.id);return refund;
},options);
export const createSettlement = (actor:Actor,orderId:string,sellerId:string) => prisma.$transaction(async tx=>{
  const order=await lockOrder(tx,orderId);
  const commissions=await tx.commission.findMany({where:{sellerId,orderItem:{orderId}},include:{orderItem:{include:{returns:true}}}});
  if(!commissions.length)return missing();
  const eligible=commissions.filter(c=>!c.orderItem.returns.some(r=>r.status==="REFUNDED"));
  if(eligible.length && eligible.every(c=>c.settlementId && c.settlementId===eligible[0].settlementId))return tx.settlement.findUniqueOrThrow({where:{id:eligible[0].settlementId!}});
  if(order.status!=="DELIVERED" || Date.now()-order.updatedAt.getTime()<windowMs || !eligible.length || eligible.some(c=>c.settlementId || c.orderItem.returns.some(r=>r.status!=="REJECTED")))conflict("Order not eligible for settlement");
  const net=allocations(order.items,order.subtotalMinor,order.totalMinor);
  const amountMinor=eligible.reduce((sum,c)=>sum+net.get(c.orderItemId)!-c.amountMinor,0);
  const row=await tx.settlement.create({data:{sellerId,amountMinor,currency:order.currency,periodStart:order.createdAt,periodEnd:new Date(),status:"PENDING"}});
  await tx.commission.updateMany({where:{id:{in:eligible.map(c=>c.id)}},data:{settlementId:row.id}});
  await audit(tx,actor.id,"SETTLEMENT_CREATED","Settlement",row.id);return row;
},options);
