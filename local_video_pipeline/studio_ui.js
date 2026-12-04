/* Presentation only: keep the existing worker, requests and media elements intact. */
const el = (tag, className, text) => Object.assign(document.createElement(tag), {className, ...(text ? {textContent:text} : {})});
if (document.getElementById('navigation')) {
  document.body.classList.add('studio-home');
  const nav = document.getElementById('navigation');
  const more = document.createElement('details'); more.className = 'nav-more';
  more.innerHTML = '<summary>More tools</summary>';
  for (const key of ['styles','health','roadmap','help']) more.append(nav.querySelector(`[data-view="${key}"]`));
  nav.append(more);
  nav.querySelector('a').textContent = 'Connections';
  document.getElementById('newVideoButton').textContent = '+ Add video';
  for (const [id,label] of [['search','Search videos'],['statusFilter','Filter by status'],['folderFilter','Filter by folder']]) document.getElementById(id).setAttribute('aria-label',label);
  const welcome = el('section','workflow-banner');
  welcome.innerHTML = '<div><span class="eyebrow">FROM IDEA TO PUBLISHED</span><h2>Your next great video starts here.</h2><p>Add a video, describe your changes, then review before it goes live.</p></div><ol><li><b>01</b> Add video</li><li><b>02</b> Edit & review</li><li><b>03</b> Approve & post</li></ol>';
  document.getElementById('libraryView').prepend(welcome);
  const filters=el('div','quick-filters'); filters.setAttribute('aria-label','Quick video filters');
  for(const [value,label] of [['','All videos'],['waiting_for_approval','Ready to review'],['running','Processing'],['posted','Posted'],['failed','Needs attention']]){
    const button=el('button','filter-chip',label); button.type='button'; button.dataset.filter=value;
    button.onclick=()=>{const select=document.getElementById('statusFilter');select.value=value;select.dispatchEvent(new Event('input',{bubbles:true}));};filters.append(button);
  }
  const syncFilters=()=>filters.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===document.getElementById('statusFilter').value)));
  document.getElementById('statusFilter').addEventListener('input',syncFilters); syncFilters();
  document.querySelector('#libraryView .toolbar').before(filters);
  nav.addEventListener('click',e=>{if(e.target.closest('[data-view]')&&innerWidth<760)more.open=false;});
  document.getElementById('newVideoDialog').addEventListener('click',e=>{if(e.target===e.currentTarget)e.currentTarget.close();});
}
if(document.getElementById('chatForm')){
  document.body.classList.add('studio-editor');
  const card=document.querySelector('main > .card');
  const top=el('div','editor-heading');
  top.innerHTML='<span class="eyebrow">VIDEO WORKSPACE</span><h1>Edit. Review. Make it yours.</h1><p>Describe a change or attach a marked screenshot. Your original stays available.</p>';
  card.prepend(top);
  document.getElementById('title').classList.add('job-reference');
  document.getElementById('chatInput').placeholder='e.g. Replace only the narrator with a male voice. Keep game dialogue.';
  const prompts=el('div','chat-prompts');
  for(const [label,message] of [['Keep subtitles','Keep the original subtitles.'],['Change voice','Replace only the narrator with a female voice. Keep game dialogue and background sounds.'],['Move logo','Move our logo to the bottom right.']]){
    const button=el('button','prompt-chip',label);button.type='button';button.onclick=()=>{const input=document.getElementById('chatInput');input.value=message;input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();};prompts.append(button);
  }
  document.getElementById('chatForm').prepend(prompts);
  const tabs=el('nav','workspace-tabs');tabs.setAttribute('aria-label','Video workspace sections');
  const panels={};
  for(const [key,label] of [['edit','Editing tools'],['review','Review & publish'],['details','History & details']]){
    const button=el('button','workspace-tab',label); button.type='button';button.dataset.panel=key;button.setAttribute('aria-controls','workspace-'+key);
    const panel=el('section','workspace-panel');panel.id='workspace-'+key;panel.setAttribute('aria-label',label); panels[key]=panel;
    button.onclick=()=>select(key);tabs.append(button);
  }
  const lower=[...card.children].filter(n=>!n.matches('.editor-heading,#title,#status,#jobRecoveryBanner,.editor-layout,.actions'));
  for(const node of lower){
    const heading=node.querySelector('h2')?.textContent||'';
    const group=node.id==='studioTools'||/Edit settings|Logo and overlay/.test(heading)?'edit':node.id==='publish'||/Approval|comparison|quality inspection|disclosure|Buffer/.test(heading)?'review':'details';
    panels[group].append(node);
  }
  document.querySelector('.editor-layout').nextElementSibling.after(tabs);
  for(const panel of Object.values(panels))card.append(panel);
  const hint=el('p','review-hint','Watch the full preview and check the voice, background sound and visual edits before approving. File checks alone cannot judge the edit.');panels.review.prepend(hint);
  function select(key){for(const [name,panel] of Object.entries(panels))panel.hidden=name!==key;for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.panel===key));}
  select(location.hash==='#publish'?'review':'edit');
  window.addEventListener('hashchange',()=>{if(location.hash==='#publish')select('review');});
  // Collapse secondary forms without detaching buttons from their delegated handler.
  for(const node of [...panels.edit.children]){
    if(node.id==='studioTools')continue;
    const heading=node.querySelector('h2');if(!heading)continue;
    const details=el('details','tool-disclosure');const summary=el('summary','',heading.textContent);details.append(summary);node.before(details);details.append(node);
  }
}
if(document.getElementById('bufferKeyForm')){
  document.body.classList.add('studio-accounts');
  const main=document.querySelector('main');
  main.querySelector('h1').textContent='Your connections';
  const summary=el('div','connection-overview');summary.setAttribute('aria-live','polite');
  summary.innerHTML='<div class="metric"><span>Telegram</span><b id="connectionTelegram">Checking…</b></div><div class="metric"><span>Buffer</span><b id="connectionBuffer">Checking…</b></div><div class="metric"><span>Cloudinary</span><b id="connectionHosting">Checking…</b></div>';
  main.querySelector('header').after(summary);
  async function connectionStatus(){
    try{const [telegram,buffer]=await Promise.all([fetch('/api/telegram/status').then(r=>r.json()),fetch('/api/studio/buffer/status').then(r=>r.json())]);
      for(const [id,connected] of [['connectionTelegram',telegram.connected],['connectionBuffer',buffer.apiConnected],['connectionHosting',buffer.automaticMediaTransfer]]){const node=document.getElementById(id);node.textContent=connected?'Connected':'Needs connection';node.className=connected?'connected':'disconnected';}
    }catch{for(const node of summary.querySelectorAll('b'))node.textContent='Status unavailable';}
  }connectionStatus();setInterval(connectionStatus,30000);
  for(const panel of [...main.querySelectorAll(':scope > .panel')]){
    const heading=panel.querySelector('h2');if(!heading||!['Set up once','Manual posting fallback'].includes(heading.textContent))continue;
    const details=el('details','tool-disclosure');details.append(el('summary','',heading.textContent));panel.before(details);details.append(panel);main.append(details);
  }
  for(const [id,title] of [['bufferKeyForm','Update Buffer connection'],['hostingForm','Update Cloudinary connection']]){
    const form=document.getElementById(id),details=el('details','connection-form');details.append(el('summary','',title));form.before(details);details.append(form);
  }
}
