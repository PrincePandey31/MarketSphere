import {z} from 'zod';
export const base=(process.env.NEXT_PUBLIC_API_URL||'http://localhost:5010/api/v1').replace(/\/$/,'');
export type Role='CUSTOMER'|'SELLER'|'ADMIN'|'WAREHOUSE_OPERATOR'|'SUPPORT_AGENT';
export type User={id:string;name:string;email:string;role:Role};
export type Session={user:User;accessToken:string;refreshToken:string};
export type SKU={id:string;code:string;priceMinor:number;active:boolean;attributes?:Record<string,string>};
export type Product={id:string;name:string;description:string;slug:string;active?:boolean;category?:{id:string;name:string};seller?:{storeName:string};skus:SKU[]};
export type Category={id:string;name:string;slug:string};
export type Page<T>={items:T[];page:number;limit:number};
export type Cart={items:{skuId:string;quantity:number;sku:SKU&{product:{name:string}}}[]};
export type Order={id:string;status:string;totalMinor:number;createdAt:string;items:{id:string;productName:string;quantity:number;unitPriceMinor:number}[];shipments?:{trackingNumber:string;status:string;provider:string}[]};
export type Inventory={id:string;skuId:string;warehouseId:string;onHand:number;reserved:number;available:number};
export type Warehouse={id:string;name:string;code:string};
export type Application={id:string;storeName:string;status:string};
export type Answer={answer:string;mode:string;sources:{source_ref:string;title:string;text:string}[];correlation_id:string};
export class ApiError extends Error {constructor(public status:number,message:string){super(message)}}
export async function api<T>(path:string,token?:string,method='GET',body?:unknown,signal?:AbortSignal):Promise<T>{
 const response=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',signal});
 const data=await response.json().catch(()=>null);
 if(!response.ok||!data?.success)throw new ApiError(response.status,data?.error||'Service unavailable. Please try again.');
 return data.data as T;
}
export const money=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n/100);
export const subtotal=(cart:Cart)=>cart.items.reduce((sum,i)=>sum+i.quantity*i.sku.priceMinor,0);
export const addressSchema=z.object({name:z.string().trim().min(2).max(100),line1:z.string().trim().min(5).max(200),city:z.string().trim().min(2).max(80),state:z.string().trim().min(2).max(80),postalCode:z.string().regex(/^\d{6}$/),country:z.literal('IN')});
export const discountSchema=z.string().trim().regex(/^[a-zA-Z0-9_-]{3,40}$/).transform(v=>v.toUpperCase());
export const slug=(s:string)=>s.toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
