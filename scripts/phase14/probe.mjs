const origin = (process.argv[2] || 'http://localhost:8090').replace(/\/$/, '');
const cases = [['/','text/html',200],['/health','application/json',200],['/ready','application/json',200],['/api/v1/catalog/products','application/json',200],['/api/v1/commerce/cart','application/json',401],['/reference/openapi.json','application/json',200]];
let failed=0;
for(const [path,type,status] of cases){
  try{
    const res=await fetch(origin+path,{signal:AbortSignal.timeout(15000)});
    const good=res.status===status && (res.headers.get('content-type')||'').includes(type);
    console.log(`${good?'PASS':'FAIL'} ${path} ${res.status} expected ${status}`);
    if(!good)failed++;
  }catch(error){console.log(`FAIL ${path}: ${error.message}`);failed++;}
}
process.exitCode=failed?1:0;
