import PDFDocument from 'pdfkit';
export async function esgPdf(report,tenantName){
 const doc=new PDFDocument({size:'A4',margin:48,info:{Title:'Binisoft Green Cloud - ESG operational report',Author:'Binisoft Green Cloud'}});
 const parts=[];const finalized=new Promise((resolve,reject)=>{doc.on('data',p=>parts.push(p));doc.on('end',()=>resolve(Buffer.concat(parts)));doc.on('error',reject);});
 const fmt=v=>v==null?'Not recorded':Number(v).toLocaleString('en-US',{maximumFractionDigits:3});
 const heading=t=>{doc.moveDown(.7).font('Helvetica-Bold').fontSize(13).fillColor('#176747').text(t);doc.moveDown(.3).font('Helvetica').fontSize(10).fillColor('#16332b');};
 const row=(name,val)=>doc.text(name+': '+val,{lineGap:3});
 doc.font('Helvetica-Bold').fontSize(22).fillColor('#103c30').text('ESG operational report');
 doc.font('Helvetica').fontSize(11).fillColor('#16332b').text(tenantName).text(report.from+' to '+report.to).text('Generated: '+report.generatedAt);
 heading('Environmental - existing aggregate readings');
 for(const r of report.resources)row(r.kind,fmt(r.total)+' '+r.unit+'; recorded '+r.recordedDays+'/'+r.expectedDays+' days; cost EUR '+fmt(r.costEUR)+' ('+r.costDays+' days)');
 row('Food waste (recorded)',fmt(report.foodWaste.recordedKg)+' kg / EUR '+fmt(report.foodWaste.recordedCostEUR));
 for(const r of report.foodWaste.byReason)row(r.reason,fmt(r.kg)+' kg');
 for(const r of report.recycling)row('Recycling - '+r.material,fmt(r.kg)+' kg');
 row('Electricity CO2e estimate',fmt(report.carbon.estimatedRecordedEmissions)+' kgCO2e; coverage '+report.carbon.factorDays+'/'+report.carbon.expectedDays+' days');
 for(const f of report.carbon.factors)row('Factor '+f.effective,fmt(f.factor)+' kgCO2e/kWh, '+f.source);
 heading('Social evidence');for(const r of report.social)row(r.day+' '+r.topic,r.details+' | '+r.evidence);if(!report.social.length)doc.text('No evidence recorded.');
 heading('Governance evidence');for(const r of report.governance)row(r.day+' '+r.topic,r.details+' | '+r.evidence);if(!report.governance.length)doc.text('No evidence recorded.');
 heading('Meter readings and invoices (separate datasets)');
 for(const m of report.utility.meters){row(m.label+' ('+m.unit+')','recorded meter consumption '+fmt(m.measuredConsumption)+'; '+m.recordedDays+' days; invoiced consumption '+fmt(m.invoicedConsumption)+'; invoiced EUR '+fmt(m.invoicedCostEUR)+'; forecast 30 days EUR '+fmt(m.forecast30DayEUR)+'; anomaly flags '+m.anomalies.length);for(const a of m.anomalies)row(a.day,fmt(a.amount)+' '+m.unit+'; median '+fmt(a.baseline));}
 heading('Limitations');for(const l of [...report.limitations,...report.utility.limitations])doc.text('- '+l,{lineGap:2});
 doc.end();return finalized;
}
