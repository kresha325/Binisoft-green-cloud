// Additive schema; no existing records are modified.
import {randomUUID} from 'node:crypto';
export async function environment({db,run,get,all,fail,str,body,json,dateValid,impact,tx}){
await db.exec(`
CREATE TABLE IF NOT EXISTS resource_costs(tenant TEXT NOT NULL,kind TEXT NOT NULL,day TEXT NOT NULL,cost REAL NOT NULL CHECK(cost>=0),source TEXT NOT NULL,PRIMARY KEY(tenant,kind,day),FOREIGN KEY(tenant,kind,day) REFERENCES resource_readings(tenant,kind,day));
CREATE TABLE IF NOT EXISTS recycling(id TEXT PRIMARY KEY,tenant TEXT NOT NULL REFERENCES tenants(id),day TEXT NOT NULL,material TEXT NOT NULL,kg REAL NOT NULL CHECK(kg>0),destination TEXT NOT NULL,evidence TEXT NOT NULL,actor TEXT NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS carbon_factors(id TEXT PRIMARY KEY,tenant TEXT NOT NULL REFERENCES tenants(id),effective TEXT NOT NULL,factor REAL NOT NULL CHECK(factor>=0),source TEXT NOT NULL,UNIQUE(tenant,effective));
CREATE TABLE IF NOT EXISTS esg_evidence(id TEXT PRIMARY KEY,tenant TEXT NOT NULL REFERENCES tenants(id),day TEXT NOT NULL,pillar TEXT NOT NULL CHECK(pillar IN ('S','G')),topic TEXT NOT NULL,details TEXT NOT NULL,evidence TEXT NOT NULL,actor TEXT NOT NULL REFERENCES users(id));
CREATE INDEX IF NOT EXISTS recycling_period ON recycling(tenant,day);
CREATE INDEX IF NOT EXISTS esg_period ON esg_evidence(tenant,day);
`);
const num=(v,min=0,max=1e9)=>{if((typeof v!=='number'&&typeof v!=='string')||String(v).trim()===''||!Number.isFinite(Number(v))||Number(v)<min||Number(v)>max)fail(400,'Vlerë numerike e pavlefshme');return Number(v);};
const day=v=>{if(!dateValid(v))fail(400,'Datë e pavlefshme');return v;};
const admin=u=>{if(u.role!=='admin')fail(403,'Pa autorizim');};
const range=req=>{const q=new URL(req.url,'http://localhost').searchParams;const from=day(q.get('from')),to=day(q.get('to'));if(from>to)fail(400,'Periudhë e pavlefshme');return [from,to];};
const material=['paper','plastic','glass','metal','other_non_food'];
async function report(tenant,from,to){
 const base=(await impact(tenant,from,to));
 const resources=await Promise.all(['energy','water'].map(async kind=>{
  const r=(await get(`SELECT COUNT(*) recordedDays,SUM(r.amount) total,COUNT(c.day) costDays,SUM(c.cost) costEUR FROM resource_readings r LEFT JOIN resource_costs c ON c.tenant=r.tenant AND c.kind=r.kind AND c.day=r.day WHERE r.tenant=? AND r.kind=? AND r.day BETWEEN ? AND ?`,tenant,kind,from,to));
  return {kind,unit:kind==='energy'?'kWh':'L',...r,expectedDays:base.days,complete:r.recordedDays===base.days,costComplete:r.costDays===base.days};
 }));
 const energy=(await all(`SELECT r.day,r.amount,f.id factorId,f.factor,f.source,f.effective FROM resource_readings r LEFT JOIN carbon_factors f ON f.id=(SELECT f2.id FROM carbon_factors f2 WHERE f2.tenant=r.tenant AND f2.effective<=r.day ORDER BY f2.effective DESC LIMIT 1) WHERE r.tenant=? AND r.kind='energy' AND r.day BETWEEN ? AND ? ORDER BY r.day`,tenant,from,to));
 const covered=energy.filter(r=>r.factor!==null);
 const carbon={scope:'Scope 2 electricity only; user-supplied factors',unit:'kgCO2e',recordedDays:energy.length,factorDays:covered.length,expectedDays:base.days,complete:covered.length===base.days,estimatedRecordedEmissions:covered.length?covered.reduce((s,r)=>s+r.amount*r.factor,0):null,factors:[...new Map(covered.map(r=>[r.factorId,{factor:r.factor,source:r.source,effective:r.effective}])).values()]};
 const foodWaste=(await all(`SELECT e.reason,SUM(e.quantity)/1000.0 kg,SUM(e.quantity*b.cost)/100000.0 costEUR FROM events e JOIN batches b ON b.tenant=e.tenant AND b.id=e.batchId WHERE e.tenant=? AND e.type='waste' AND substr(e.date,1,10) BETWEEN ? AND ? GROUP BY e.reason ORDER BY kg DESC`,tenant,from,to));
 const recycling=(await all('SELECT material,COUNT(*) entries,SUM(kg) kg FROM recycling WHERE tenant=? AND day BETWEEN ? AND ? GROUP BY material',tenant,from,to));
 const evidence=(await all('SELECT day,pillar,topic,details,evidence FROM esg_evidence WHERE tenant=? AND day BETWEEN ? AND ? ORDER BY day',tenant,from,to));
 return {from,to,generatedAt:new Date().toISOString(),resources,foodWaste:{recordedKg:base.wasteKg,recordedCostEUR:base.wasteCost,byReason:foodWaste},recycling,carbon,social:evidence.filter(e=>e.pillar==='S'),governance:evidence.filter(e=>e.pillar==='G'),limitations:['Recorded values only; missing records do not prove zero consumption or waste.','Recycling excludes food waste; no diversion rate without total waste denominator.','Carbon is not a verified inventory and excludes Scope 1 and Scope 3.','ESG operational summary; not an assured or regulatory-compliant disclosure.']};
}
const route=async function route(req,res,u,p,m){
 const t=u.tenant;
 if(p==='/api/resource-costs'&&m==='POST'){admin(u);const b=await body(req),d=day(b.day);if(!['energy','water'].includes(b.kind))fail(400,'Resurs i pavlefshëm');if(!(await get('SELECT id FROM resource_readings WHERE tenant=? AND kind=? AND day=?',t,b.kind,d)))fail(404,'Matja nuk ekziston');(await run('INSERT INTO resource_costs VALUES(?,?,?,?,?)',t,b.kind,d,num(b.cost),str(b.source,250)));return json(res,201,{ok:true});}
 if(p==='/api/resource-details'&&m==='GET')return json(res,200,(await all('SELECT r.kind,r.day,r.amount,c.cost,c.source FROM resource_readings r LEFT JOIN resource_costs c ON c.tenant=r.tenant AND c.kind=r.kind AND c.day=r.day WHERE r.tenant=? ORDER BY r.day DESC',t)));
 if(p==='/api/recycling'&&m==='POST'){const b=await body(req);if(!material.includes(b.material))fail(400,'Material i pavlefshëm (jo ushqim)');const id=randomUUID();(await run('INSERT INTO recycling VALUES(?,?,?,?,?,?,?,?)',id,t,day(b.day),b.material,num(b.kg,0.001),str(b.destination),str(b.evidence,500),u.id));return json(res,201,{id});}
 if(p==='/api/recycling'&&m==='GET')return json(res,200,(await all('SELECT id,day,material,kg,destination,evidence FROM recycling WHERE tenant=? ORDER BY day DESC',t)));
 if(p==='/api/carbon-factors'&&m==='POST'){admin(u);const b=await body(req),id=randomUUID();(await run('INSERT INTO carbon_factors VALUES(?,?,?,?,?)',id,t,day(b.effective),num(b.factor,0,100),str(b.source,500)));return json(res,201,{id});}
 if(p==='/api/carbon-factors'&&m==='GET')return json(res,200,(await all('SELECT effective,factor,source FROM carbon_factors WHERE tenant=? ORDER BY effective DESC',t)));
 if(p==='/api/esg-evidence'&&m==='POST'){admin(u);const b=await body(req);if(!['S','G'].includes(b.pillar))fail(400,'Pillar i pavlefshëm');const id=randomUUID();(await run('INSERT INTO esg_evidence VALUES(?,?,?,?,?,?,?,?)',id,t,day(b.day),b.pillar,str(b.topic),str(b.details,1000),str(b.evidence,500),u.id));return json(res,201,{id});}
 if(p==='/api/esg'&&m==='GET'){const [from,to]=range(req);return json(res,200,await report(t,from,to));}
 if(p==='/api/trace-history'&&m==='GET'){
 const id=str(new URL(req.url,'http://localhost').searchParams.get('batchId'));const batch=(await get('SELECT id,product,supplier,lot,expiry,quantity/1000.0 quantityKg,remaining/1000.0 remainingKg,createdAt FROM batches WHERE tenant=? AND id=?',t,id));if(!batch)fail(404,'Loti nuk ekziston');
 return json(res,200,{batch,events:(await all('SELECT type,quantity/1000.0 kg,reason,date FROM events WHERE tenant=? AND batchId=? ORDER BY date,id',t,id))});
 }
 return false;
};
return {route,report};
}
