/* Load as a classic script before the posting form's handler.
 * Exact wiring (replace the old submit handler; do not add a second one):
 * <div id="posting-preflight" role="status" aria-live="polite"></div>
 * <script src="/api/studio/posting/preflight-ui.js"></script>
 * form.onsubmit = async event => {
 *   event.preventDefault();
 *   try {
 *     await PostingPreflightUI.beforeSubmit({
 *       container:document.getElementById('posting-preflight'),
 *       button:form.querySelector('[type=submit]'),
 *       input:{mode:'api',platform,jobId:job.id,at:savedPublishAt||null},
 *       submit:()=>existingConfirmedSubmit()
 *     });
 *   } catch(error) { showExistingError(error.message); }
 * };
 * For Buffer use {mode:'buffer',jobId:job.id,at:savedPublishAt||null}.
 * Call preview with the same options when destination/time changes.
 * This preview reserves nothing; the server/worker must recheck before writes.
 */
(function(root){
  'use strict';
  const endpoint='/api/studio/posting/preflight';
  const pending=new WeakSet();
  const generations=new WeakMap();
  function render(container,report){
    const doc=container.ownerDocument;
    const line=text=>{const p=doc.createElement('p');p.textContent=text;container.appendChild(p);};
    container.replaceChildren();
    line(report.allowed?'No known local posting blocker.':'Posting is on hold.');
    if(report.error)line(report.error);
    if(report.slot)line(`Two-hour posting slot: ${report.slot.at}${report.slot.adjusted?' (adjusted for spacing)':''}. Preview only; not reserved.`);
    const details=doc.createElement('details'),summary=doc.createElement('summary');summary.textContent='Account and allowance details';details.appendChild(summary);container.appendChild(details);
    for(const d of report.destinations){
      if(!d.allowed){line(d.platform+': '+d.nextAction);const link=doc.createElement('a');link.href=d.provider==='buffer'?'https://publish.buffer.com/':'/api-accounts.html';link.textContent='Check '+d.platform+' connection or allowance';link.rel='noopener';link.target='_blank';container.appendChild(link);}
      const p=doc.createElement('p');p.textContent=d.platform+': '+d.connection+'. Expiry: '+(d.expiresAt||'unknown')+'. '+(d.externallyVerifiedAt?'Last recorded verification: '+d.externallyVerifiedAt:'External verification unknown')+'. '+d.warnings.join(' ');details.appendChild(p);
    }
  }
  async function preview({container,input,fetchImpl=root.fetch.bind(root)}){
    const generation=(generations.get(container)||0)+1;generations.set(container,generation);
    container.textContent='Checking saved account and posting status…';
    try{
      const response=await fetchImpl(endpoint,{method:'POST',headers:{'content-type':'application/json','x-editor-request':'1'},body:JSON.stringify(input),cache:'no-store'});
      if(!response.ok)throw Error('Posting preflight could not be checked. Try again before submitting.');
      const report=await response.json();
      if(typeof report.allowed!=='boolean'||!Array.isArray(report.destinations))throw Error('Posting preflight returned an invalid response.');
      if(generations.get(container)!==generation)throw Error('Posting selection changed. Run preflight again.');
      render(container,report);return report;
    }catch(error){if(generations.get(container)===generation)container.textContent=error.message;throw error;}
  }
  async function beforeSubmit(options){
    const {container,button,submit}=options;
    if(pending.has(container))throw Error('A posting check or submission is already running.');
    pending.add(container);const disabled=button?.disabled;
    if(button)button.disabled=true;
    try{
      const report=await preview(options);
      if(!report.allowed)throw Error(report.destinations.filter(d=>!d.allowed).map(d=>`${d.platform}: ${d.nextAction}`).join(' ')||report.error||'Resolve the posting hold before submitting.');
      return await submit(report);
    }finally{pending.delete(container);if(button)button.disabled=disabled;}
  }
  root.PostingPreflightUI=Object.freeze({render,preview,beforeSubmit});
})(globalThis);
