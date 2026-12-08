import { createHash } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { InventoryError } from '../inventory/engine.js';

type Tx = Prisma.TransactionClient;
export const searchInput = z.object({query:z.string().trim().min(2).max(120),quantity:z.number().int().min(1).max(100).default(1)}).strict();
export const startInput = searchInput.extend({requestKey:z.string().uuid()}).strict();
export const selectInput = z.object({skuId:z.string().uuid()}).strict();
export const approvalInput = z.object({approve:z.literal(true)}).strict();
const candidate = z.object({skuId:z.string().uuid(),name:z.string(),code:z.string(),priceMinor:z.number().int().nonnegative(),currency:z.literal('INR')});
const proposal = candidate.extend({quantity:z.number().int().min(1).max(100),previousQuantity:z.number().int().min(0).max(100)});
const options={timeout:15000,maxWait:5000};
const scope={active:true,currency:'INR',product:{active:true,seller:{status:'APPROVED' as const,user:{active:true}}}};
async function lock(tx:Tx,userId:string){
  const rows=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "User" WHERE id=${userId} AND active AND role='CUSTOMER' FOR UPDATE`;
  if(!rows.length)throw new InventoryError(403,'Customer account required');
}
async function owned(tx:Tx,userId:string,id:string){
  const row=await tx.shoppingWorkflow.findFirst({where:{id,userId}});
  if(!row)throw new InventoryError(404,'Workflow not found');
  return row;
}
function fresh(row:{expiresAt:Date}){if(row.expiresAt<=new Date())throw new InventoryError(409,'Workflow expired; start again');}
async function audit(tx:Tx,userId:string,id:string,action:string){await tx.auditLog.create({data:{actorId:userId,entity:'ShoppingWorkflow',entityId:id,action}});}
export async function searchCatalog(input:z.infer<typeof searchInput>,db:Tx=prisma){
  const words=input.query.split(/\s+/).filter(w=>w.length>1).slice(0,8);
  if(!words.length)return [];
  const rows=await db.sKU.findMany({where:{...scope,product:{...scope.product,OR:words.flatMap(w=>[{name:{contains:w,mode:'insensitive' as const}},{description:{contains:w,mode:'insensitive' as const}}])}},select:{id:true,code:true,priceMinor:true,product:{select:{name:true}},inventories:{select:{onHand:true,reserved:true}}},orderBy:[{priceMinor:'asc'},{id:'asc'}],take:30});
  return rows.filter(r=>r.inventories.some(i=>i.onHand-i.reserved>=input.quantity)).slice(0,5).map(r=>({skuId:r.id,name:r.product.name,code:r.code,priceMinor:r.priceMinor,currency:'INR' as const}));
}
export async function start(userId:string,input:z.infer<typeof startInput>){
  const hash=createHash('sha256').update(JSON.stringify([input.query,input.quantity])).digest('hex');
  return prisma.$transaction(async tx=>{
    await lock(tx,userId);
    const previous=await tx.shoppingWorkflow.findUnique({where:{userId_requestKey:{userId,requestKey:input.requestKey}}});
    if(previous){if(previous.requestHash!==hash)throw new InventoryError(409,'Request key already used');return previous;}
    const candidates=await searchCatalog(input,tx);
    const row=await tx.shoppingWorkflow.create({data:{userId,requestKey:input.requestKey,requestHash:hash,state:candidates.length?'SEARCHED':'NO_MATCH',quantity:input.quantity,candidates,expiresAt:new Date(Date.now()+15*60000)}});
    await audit(tx,userId,row.id,'AGENT_SEARCHED');return row;
  },options);
}
export function getWorkflow(userId:string,id:string){return owned(prisma,userId,id);}
export async function choose(userId:string,id:string,skuId:string){return prisma.$transaction(async tx=>{
  await lock(tx,userId);const row=await owned(tx,userId,id);fresh(row);
  if(row.state==='AWAITING_APPROVAL'&&proposal.parse(row.proposal).skuId===skuId)return row;
  if(row.state!=='SEARCHED')throw new InventoryError(409,'Workflow cannot accept a selection');
  const selected=z.array(candidate).parse(row.candidates).find(c=>c.skuId===skuId);
  if(!selected)throw new InventoryError(400,'Select a returned candidate');
  const current=await tx.cartItem.findFirst({where:{skuId,cart:{userId}},select:{quantity:true}});
  const p={...selected,quantity:row.quantity,previousQuantity:current?.quantity??0};
  const result=await tx.shoppingWorkflow.update({where:{id},data:{state:'AWAITING_APPROVAL',proposal:p}});
  await audit(tx,userId,id,'AGENT_PROPOSED');return result;
},options);}
export async function approve(userId:string,id:string){return prisma.$transaction(async tx=>{
  await lock(tx,userId);const row=await owned(tx,userId,id);
  if(row.state==='COMPLETED')return row;
  fresh(row);if(row.state!=='AWAITING_APPROVAL')throw new InventoryError(409,'No proposal awaiting approval');
  const p=proposal.parse(row.proposal);
  const sku=await tx.sKU.findFirst({where:{id:p.skuId,...scope},select:{priceMinor:true,product:{select:{name:true}},inventories:{select:{onHand:true,reserved:true}}}});
  if(!sku||sku.priceMinor!==p.priceMinor||sku.product.name!==p.name||!sku.inventories.some(i=>i.onHand-i.reserved>=p.quantity))throw new InventoryError(409,'Product or stock changed; start again');
  const cart=await tx.cart.upsert({where:{userId},create:{userId},update:{}});
  const current=await tx.cartItem.findUnique({where:{cartId_skuId:{cartId:cart.id,skuId:p.skuId}}});
  if((current?.quantity??0)!==p.previousQuantity)throw new InventoryError(409,'Cart changed; start again');
  if(!current&&await tx.cartItem.count({where:{cartId:cart.id}})>=100)throw new InventoryError(409,'Cart item limit reached');
  await tx.cartItem.upsert({where:{cartId_skuId:{cartId:cart.id,skuId:p.skuId}},create:{cartId:cart.id,skuId:p.skuId,quantity:p.quantity},update:{quantity:p.quantity}});
  const result=await tx.shoppingWorkflow.update({where:{id},data:{state:'COMPLETED'}});
  await audit(tx,userId,id,'AGENT_APPROVED_AND_EXECUTED');return result;
},options);}
export async function cancel(userId:string,id:string){return prisma.$transaction(async tx=>{
  await lock(tx,userId);const row=await owned(tx,userId,id);
  if(row.state==='CANCELLED')return row;
  if(!['SEARCHED','AWAITING_APPROVAL','NO_MATCH'].includes(row.state))throw new InventoryError(409,'Workflow cannot be cancelled');
  const result=await tx.shoppingWorkflow.update({where:{id},data:{state:'CANCELLED'}});await audit(tx,userId,id,'AGENT_CANCELLED');return result;
},options);}
