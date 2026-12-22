import {randomUUID,createHash} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {parse} from 'csv-parse/sync';
import {providerAdapters,syncProvider} from './utility-adapters.mjs';
import {esgPdf} from './esg-pdf.mjs';
const MAX_PDF=1024*1024;
const days=(a,b)=>(Date.parse(b)-Date.parse(a))/86400000+1;
const sum=(a,key)=>a.reduce((s,r)=>s+r[key],0);
const median=a=>{const v=[...a].sort((x,y)=>x-y),i=Math.floor(v.length/2);return v.length%2?v[i]:(v[i-1]+v[i])/2;};
let activePdf=0;
async function extractPdf(bytes){
 if(activePdf>=2)throw Error("Busy");activePdf++;
 try{
 return await new Promise((resolve,reject)=>{
  const w=new Worker(new URL('./invoice-pdf-worker.mjs',import.meta.url),{workerData:bytes,resourceLimits:{maxOldGenerationSizeMb:128}});
  const timer=setTimeout(()=>{w.terminate();reject(Error('PDF timeout'));},10000);
  const done=(fn,v)=>{clearTimeout(timer);w.terminate();fn(v);};
  w.once('message',r=>r.error?done(reject,Error(r.error)):done(resolve,r));
  w.once('error',e=>done(reject,e));w.once('exit',code=>{if(code)done(reject,Error('PDF processing failed'));});
 });
 }finally{activePdf--;}
}
export async function utilities({db,run,get,all,tx,fail,str,body,json,dateValid,esgReport}){
 await db.exec(`
 CREATE TABLE IF NOT EXISTS utility_providers(id TEXT PRIMARY KEY,tenant TEXT NOT NULL REFERENCES tenants(id),name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('energy','water')),adapter TEXT NOT NULL CHECK(adapter IN ('manual','kesco','hidroregjioni')),UNIQUE(tenant,id),UNIQUE(tenant,name,kind));
 CREATE TABLE IF NOT EXISTS utility_meters(id TEXT PRIMARY KEY,tenant TEXT NOT NULL REFERENCES tenants(id),provider_id TEXT NOT NULL,label TEXT NOT NULL,serial TEXT NOT NULL,location TEXT NOT NULL,UNIQUE(tenant,id),UNIQUE(tenant,provider_id,serial),FOREIGN KEY(tenant,provider_id) REFERENCES utility_providers(tenant,id));
 CREATE TABLE IF NOT EXISTS meter_consumption(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,meter_id TEXT NOT NULL,day TEXT NOT NULL,amount REAL NOT NULL CHECK(amount>=0),actor TEXT NOT NULL REFERENCES users(id),UNIQUE(tenant,meter_id,day),FOREIGN KEY(tenant,meter_id) REFERENCES utility_meters(tenant,id));
 CREATE TABLE IF NOT EXISTS invoice_pdf_drafts(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,meter_id TEXT NOT NULL,digest TEXT NOT NULL,pages INTEGER NOT NULL,created_at TEXT NOT NULL,actor TEXT NOT NULL REFERENCES users(id),UNIQUE(tenant,meter_id,id),UNIQUE(tenant,meter_id,digest),FOREIGN KEY(tenant,meter_id) REFERENCES utility_meters(tenant,id));
 CREATE TABLE IF NOT EXISTS utility_invoices(id TEXT PRIMARY KEY,tenant TEXT NOT NULL,meter_id TEXT NOT NULL,invoice_number TEXT NOT NULL,period_start TEXT NOT NULL,period_end TEXT NOT NULL,consumption REAL NOT NULL CHECK(consumption>=0),total_cents INTEGER NOT NULL CHECK(total_cents>=0),source TEXT NOT NULL CHECK(source IN ('manual','csv','pdf')),draft_id TEXT,actor TEXT NOT NULL REFERENCES users(id),created_at TEXT NOT NULL,UNIQUE(tenant,meter_id,invoice_number),UNIQUE(tenant,meter_id,draft_id),FOREIGN KEY(tenant,meter_id) REFERENCES utility_meters(tenant,id),FOREIGN KEY(tenant,meter_id,draft_id) REFERENCES invoice_pdf_drafts(tenant,meter_id,id));
 CREATE INDEX IF NOT EXISTS utility_invoices_period ON utility_invoices(tenant,meter_id,period_start,period_end);
 `);
 const admin=u=>{if(u.role!=='admin')fail(403,'Pa autorizim');};
 const date=v=>{if(!dateValid(v))fail(400,'Datë e pavlefshme');return v;};
 const number=(v,max=1e9)=>{if(!['number','string'].includes(typeof v)||String(v).trim()===''||!Number.isFinite(Number(v))||Number(v)<0||Number(v)>max)fail(400,'Vlerë numerike e pavlefshme');return Number(v);};
 const meter=async(t,id)=>{const m=await get('SELECT m.*,p.kind,p.name provider_name FROM utility_meters m JOIN utility_providers p ON p.tenant=m.tenant AND p.id=m.provider_id WHERE m.tenant=? AND m.id=?',t,str(id));if(!m)fail(404,'Matësi nuk ekziston');return m;};
 const unit=k=>k==='energy'?'kWh':'m3';
 const range=req=>{const q=new URL(req.url,'http://localhost').searchParams,a=date(q.get('from')),b=date(q.get('to'));if(a>b||days(a,b)>366)fail(400,'Periudha: maksimumi 366 ditë');return [a,b,q];};
 async function insertInvoice(t,u,m,b,source,draft=null){
  const a=date(b.period_start),z=date(b.period_end);if(a>z||days(a,z)>366)fail(400,'Periudhë fature e pavlefshme');
  if(b.unit!==unit(m.kind))fail(400,'Njësia nuk përputhet me matësin');
  const ref=str(b.invoice_number),q=number(b.consumption),cost=number(b.total_eur,1e7),cents=Math.round(cost*100);
  if(Math.abs(cost*100-cents)>0.00001)fail(400,'Kosto me maksimum 2 decimale');
  if(await get('SELECT id FROM utility_invoices WHERE tenant=? AND meter_id=? AND period_start<=? AND period_end>=?',t,m.id,z,a))fail(409,'Periudha mbivendoset me faturë ekzistuese');
  if(draft&&!(await get('SELECT id FROM invoice_pdf_drafts WHERE tenant=? AND meter_id=? AND id=?',t,m.id,draft)))fail(404,'Drafti nuk ekziston');
  const id=randomUUID();await run('INSERT INTO utility_invoices VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',id,t,m.id,ref,a,z,q,cents,source,draft,u.id,new Date().toISOString());return id;
 }
 async function analytics(t,from,to,filter){
  const meters=filter?[await meter(t,filter)]:await all('SELECT m.*,p.kind,p.name provider_name FROM utility_meters m JOIN utility_providers p ON p.tenant=m.tenant AND p.id=m.provider_id WHERE m.tenant=? ORDER BY m.label LIMIT 201',t);
  if(meters.length>200)fail(400,'Zgjidh një matës për raportin');
  const results=[];
  for(const m of meters){
   const start=new Date(Date.parse(from)-30*86400000).toISOString().slice(0,10);
   const reads=await all('SELECT day,amount FROM meter_consumption WHERE tenant=? AND meter_id=? AND day BETWEEN ? AND ? ORDER BY day',t,m.id,start,to);
   const actual=reads.filter(r=>r.day>=from),anomalies=[];
   for(const r of actual){
    const prior=reads.filter(x=>x.day<r.day&&days(x.day,r.day)<=31).map(x=>x.amount);
    if(prior.length<7)continue;const baseline=median(prior);
    if(baseline===0?r.amount>0:Math.abs(r.amount-baseline)/baseline>=.5)anomalies.push({day:r.day,amount:r.amount,baseline,direction:r.amount>baseline?'high':'low',sample_days:prior.length});
   }
   const invoices=await all('SELECT invoice_number,period_start,period_end,consumption,total_cents FROM utility_invoices WHERE tenant=? AND meter_id=? AND period_start>=? AND period_end<=? ORDER BY period_start',t,m.id,from,to);
   const excluded=await get('SELECT COUNT(*) n FROM utility_invoices WHERE tenant=? AND meter_id=? AND period_start<=? AND period_end>=? AND (period_start<? OR period_end>?)',t,m.id,to,from,from,to);
   const history=await all('SELECT period_start,period_end,total_cents FROM utility_invoices WHERE tenant=? AND meter_id=? AND period_end<=? ORDER BY period_end DESC LIMIT 3',t,m.id,to);
   const coverage=history.reduce((s,r)=>s+days(r.period_start,r.period_end),0);
   const forecast=history.length>=2?Math.round(sum(history,'total_cents')/coverage*30)/100:null;
   results.push({id:m.id,label:m.label,kind:m.kind,unit:unit(m.kind),recordedDays:actual.length,expectedDays:days(from,to),measuredConsumption:actual.length?sum(actual,'amount'):null,daily:actual,anomalies,invoiceCount:invoices.length,invoiceDays:invoices.reduce((s,r)=>s+days(r.period_start,r.period_end),0),excludedPartialInvoices:excluded.n,invoicedConsumption:invoices.length?sum(invoices,'consumption'):null,invoicedCostEUR:invoices.length?sum(invoices,'total_cents')/100:null,forecast30DayEUR:forecast,forecastInvoiceCount:history.length,forecastHistoricalDays:coverage});
  }
  return {from,to,meters:results,limitations:['Meter consumption is a daily interval value, not a cumulative register. Water meters use m3; legacy aggregate water uses L.','Meter readings, invoice totals and legacy aggregate readings are independent datasets; never added together.','Only invoices fully inside the selected period contribute to billed totals; partial overlaps are excluded.','Anomalies are screening flags, at least 7 prior observations in 30 days and >=50% deviation from median (any positive reading after zero median).','Forecast is a 30-day extrapolation from up to 3 completed invoices, at least 2 required; not a tariff or guarantee.']};
 }
 return async(req,res,u,p,m)=>{
  const t=u.tenant,q=new URL(req.url,'http://localhost').searchParams;
  if(p==='/api/utility/adapters'&&m==='GET')return json(res,200,providerAdapters);
  if(p==='/api/utility/sync'&&m==='POST'){admin(u);const b=await body(req);return json(res,200,await syncProvider(b.adapter,b.operation));}
  if(p==='/api/utility/providers'&&m==='GET')return json(res,200,await all('SELECT id,name,kind,adapter FROM utility_providers WHERE tenant=? ORDER BY name',t));
  if(p==='/api/utility/providers'&&m==='POST'){admin(u);const b=await body(req),id=randomUUID();if(!['energy','water'].includes(b.kind)||!providerAdapters.some(a=>a.key===b.adapter&&(a.kind==='any'||a.kind===b.kind)))fail(400,'Furnizues i pavlefshëm');await run('INSERT INTO utility_providers VALUES(?,?,?,?,?)',id,t,str(b.name),b.kind,b.adapter);return json(res,201,{id});}
  if(p==='/api/utility/meters'&&m==='GET')return json(res,200,(await all('SELECT m.id,m.label,m.serial,m.location,m.provider_id,p.kind,p.name provider_name FROM utility_meters m JOIN utility_providers p ON p.tenant=m.tenant AND p.id=m.provider_id WHERE m.tenant=? ORDER BY m.label',t)).map(m=>({...m,unit:unit(m.kind)})));
  if(p==='/api/utility/meters'&&m==='POST'){admin(u);const b=await body(req),id=randomUUID(),provider=str(b.provider_id);if(!await get('SELECT id FROM utility_providers WHERE tenant=? AND id=?',t,provider))fail(404,'Furnizuesi nuk ekziston');await run('INSERT INTO utility_meters VALUES(?,?,?,?,?,?)',id,t,provider,str(b.label),str(b.serial),str(b.location));return json(res,201,{id});}
  if(p==='/api/utility/meters'&&m==='PATCH'){admin(u);const b=await body(req),mt=await meter(t,b.meter_id);await run('UPDATE utility_meters SET label=?,location=? WHERE tenant=? AND id=?',str(b.label),str(b.location),t,mt.id);return json(res,200,{ok:true});}
  if(p==='/api/utility/readings'&&m==='POST'){admin(u);const b=await body(req),mt=await meter(t,b.meter_id);if(b.unit!==unit(mt.kind))fail(400,'Njësi e pavlefshme');const id=randomUUID();await run('INSERT INTO meter_consumption VALUES(?,?,?,?,?,?)',id,t,mt.id,date(b.day),number(b.amount),u.id);return json(res,201,{id});}
  if(p==='/api/utility/invoices'&&m==='GET'){const mt=await meter(t,q.get('meter_id'));return json(res,200,await all('SELECT id,invoice_number,period_start,period_end,consumption,total_cents,source FROM utility_invoices WHERE tenant=? AND meter_id=? ORDER BY period_end DESC LIMIT 200',t,mt.id));}
  if(p==='/api/utility/invoices'&&m==='POST'){admin(u);const b=await body(req),mt=await meter(t,b.meter_id);const draft=b.draft_id?str(b.draft_id):null;const id=await tx(()=>insertInvoice(t,u,mt,b,draft?'pdf':'manual',draft));return json(res,201,{id});}
  if(p==='/api/utility/invoices/csv'&&m==='POST'){
   admin(u);const b=await body(req,150000),mt=await meter(t,b.meter_id);if(typeof b.csv!=='string'||b.csv.length>100000)fail(400,'CSV i pavlefshëm');
   let rows;try{rows=parse(b.csv,{bom:true,columns:headers=>{if(headers.join(',')!=='invoice_number,period_start,period_end,consumption,unit,total_eur')throw Error('header');return headers;},skip_empty_lines:true,trim:true,max_record_size:2048});}catch{fail(400,'CSV: invoice_number,period_start,period_end,consumption,unit,total_eur');}
   if(!rows.length||rows.length>200)fail(400,'CSV: 1 deri 200 fatura');
   const ids=await tx(async()=>{const ids=[];for(const row of rows)ids.push(await insertInvoice(t,u,mt,row,'csv'));return ids;});return json(res,201,{count:ids.length,ids});
  }
  if(p==='/api/utility/invoices/pdf-preview'&&m==='POST'){
   admin(u);const b=await body(req,1450000),mt=await meter(t,b.meter_id);
   if(typeof b.pdf_base64!=='string'||b.pdf_base64.length>Math.ceil(MAX_PDF/3)*4||b.pdf_base64.length%4!==0||/[^A-Za-z0-9+/=]/.test(b.pdf_base64)||/=/.test(b.pdf_base64.slice(0,-2)))fail(400,'PDF i pavlefshëm');
   const bytes=Buffer.from(b.pdf_base64,'base64');if(bytes.toString('base64')!==b.pdf_base64||bytes.length>MAX_PDF||!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))fail(400,'PDF maksimumi 1 MiB');
   const digest=createHash('sha256').update(bytes).digest('hex');
   let extracted;try{extracted=await extractPdf(bytes);}catch{fail(422,'PDF nuk mund të lexohet. PDF me tekst deri 10 faqe; skanimet kërkojnë OCR jashtë sistemit.');}
   const id=await tx(async()=>{const old=await get('SELECT id FROM invoice_pdf_drafts WHERE tenant=? AND meter_id=? AND digest=?',t,mt.id,digest);if(old)return old.id;const id=randomUUID();await run('INSERT INTO invoice_pdf_drafts VALUES(?,?,?,?,?,?,?)',id,t,mt.id,digest,extracted.pages,new Date().toISOString(),u.id);return id;});
   return json(res,200,{draft_id:id,text:extracted.text,pages:extracted.pages,requires_review:true});
  }
  if(p==='/api/utility/analytics'&&m==='GET'){const [a,b]=range(req);return json(res,200,await analytics(t,a,b,q.get('meter_id')));}
  if(p==='/api/esg.pdf'&&m==='GET'){const [a,b]=range(req),report=await esgReport(t,a,b),tenant=await get('SELECT name FROM tenants WHERE id=?',t);report.utility=await analytics(t,a,b,null);const pdf=await esgPdf(report,tenant.name);res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="green-cloud-esg.pdf"','Cache-Control':'no-store','Content-Length':pdf.length});res.end(pdf);return;}
  return false;
 };
}
