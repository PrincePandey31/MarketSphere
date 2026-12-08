import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import Operations from '../src/operations';
import type {Role,Session} from '../src/api';

afterEach(()=>{cleanup();vi.unstubAllGlobals()});
function setup(role:Role){
 const session:Session={user:{id:'user',name:'Demo',email:'demo@example.invalid',role},accessToken:'token',refreshToken:'refresh'};
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 render(<QueryClientProvider client={client}><Operations session={session} categories={[]} act={async(fn)=>{await fn()}} busy={false} refresh={vi.fn()}/></QueryClientProvider>);
}
const response=(data:unknown,status=200)=>({ok:status<400,status,json:async()=>status<400?{success:true,data}:{success:false,error:'Application not found'}});
for(const role of ['CUSTOMER','SELLER'] as const){
 it(`shows the application form for ${role} without a profile`,async()=>{
  let applied=false;
  const fetch=vi.fn(async(url:string,init:RequestInit)=>{
   if(url.endsWith('/catalog/seller/application'))return applied?response({id:'s',storeName:'Demo Store',status:'PENDING'}):response(null,404);
   if(url.endsWith('/catalog/seller/applications')&&init.method==='POST'){applied=true;return response({id:'s',storeName:'Demo Store',status:'PENDING'},201)}
   throw new Error('Unexpected API call: '+url);
  });
  vi.stubGlobal('fetch',fetch);setup(role);
  fireEvent.change(await screen.findByLabelText('Store name'),{target:{value:'Demo Store'}});
  fireEvent.click(screen.getByRole('button',{name:'Submit seller application'}));
  expect(await screen.findByText('PENDING')).toBeTruthy();
  expect(fetch.mock.calls.some(([url,init])=>url.endsWith('/catalog/seller/applications')&&init.body===JSON.stringify({storeName:'Demo Store',slug:'demo-store'}))).toBe(true);
  expect(screen.queryByText('Create product')).toBeNull();
 });
}
it('allows administrators to approve a pending application from the website',async()=>{
 let pending=true;
 const fetch=vi.fn(async(url:string,init:RequestInit)=>{
  if(url.includes('/catalog/admin/applications?'))return response({items:pending?[{id:'s',storeName:'Demo Store',status:'PENDING'}]:[],page:1,limit:100});
  if(url.endsWith('/catalog/admin/applications/s/approve')&&init.method==='POST'){pending=false;return response({id:'s',status:'APPROVED'})}
  if(url.endsWith('/security/admin/summary'))return response({users:1,sellers:1,orders:0});
  throw new Error('Unexpected API call: '+url);
 });
 vi.stubGlobal('fetch',fetch);setup('ADMIN');
 fireEvent.click(await screen.findByRole('button',{name:'Approve seller'}));
 await waitFor(()=>expect(screen.getByText('No pending seller applications.')).toBeTruthy());
 expect(fetch.mock.calls.some(([url,init])=>url.endsWith('/approve')&&init.method==='POST')).toBe(true);
});
