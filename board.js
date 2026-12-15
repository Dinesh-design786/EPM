(()=>{
const root=document.getElementById('epm-board'),find=s=>root.querySelector(s);
let jobs = [];
let requestedRole=Number(new URLSearchParams(location.search).get('role'));
find('#signout').onclick=async()=>{
  const res=await fetch('/api/candidate/logout',{method:'POST'});
  if(res.ok) location.replace('/');
};
const html = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
function row(job) {
  return [job.company,job.title,job.city,job.mode,job.category,job.experience,job.skills,job.description,
    /^#[0-9a-f]{6}$/i.test(job.color) ? job.color : "#deebda",job.employment,job.destination,job.id,job.url];
}
let tab='Explore',query='',selected=null;
const saved=new Set(),applied=new Set(),filters=[...root.querySelectorAll('select')];

const panel=find('.details');
function detail(i){selected=i;const record=jobs.find(job=>job[11]===i);if(!record)return;const j=record.map(html),external=j[10]==="External";panel.hidden=false;
panel.innerHTML='<div class="eyebrow">'+j[0]+'</div><h3>'+j[1]+'</h3><p>'+j[7]+'</p><p class="minor">'+[j[2],j[3],j[9],j[5],j[6]].join(' · ')+'</p><p>'+ (external?'Employer-site referral. One credit records your intent. Complete the application with the employer.':'Apply through EPM. One credit is used when your application is accepted.')+'</p><button class="primary" data-apply>'+ (applied.has(i)?(external?'Intent recorded':'Application recorded'):(external?'Preview referral intent':'Preview application'))+'</button> <button data-close>Close</button>';
panel.querySelector('[data-apply]').disabled=applied.has(i);if(external && applied.has(i) && record[12] && /^https:\/\//i.test(record[12])) { const link=document.createElement("a");link.href=record[12];link.target="_blank";link.rel="noopener noreferrer";link.textContent="Continue to employer website";panel.append(link) } panel.focus()}
function render(){find('h2').textContent=({Explore:'Open roles',Saved:'Saved jobs',Applications:'My applications'})[tab];const grid=find('.grid');grid.replaceChildren();let count=0;
jobs.forEach(record=>{const i=record[11];const j=record.map(html);if(tab==='Saved'&&!saved.has(i)||tab==='Applications'&&!applied.has(i)||!record.slice(0,7).join(' ').toLowerCase().includes(query)||[4,2,3].some((k,n)=>filters[n].selectedIndex&&filters[n].value!==record[k]))return;
count++;const card=document.createElement('article');card.innerHTML='<div class="cardtop"><div class="company"><span class="logo" style="background:'+j[8]+'">'+j[0][0]+'</span>'+j[0]+'</div><button class="save" aria-label="Save '+j[1]+'" aria-pressed="'+saved.has(i)+'" data-save="'+i+'">'+(saved.has(i)?'★':'☆')+'</button></div><h3>'+j[1]+'</h3><span class="minor">'+j[2]+', India</span><div class="tags">'+[j[3], j[9],j[5]].map(v=>'<span>'+v+'</span>').join('')+'</div><div class="foot"><span class="minor">'+(tab==='Applications'?(j[10]==='External'?'Intent recorded':'Submitted'):j[4])+'</span><button data-view="'+i+'">View role</button></div>';grid.append(card)});
find('.count').textContent=count+' role'+(count===1?'':'s');if(!count)grid.textContent=tab==='Saved'?'No saved roles match this view.':tab==='Applications'?'No applications match this view.':'No matching roles. Try a different search or filter.';
root.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-current',b.dataset.tab===tab))}
function close(){selected=null;panel.hidden=true}
root.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.tab){tab=b.dataset.tab;query='';find('input').value='';filters.forEach(f=>f.selectedIndex=0);close()}else if('save'in b.dataset){const i=+b.dataset.save;saved.has(i)?saved.delete(i):saved.add(i);close()}else if('view'in b.dataset){detail(+b.dataset.view);return}else if('apply'in b.dataset){applied.add(selected);detail(selected)}else if('close'in b.dataset)close();else return;render()});
find('form').onsubmit=e=>{e.preventDefault();query=find('input').value.trim().toLowerCase();close();render()};filters.forEach(f=>f.onchange=()=>{close();render()});render();
async function refresh() {
  try {
    let records = globalThis.epmSampleJobs;
    if (location.protocol !== 'file:') {
      const res = await fetch('/api/jobs');
      if(res.status===401){location.replace('/');return;}
      if (!res.ok) throw Error();
      records = await res.json();
    }
    jobs = records.map(row);
    const chosen = filters[1].value;
    filters[1].length = 1;
    for (const city of new Set(jobs.map(job => job[2]))) filters[1].add(new Option(city));
    if ([...filters[1].options].some(option=>option.value===chosen)) filters[1].value = chosen;
    if(selected !== null) close();
    render();
    if(requestedRole && jobs.some(j=>j[11]===requestedRole)){detail(requestedRole);requestedRole=0;}
  } catch {
    jobs = [];
    close();
    render();
    find('.grid').textContent='Could not load published jobs. Refresh to try again.';
  }
}
window.addEventListener('pageshow',refresh);
window.addEventListener('focus',refresh);
})();
