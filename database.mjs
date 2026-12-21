import {DatabaseSync} from 'node:sqlite';
import {AsyncLocalStorage} from 'node:async_hooks';

export async function openDatabase(){
 if(!process.env.DATABASE_URL){
  if(process.env.NODE_ENV==='production')throw Error('DATABASE_URL required in production');
  const db=new DatabaseSync(process.env.DB_PATH||new URL('./green.db',import.meta.url).pathname);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
  let queue=Promise.resolve();
  const serialize=fn=>{const p=queue.then(fn);queue=p.catch(()=>{});return p;};
  return {exec:s=>db.exec(s),run:(s,...a)=>db.prepare(s).run(...a),get:(s,...a)=>db.prepare(s).get(...a),all:(s,...a)=>db.prepare(s).all(...a),serialize,tx:async fn=>{db.exec('BEGIN IMMEDIATE');try{const r=await fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}};
 }
 const {default:pg}=await import('pg');
 const {Pool,types}=pg;
 // Existing API uses JS numbers; inputs are bounded. Reject unsafe bigint values.
 types.setTypeParser(20,v=>{const n=Number(v);if(!Number.isSafeInteger(n))throw Error('Unsafe integer');return n;});
 types.setTypeParser(1700,v=>{const n=Number(v);if(!Number.isFinite(n))throw Error('Unsafe numeric');return n;});
 const pool=new Pool({connectionString:process.env.DATABASE_URL,max:5,connectionTimeoutMillis:10000});
 pool.on('error',e=>console.error('Database connection error',e.code));
 const ctx=new AsyncLocalStorage();
 const query=(s,a=[])=>{let i=0;return (ctx.getStore()||pool).query(s.replace(/\?/g,()=>'$'+(++i)),a);};
 const aliases={createdat:'createdAt',batchid:'batchId',supplierid:'supplierId',wastekg:'wasteKg',wastecost:'wasteCost',usedkg:'usedKg',receivedkg:'receivedKg',recordeddays:'recordedDays',costdays:'costDays',costeur:'costEUR',factorid:'factorId',quantitykg:'quantityKg',remainingkg:'remainingKg'};
 const normalize=r=>r&&Object.fromEntries(Object.entries(r).map(([k,v])=>[aliases[k]||k,v]));
 const exec=s=>query(s.replace(/PRAGMA[^;]*;/g,'').replace(/\bINTEGER\b/g,'BIGINT').replace(/\bREAL\b/g,'DOUBLE PRECISION'));
 const tx=async fn=>{const client=await pool.connect();try{await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(84291053)');const r=await ctx.run(client,fn);await client.query('COMMIT');return r;}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}};
 return {exec,run:(s,...a)=>query(s,a),get:async(s,...a)=>normalize((await query(s,a)).rows[0]),all:async(s,...a)=>(await query(s,a)).rows.map(normalize),serialize:fn=>fn(),tx};
}
