import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { authenticate, allowRoles, getActor, fail, wrap } from "../security/auth.js";
import { retrieve, reindex, visible } from "./retrieval.js";
import { callDiscovery, DiscoveryUnavailable } from "./service.js";

const router = Router();
const search = z.object({ query: z.string().trim().min(1).max(300), limit: z.number().int().min(1).max(5).default(5) }).strict();
router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
router.use(authenticate);
router.use(rateLimit({windowMs:60000, limit:60, standardHeaders:"draft-7", legacyHeaders:false}));
router.post("/index/:productId", allowRoles("ADMIN", "SELLER"), wrap(async (req,res) => {
  const id = z.string().uuid().safeParse(req.params.productId);
  if (!id.success) return fail(res,400,"Invalid product ID");
  const actor = getActor(res);
  const result = await reindex(actor, id.data);
  if (!result) return fail(res,404,"Product unavailable for indexing");
  return res.json({success:true,data:result});
}));
router.post("/search", wrap(async (req,res) => {
  const input = search.safeParse(req.body);
  if (!input.success) return fail(res,400,"Invalid search details");
  const evidence = await retrieve(getActor(res),input.data.query,input.data.limit);
  return res.json({success:true,data:{sources:evidence}});
}));
router.post("/answer", wrap(async (req,res) => {
  const input = search.safeParse(req.body);
  if (!input.success) return fail(res,400,"Invalid search details");
  const evidence = await retrieve(getActor(res),input.data.query,input.data.limit);
  const answer = await callDiscovery("answer",{query:input.data.query,evidence:evidence.map(({source_ref,title,text,scope})=>({source_ref,title,text,scope}))});
  return res.json({success:true,data:answer});
}));
router.get("/recommendations", allowRoles("CUSTOMER"), wrap(async (_req,res) => {
  const actor = getActor(res);
  const products = await prisma.product.findMany({where:visible,orderBy:[{createdAt:"desc"},{id:"asc"}],take:200,select:{id:true,name:true,category:{select:{name:true}},_count:{select:{reviews:true}}}});
  const history = await prisma.orderItem.findMany({where:{order:{customerId:actor.id,status:{in:["PAID","PROCESSING","SHIPPED","DELIVERED"]}}},take:100,orderBy:{id:"asc"},select:{sku:{select:{product:{select:{category:{select:{name:true}}}}}}}});
  const candidates = products.map(p=>({id:p.id,name:p.name,category:p.category.name,popularity:p._count.reviews}));
  const events = history.map(h=>({category:h.sku.product.category.name,kind:"purchase"}));
  let data;
  try { data = await callDiscovery("recommend",{candidates,history:events,limit:5}); }
  catch { data = {strategy:"service_unavailable",items:candidates.sort((a,b)=>b.popularity-a.popularity||a.id.localeCompare(b.id)).slice(0,5).map(p=>({...p,reason:"popularity_fallback"}))}; }
  return res.json({success:true,data});
}));
router.use((error:unknown,_req:import("express").Request,res:import("express").Response,next:import("express").NextFunction)=>{
  if(error instanceof DiscoveryUnavailable) { fail(res,503,"Discovery service unavailable; use the regular catalog"); return; }
  next(error);
});
export default router;
