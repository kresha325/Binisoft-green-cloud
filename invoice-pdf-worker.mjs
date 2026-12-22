import {fileURLToPath} from 'node:url';
import {parentPort,workerData} from 'node:worker_threads';
try{
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=getDocument({data:new Uint8Array(workerData),isEvalSupported:false,useSystemFonts:false,disableFontFace:true,stopAtErrors:true,standardFontDataUrl:fileURLToPath(new URL('standard_fonts/',import.meta.resolve('pdfjs-dist/package.json')))});
 const doc=await task.promise;
 try{
  if(doc.numPages>10)throw Error('Page limit');
  let text='';
  for(let n=1;n<=doc.numPages;n++){
   const page=await doc.getPage(n),content=await page.getTextContent();
   text+=content.items.map(i=>i.str??'').join(' ')+'\n';
   if(text.length>30000)throw Error('Text limit');
   page.cleanup();
  }
  if(!text.trim())throw Error('No text layer');
  parentPort.postMessage({text,pages:doc.numPages});
 }finally{await task.destroy();}
}catch{parentPort.postMessage({error:'PDF nuk mund të lexohet. Përdor PDF me tekst (jo skanim), deri 10 faqe, ose CSV.'});}
