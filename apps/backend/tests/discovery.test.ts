import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import { prisma } from "../src/config/database.js";
import { retrieveVector } from "../src/modules/discovery/retrieval.js";
import type { Actor } from "../src/modules/security/policy.js";

const vector = `[1,${Array(383).fill(0).join(",")}]`;
const actor = (role:Actor["role"],sellerId:string|null=null):Actor=>({id:randomUUID(),sessionId:randomUUID(),role,sellerId});
describe("Discovery database access",()=>{
  it("filters tenant scope, allowed roles, expired and revoked documents",async()=>{
    const suffix=randomUUID();
    const users:string[]=[]; const sellers:string[]=[]; const docs:string[]=[];
    try {
      for(let i=0;i<2;i++){
        const u=await prisma.user.create({data:{email:`discovery-${i}-${suffix}@example.test`,passwordHash:"fixture",name:"Fixture",role:"SELLER"}});users.push(u.id);
        const s=await prisma.seller.create({data:{userId:u.id,storeName:"Fixture",slug:`discovery-${i}-${suffix}`,status:"APPROVED"}});sellers.push(s.id);
      }
      async function add(scope:"PUBLIC"|"SELLER"|"INTERNAL",sellerId:string|null,roles:Actor["role"][],revokedAt:Date|null=null,retentionUntil:Date|null=null){
        const d=await prisma.knowledgeDocument.create({data:{scope,sellerId,allowedRoles:roles,sourceRef:`fixture:${suffix}:${docs.length}`,title:"Fixture",revokedAt,retentionUntil}});docs.push(d.id);
        await prisma.$executeRaw`INSERT INTO "KnowledgeChunk" (id,"documentId",position,content,"embeddingVersion",embedding) VALUES (${randomUUID()},${d.id},0,${d.sourceRef},'hash-token-384-v1',${vector}::vector)`;
        return d.sourceRef;
      }
      const a=await add("SELLER",sellers[0],["SELLER"]), b=await add("SELLER",sellers[1],["SELLER"]), pub=await add("PUBLIC",null,["CUSTOMER","SELLER"]);
      const revoked=await add("PUBLIC",null,["CUSTOMER","SELLER"],new Date());
      const expired=await add("PUBLIC",null,["CUSTOMER","SELLER"],null,new Date(Date.now()-60000));
      const internal=await add("INTERNAL",null,["ADMIN"]);
      const own=(await retrieveVector(actor("SELLER",sellers[0]),vector,100)).map(x=>x.source_ref);
      expect(own).toContain(a);expect(own).toContain(pub);
      for(const excluded of [b,revoked,expired,internal])expect(own).not.toContain(excluded);
      const customer=(await retrieveVector(actor("CUSTOMER"),vector,100)).map(x=>x.source_ref);
      expect(customer).toContain(pub);expect(customer).not.toContain(a);expect(customer).not.toContain(b);
    } finally {
      await prisma.knowledgeDocument.deleteMany({where:{id:{in:docs}}});
      await prisma.seller.deleteMany({where:{id:{in:sellers}}});
      await prisma.user.deleteMany({where:{id:{in:users}}});
      await prisma.$disconnect();
    }
  });
});
