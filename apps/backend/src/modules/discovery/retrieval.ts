import { randomUUID } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../config/database.js";
import type { Actor } from "../security/policy.js";
import { embeddings } from "./service.js";

export const visible: Prisma.ProductWhereInput = {active:true,seller:{status:"APPROVED",user:{active:true}},skus:{some:{active:true}}};
const version = "hash-token-384-v1";
export type Evidence = {source_ref:string;title:string;text:string;scope:"PUBLIC"|"SELLER"|"INTERNAL";score:number};

export async function reindex(actor:Actor,id:string) {
  const privateScope = actor.role === "SELLER";
  if (actor.role !== "ADMIN" && (!privateScope || !actor.sellerId)) return null;
  const where:Prisma.ProductWhereInput = privateScope ? {id,sellerId:actor.sellerId!,seller:{status:"APPROVED",user:{active:true}}} : {id,...visible};
  const product = await prisma.product.findFirst({where,select:{id:true,sellerId:true,name:true,description:true,updatedAt:true}});
  if (!product) return null;
  const content = `${product.name}\n${product.description}`;
  const chunks = Array.from({length:Math.ceil(content.length/450)},(_,i)=>content.slice(i*450,i*450+500));
  const vectors = await embeddings(chunks);
  const sourceRef = `${privateScope?"ms9-seller-product":"ms9-public-product"}:${id}`;
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(hashtext(${sourceRef}))) q`;
    const current = await tx.product.findFirst({where,select:{updatedAt:true}});
    if (!current || current.updatedAt.getTime()!==product.updatedAt.getTime()) return null;
    const existing = await tx.knowledgeDocument.findFirst({where:{sourceRef}});
    if(existing && (existing.revokedAt || (existing.retentionUntil && existing.retentionUntil <= new Date()))) return null;
    const doc = existing ? await tx.knowledgeDocument.update({where:{id:existing.id},data:{title:product.name,version:{increment:1}}}) : await tx.knowledgeDocument.create({data:{sourceRef,title:product.name,scope:privateScope?"SELLER":"PUBLIC",sellerId:privateScope?product.sellerId:null,allowedRoles:privateScope?["SELLER"]:["CUSTOMER","SELLER","WAREHOUSE_OPERATOR","SUPPORT_AGENT","ADMIN"]}});
    await tx.knowledgeChunk.deleteMany({where:{documentId:doc.id}});
    for(let i=0;i<chunks.length;i++) await tx.$executeRaw`INSERT INTO "KnowledgeChunk" (id,"documentId",position,content,"embeddingVersion",embedding) VALUES (${randomUUID()},${doc.id},${i},${chunks[i]},${version},${vectors[i]}::vector)`;
    return {sourceRef,chunks:chunks.length,version:doc.version};
  });
}

export async function retrieve(actor:Actor,query:string,limit:number):Promise<Evidence[]> {
  const [embedding] = await embeddings([query]);
  return retrieveVector(actor,embedding,limit);
}

export async function retrieveVector(actor:Actor,embedding:string,limit:number):Promise<Evidence[]> {
  return prisma.$queryRaw<Evidence[]>`
    SELECT d."sourceRef" AS source_ref,d.title,c.content AS text,d.scope::text AS scope,
           (1 - (c.embedding <=> ${embedding}::vector))::float8 AS score
    FROM "KnowledgeChunk" c JOIN "KnowledgeDocument" d ON d.id=c."documentId"
    WHERE c.embedding IS NOT NULL AND c."embeddingVersion"=${version}
      AND d."revokedAt" IS NULL AND (d."retentionUntil" IS NULL OR d."retentionUntil">now())
      AND ${actor.role}::"Role" = ANY(d."allowedRoles")
      AND (d.scope='PUBLIC' OR (d.scope='SELLER' AND ${actor.role}='SELLER' AND d."sellerId"=${actor.sellerId})
           OR (d.scope='INTERNAL' AND ${actor.role} IN ('ADMIN','SUPPORT_AGENT')))
      AND (d."sourceRef" NOT LIKE 'ms9-public-product:%' OR EXISTS (
         SELECT 1 FROM "Product" p JOIN "Seller" s ON s.id=p."sellerId" JOIN "User" u ON u.id=s."userId"
         WHERE p.id=split_part(d."sourceRef",':',2) AND p.active AND s.status='APPROVED' AND u.active
         AND p."updatedAt"<=d."updatedAt" AND EXISTS(SELECT 1 FROM "SKU" k WHERE k."productId"=p.id AND k.active)))
      AND (d."sourceRef" NOT LIKE 'ms9-seller-product:%' OR EXISTS (
         SELECT 1 FROM "Product" p JOIN "Seller" s ON s.id=p."sellerId" JOIN "User" u ON u.id=s."userId"
         WHERE p.id=split_part(d."sourceRef",':',2) AND p."sellerId"=d."sellerId" AND s.status='APPROVED' AND u.active AND p."updatedAt"<=d."updatedAt"))
      AND (c.embedding <=> ${embedding}::vector) < 0.9
    ORDER BY c.embedding <=> ${embedding}::vector, c.id LIMIT ${limit}`;
}
