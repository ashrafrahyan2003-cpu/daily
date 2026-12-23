// Run with node tests/memory-cache.mjs. No network or personal data needed.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const paths = new Map(), handlers = {};
const cache = {
  async match(key){return paths.get(key)?.clone()},
  async put(key,value){paths.set(key,value)},
  async keys(){return [...paths.keys()].map(url=>({url}))},
  async delete(request){paths.delete(request.url)}
};
let online = true, reads = 0;
runInNewContext(readFileSync(new URL('../sw.js',import.meta.url),'utf8'),{
  URL, location:new URL('https://daily.test/'),
  self:{addEventListener:(type,handler)=>handlers[type]=handler},
  caches:{open:async()=>cache},
  fetch:async req=>{
    assert.ok(online,'Unexpected request for an offline photo');
    reads++;
    return new Response(new URL(req.url).pathname);
  }
});
function load(url){
  let pending;
  handlers.fetch({request:new Request(url),respondWith:value=>pending=value});
  return pending;
}
const base='https://hbeniuwbbnxrhasfygns.supabase.co/storage/v1/object/sign/photos/';
await load(base+'second/example.jpg?token=other');
for(let i=0;i<61;i++)await load(base+'first/'+i+'.jpg?token=first');
assert.equal(paths.size,61);
assert.ok(!paths.has(base+'first/0.jpg'));
assert.ok(paths.has(base+'second/example.jpg'));
assert.ok([...paths.keys()].every(url=>!url.includes('token')));
online=false;
const hit=await load(base+'first/60.jpg?token=reissued');
assert.ok((await hit.text()).endsWith('/first/60.jpg'));
assert.equal(reads,62);
assert.equal(load('https://www.googleapis.com/drive/v3/files/123?alt=media'),undefined);
console.log('PASS per-account limit, eviction, offline reuse after URL renewal and Drive original exclusion');
