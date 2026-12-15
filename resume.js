import {matchJobs} from './matching.mjs';
const $=selector=>document.querySelector(selector);
const limit=200000;
const notice=message=>$('#notice').textContent=message;
let revision=0;
function clearResults(){
  revision++;
  $('#results').replaceChildren();
  $('#summary').textContent='Add your résumé to rank the published roles by skill coverage.';
}
async function extract(file){
  if(file.size>5*1024*1024) throw Error('Choose a file smaller than 5 MB.');
  const ext=file.name.split('.').pop().toLowerCase();
  if(ext==='txt') return file.text();
  if(ext==='docx'){
    const {unzipSync,strFromU8}=await import('/vendor/zip.mjs');
    const path='word/document.xml';
    const parts=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:entry=>entry.name===path && entry.originalSize<8000000});
    if(!parts[path]) throw Error('The document could not be read. Paste its text instead.');
    const doc=new DOMParser().parseFromString(strFromU8(parts[path]),'application/xml');
    const paragraphs=[...doc.getElementsByTagNameNS('*','p')];
    return paragraphs.map(p=>[...p.getElementsByTagNameNS('*','t')].map(n=>n.textContent).join('')).join('\n');
  }
  if(ext==='pdf'){
    const pdf=await import('/vendor/pdf.mjs');
    pdf.GlobalWorkerOptions.workerSrc='/vendor/pdf.worker.mjs';
    const task=pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,useSystemFonts:true});
    try{
      const document=await task.promise;
      if(document.numPages>100) throw Error('Choose a résumé with fewer than 101 pages.');
      let text='';
      for(let page=1;page<=document.numPages;page++){
        const content=await (await document.getPage(page)).getTextContent();
        text+=content.items.map(item=>item.str || '').join(' ')+'\n';
        if(text.length>limit) throw Error('Choose a shorter résumé.');
      }
      return text;
    }finally{await task.destroy();}
  }
  throw Error('Choose a PDF, DOCX or TXT file.');
}
$('#file').onchange=async()=>{
  const file=$('#file').files[0]; if(!file) return;
  clearResults();const current=revision;
  $('#text').value='';$('#check').disabled=true;$('#text').readOnly=true;notice('Reading your résumé…');
  try{
    const text=(await extract(file)).trim();
    if(!text) throw Error('No readable text found. For a scanned résumé, paste the text below.');
    if(text.length>limit) throw Error('Use a résumé under 200,000 characters.');
    if(current===revision){$('#text').value=text;notice('Text extracted. Review it before checking your matches.');}
  }catch(error){if(current===revision) notice(error.message+' You can also paste your résumé text.');}
  finally{if(current===revision){$('#check').disabled=false;$('#text').readOnly=false;}}
};
$('#text').oninput=()=>{clearResults();notice('');};
function element(tag,text,cls){
  const node=document.createElement(tag);node.textContent=text;if(cls) node.className=cls;return node;
}
$('#checker').onsubmit=async event=>{
  event.preventDefault();const text=$('#text').value.trim();
  if(!text){notice('Enter résumé text to check your matches.');return;}
  const current=++revision;
  notice('Checking published roles…');
  try{
    const res=await fetch('/api/jobs');
    if(res.status===401){location.replace('/');return;}
    if(!res.ok) throw Error('Could not load jobs. Try again.');
    const ranked=matchJobs(text,await res.json());
    if(current!==revision) return;
    const results=$('#results');results.replaceChildren();
    for(const {job,score,matched,missing} of ranked){
      const item=element('article','','result'),bar=element('div','','bar');
      bar.append(element('h3',job.title),element('strong',score===null?'—':score+'%','score'));
      item.append(bar,element('p',job.company+' · '+job.city,'muted'));
      if(score!==null){
        const track=element('div','','scorebar'),fill=element('span','');
        fill.style.width=score+'%';track.append(fill);
        item.append(track,element('p','Matched · '+(matched.join(', ') || 'None found')),element('p','Missing · '+(missing.join(', ') || 'None')));
      }else item.append(element('p','Score unavailable. This role has no listed skills.'));
      const link=element('a','View job');link.href='/jobs?role='+encodeURIComponent(job.id);
      item.append(link);results.append(item);
    }
    $('#summary').textContent=ranked.length?'Ranked by the percentage of listed skills found in your text. Each skill counts once.':'No published jobs are available yet.';
    notice('Checked '+ranked.length+' published roles.');
  }catch(error){if(current===revision) notice(error.message);}
};
