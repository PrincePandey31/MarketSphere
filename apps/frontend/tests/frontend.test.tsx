import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {api,subtotal,addressSchema,discountSchema,slug,type Product,type Cart} from '../src/api';
import {ProductCard,Status} from '../src/ui';
afterEach(()=>{cleanup();vi.unstubAllGlobals()});
const product:Product={id:'p',name:'Headphones',description:'Wireless audio',slug:'headphones',skus:[{id:'s',code:'HP',priceMinor:149900,active:true}]};
describe('Storefront',()=>{
 it('opens details for a real catalog record',()=>{const open=vi.fn();render(<ProductCard product={product} onOpen={open}/>);fireEvent.click(screen.getByRole('button',{name:'View Headphones'}));expect(open).toHaveBeenCalledOnce();expect(screen.getByText('Headphones')).toBeTruthy()});
 it('renders a safe error and empty state',()=>{const v=render(<Status loading={false} error={new Error('Unavailable')}>Private content</Status>);expect(screen.getByRole('alert').textContent).toBe('Unavailable');expect(screen.queryByText('Private content')).toBeNull();v.rerender(<Status loading={false} error={null} empty>Private content</Status>);expect(screen.getByText('Nothing here yet.')).toBeTruthy()});
 it('calculates subtotal in minor units',()=>{const cart:Cart={items:[{skuId:'s',quantity:2,sku:{...product.skus[0],product:{name:product.name}}}]};expect(subtotal(cart)).toBe(299800)});
 it('validates Indian PIN codes and discounts',()=>{expect(addressSchema.safeParse({name:'Demo',line1:'Demo street',city:'Indore',state:'MP',postalCode:'123',country:'IN'}).success).toBe(false);expect(discountSchema.parse('save10')).toBe('SAVE10');expect(discountSchema.safeParse('A'.repeat(41)).success).toBe(false);expect(slug('Demo Store')).toBe('demo-store')});
 it('sends bearer authorization and typed JSON',async()=>{const fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>({success:true,data:{id:'x'}})});vi.stubGlobal('fetch',fetch);await expect(api('/commerce/cart/items/s','token','PUT',{quantity:2})).resolves.toEqual({id:'x'});expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer token');expect(fetch.mock.calls[0][1].body).toBe('{"quantity":2}')});
 it('surfaces backend rejection without inventing success',async()=>{vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false,status:403,json:async()=>({success:false,error:'Forbidden'})}));await expect(api('/security/admin/summary','token')).rejects.toMatchObject({status:403,message:'Forbidden'})});
});
