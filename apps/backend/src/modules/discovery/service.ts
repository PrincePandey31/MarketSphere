import { z } from "zod";

export class DiscoveryUnavailable extends Error {}

export async function callDiscovery(path: "embed" | "recommend" | "answer", payload: unknown): Promise<unknown> {
  const base = process.env.MARKETSPHERE_AI_URL || "http://127.0.0.1:8010";
  const key = process.env.MARKETSPHERE_SERVICE_KEY || "";
  if (key.length < 32) throw new DiscoveryUnavailable("Discovery service not configured");
  try {
  const response = await fetch(`${base.replace(/\/$/, "")}/v1/discovery/${path}`, {
    method:"POST", headers:{"Content-Type":"application/json","X-Service-Key":key},
    body:JSON.stringify(payload), signal:AbortSignal.timeout(9000), redirect:"error"
  });
  if (!response.ok) throw new DiscoveryUnavailable("Discovery service unavailable");
  const data: unknown = await response.json();
  if (path === "recommend") return recommendationSchema.parse(data);
  if (path === "answer") return answerSchema.parse(data);
  return data;
  } catch { throw new DiscoveryUnavailable("Discovery service unavailable"); }
}
const recommendationSchema = z.object({strategy:z.string(),items:z.array(z.object({id:z.string(),name:z.string(),category:z.string(),popularity:z.number().int().nonnegative(),reason:z.string()})).max(20)});
const answerSchema = z.object({answer:z.string().max(5000),sources:z.array(z.object({source_ref:z.string(),title:z.string(),text:z.string(),scope:z.enum(["PUBLIC","SELLER","INTERNAL"])})).max(3),mode:z.enum(["model_selected","deterministic_fallback"]),correlation_id:z.string(),prompt_version:z.string(),tokens:z.number().int().nonnegative()});
const embeddingSchema = z.object({version:z.literal("hash-token-384-v1"),vectors:z.array(z.array(z.number().finite()).length(384)).max(16)});
export async function embeddings(texts: string[]) {
  const result = embeddingSchema.parse(await callDiscovery("embed", {texts}));
  if(result.vectors.length!==texts.length) throw new DiscoveryUnavailable("Invalid embedding count");
  return result.vectors.map(v=>`[${v.join(",")}]`);
}
