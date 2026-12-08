import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { authenticate, allowRoles, getActor, fail, wrap } from '../security/auth.js';
import { prisma } from '../../config/database.js';
import { InventoryError } from '../inventory/engine.js';
import { searchInput,startInput,selectInput,approvalInput,searchCatalog,start,choose,approve,cancel,getWorkflow } from './engine.js';
const router=Router();
const uuid=z.string().uuid();
function parse<T>(schema:z.ZodType<T>,input:unknown):T{const r=schema.safeParse(input);if(!r.success)throw new InventoryError(400,'Invalid workflow request');return r.data;}
const ok=(res:Response,data:unknown)=>res.json({success:true,data});
const endpoint=(fn:(req:Request,res:Response)=>Promise<unknown>)=>wrap(async(req,res)=>{try{return await fn(req,res);}catch(e){if(e instanceof InventoryError)return fail(res,e.status,e.message);throw e;}});
router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.use(authenticate,allowRoles('CUSTOMER'));
router.use(rateLimit({windowMs:60000,limit:30,standardHeaders:'draft-7',legacyHeaders:false}));
router.use((_req,res,next)=>{if(process.env.MARKETSPHERE_AGENT_ENABLED==='0'){fail(res,503,'Shopping agent disabled; use the normal storefront');return;}next();});
router.post('/workflows',endpoint(async(req,res)=>ok(res,await start(getActor(res).id,parse(startInput,req.body)))));
router.get('/workflows/:id',endpoint(async(req,res)=>ok(res,await getWorkflow(getActor(res).id,parse(uuid,req.params.id)))));
router.post('/workflows/:id/select',endpoint(async(req,res)=>ok(res,await choose(getActor(res).id,parse(uuid,req.params.id),parse(selectInput,req.body).skuId))));
router.post('/workflows/:id/approve',endpoint(async(req,res)=>{parse(approvalInput,req.body);return ok(res,await approve(getActor(res).id,parse(uuid,req.params.id)));}));
router.post('/workflows/:id/cancel',endpoint(async(req,res)=>ok(res,await cancel(getActor(res).id,parse(uuid,req.params.id)))));
export const toolManifest=[{name:'search_catalog',description:'Search published products with available stock. Read only.',inputSchema:{type:'object',properties:{query:{type:'string',minLength:2,maxLength:120},quantity:{type:'integer',minimum:1,maximum:100,default:1}},required:['query'],additionalProperties:false},annotations:{readOnlyHint:true}},{name:'get_my_cart',description:'Read your own cart quantities.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true}}];
// Stateless JSON-RPC subset; no external action tools are exposed.
router.get('/mcp',(_req,res)=>{res.status(405).end();});
router.post('/mcp',endpoint(async(req,res)=>{
  const origin=req.get('origin');if(origin&&origin!==process.env.FRONTEND_URL)return fail(res,403,'Origin not allowed');
  const parsed=z.object({jsonrpc:z.literal('2.0'),id:z.union([z.string(),z.number()]).optional(),method:z.string(),params:z.unknown().optional()}).strict().safeParse(req.body);
  if(!parsed.success)return res.status(400).json({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid request'}});
  const {id,method,params}=parsed.data;
  if(method==='notifications/initialized'&&id===undefined)return res.status(202).end();
  if(id===undefined)return res.status(400).json({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Request ID required'}});
  const reply=(result:unknown)=>res.json({jsonrpc:'2.0',id,result});
  const error=(code:number,message:string)=>res.json({jsonrpc:'2.0',id,error:{code,message}});
  if(method==='initialize')return reply({protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'marketsphere-catalog',version:'1.0.0'}});
  if(method==='ping')return reply({});
  if(method==='tools/list')return reply({tools:toolManifest});
  if(method!=='tools/call')return error(-32601,'Method not supported');
  const cartCall=z.object({name:z.literal('get_my_cart'),arguments:z.object({}).strict().default({})}).strict().safeParse(params);
  if(cartCall.success){const items=await prisma.cartItem.findMany({where:{cart:{userId:getActor(res).id}},select:{skuId:true,quantity:true},take:100});return reply({content:[{type:'text',text:JSON.stringify(items)}],isError:false});}
  const call=z.object({name:z.literal('search_catalog'),arguments:searchInput}).strict().safeParse(params);
  if(!call.success)return error(-32602,'Invalid or unauthorized tool arguments');
  const rows=await searchCatalog(call.data.arguments);return reply({content:[{type:'text',text:JSON.stringify(rows)}],isError:false});
}));
export default router;
