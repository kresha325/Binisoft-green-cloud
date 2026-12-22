// No official API credentials, endpoints or integration contract have been supplied.
// These adapter contracts intentionally perform no network requests.
export const providerAdapters=Object.freeze([
 Object.freeze({key:'kesco',name:'KESCO',kind:'energy',status:'not_configured',capabilities:[]}),
 Object.freeze({key:'hidroregjioni',name:'Hidroregjioni',kind:'water',status:'not_configured',capabilities:[]}),
 Object.freeze({key:'manual',name:'Manual / file import',kind:'any',status:'manual_only',capabilities:['csv_import','pdf_review','manual_entry']})
]);
export async function syncProvider(key,operation){
 if(!['kesco','hidroregjioni'].includes(key)||!['invoices','readings'].includes(operation))throw Object.assign(Error('Unsupported adapter operation'),{status:400});
 throw Object.assign(Error('Official API integration is not configured; use manual import.'),{status:503});
}
