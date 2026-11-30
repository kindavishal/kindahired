/**
 * Sorting and filtering for any server-rendered table, shared by the dashboard and the admin page.
 * The page stays plain HTML; this script reads hints from the markup and adds the controls.
 *
 *   <table data-table="roles"                    turns the tools on (the value names the table)
 *     data-facets="fit:Fit,type:Company type"     tag filters, read from each row's data-f-<key>
 *     data-sorts="type:Company type"              extra sort keys, read from each row's data-s-<key>
 *     data-search="#role-q"                       use this search box instead of adding one
 *     data-toolbar=".filters"                     put the controls here instead of above the table
 *     data-count="[data-filter-count]"            show the shown-row count here
 *     data-empty="[data-filter-empty]"            show this when nothing matches
 *     data-url>                                   keep the search, filters and sort in the address
 *   <th data-type="num|date|rank|text" data-nosort>  column kind sets the first direction and its words
 *   <th data-first="desc" data-dirs="Furthest along|Earliest stage">  override those for one column
 *   <td data-sort="…">                           the value to sort by, when the text isn't it
 *   <tr data-f-fit="Strong fit" data-f-type="SaaS|Fintech">   tag values; "|" for several
 *
 * Filters combine: a row shows when it matches the search and, for every tag filter in use, one
 * of the values ticked there. Sorting takes several keys in order: click a header to sort by it,
 * shift-click to add it as the next key, or build the order in the Sort menu.
 */

export const TABLE_CSS = `
.tt-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 10px}
.tt-bar.tt-inline{margin:0}
.tt-q{height:32px;min-width:180px;flex:0 1 240px;font:inherit;padding:0 10px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--ink)}
.tt-menu{position:relative}
.tt-menu>summary{list-style:none;display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 10px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--ink);font-size:13px;font-weight:500;cursor:pointer;white-space:nowrap;user-select:none}
.tt-menu>summary::-webkit-details-marker{display:none}
.tt-menu>summary::after{content:"";width:6px;height:6px;border:solid var(--ink-3);border-width:0 1.5px 1.5px 0;transform:translateY(-2px) rotate(45deg);margin-left:2px}
.tt-menu.on>summary{border-color:var(--ink-3);background:var(--surface-2,var(--track,#f5f5f5))}
.tt-menu .tt-n{font-variant-numeric:tabular-nums;color:var(--ink-3);font-weight:400}
.tt-pop{position:absolute;z-index:30;top:calc(100% + 4px);left:0;min-width:220px;max-height:340px;overflow:auto;padding:6px;background:var(--surface);border:1px solid var(--line);border-radius:8px;box-shadow:0 4px 12px rgb(0 0 0 / .12)}
.tt-pop label{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:4px;font-size:13px;cursor:pointer;white-space:nowrap}
.tt-pop label:hover{background:var(--surface-2,var(--track,#f5f5f5))}
.tt-pop label .tt-n{margin-left:auto;padding-left:12px}
.tt-pop .tt-head{display:flex;justify-content:space-between;align-items:center;padding:4px 8px 6px;font-size:12px;color:var(--ink-3)}
.tt-link{font:inherit;font-size:12px;background:none;border:0;padding:0;color:var(--ink-2,var(--ink));text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.tt-level{display:flex;align-items:center;gap:6px;padding:4px}
.tt-level select{height:28px;font:inherit;font-size:13px;padding:0 6px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--ink);min-width:0;flex:1}
.tt-level .tt-step{color:var(--ink-3);font-size:12px;width:34px;flex:none}
.tt-btn{height:28px;padding:0 8px;font:inherit;font-size:13px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--ink);cursor:pointer;white-space:nowrap}
.tt-x{width:28px;padding:0;color:var(--ink-3)}
.tt-add{margin:4px;border-style:dashed}
.tt-clear{height:32px;padding:0 8px;font:inherit;font-size:13px;background:none;border:0;color:var(--ink-2,var(--ink));text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.tt-count{font-size:13px;color:var(--ink-3);font-variant-numeric:tabular-nums}
.tt-none{padding:20px 14px;margin:0;color:var(--ink-3)}
th.tt-sortable>button{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:4px;width:100%;padding:0;cursor:pointer;font:inherit;color:inherit;white-space:nowrap}
th.num.tt-sortable>button{justify-content:flex-end}
th.tt-sortable>button:hover{color:var(--ink)}
th.tt-sortable>button:focus-visible{outline:2px solid var(--ink-3);outline-offset:-2px}
th.tt-sortable .tt-ind{font-size:11px;color:var(--ink);min-width:10px}
th.tt-sortable .tt-ind sup{font-size:9px;color:var(--ink-3)}
`;

export const TABLE_JS = String.raw`(()=>{
const DIRS={num:['High to low','Low to high'],date:['Newest first','Oldest first'],rank:['Best first','Worst first'],text:['A to Z','Z to A']};
const FIRST={num:'desc',date:'desc',rank:'asc',text:'asc'};
const coll=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
const el=(tag,attrs,...kids)=>{const e=document.createElement(tag);for(const k in attrs||{}){if(k==='class')e.className=attrs[k];else if(k.startsWith('on'))e.addEventListener(k.slice(2),attrs[k]);else e.setAttribute(k,attrs[k])}for(const c of kids)if(c!=null)e.append(c);return e};
const textOf=td=>{let s='';td.childNodes.forEach(n=>{if(n.nodeType===1&&n.matches('.sub,.cell-sub'))return;s+=n.textContent});return s.replace(/\s+/g,' ').trim()};
const blank=v=>v===''||v==='–'||v==='-';
function cmp(a,b){if(blank(a)&&blank(b))return 0;if(blank(a))return 1;if(blank(b))return -1;
  const x=Number(a),y=Number(b);if(!isNaN(x)&&!isNaN(y))return x-y;return coll.compare(a,b)}

document.querySelectorAll('table[data-table]').forEach(setup);

function setup(table){
  const body=table.tBodies[0];if(!body)return;
  const rows=[...body.rows];
  rows.forEach((r,i)=>{r._i=i;r._t=(r.dataset.text||r.textContent).replace(/\s+/g,' ').toLowerCase()});
  const ths=table.tHead?[...table.tHead.rows[0].cells]:[];
  // Sort keys: columns first, then the row-level ones the table names.
  const keys=[];
  ths.forEach((th,i)=>{const label=(th.dataset.label||th.textContent).trim();if(!label||th.hasAttribute('data-nosort'))return;
    keys.push({id:'c'+i,label,type:th.dataset.type||guess(i),first:th.dataset.first,dirs:th.dataset.dirs&&th.dataset.dirs.split('|'),val:r=>{const td=r.cells[i];return td?(td.dataset.sort??textOf(td)):''},th})});
  (table.dataset.sorts||'').split(',').filter(Boolean).forEach(s=>{const[k,label,type]=s.split(':');keys.push({id:k,label,type:type||'text',val:r=>r.dataset['s'+cap(k)]??r.dataset['f'+cap(k)]??''})});
  const facets=(table.dataset.facets||'').split(',').filter(Boolean).map(s=>{const[k,label]=s.split(':');
    const counts=new Map();rows.forEach(r=>vals(r,k).forEach(v=>counts.set(v,(counts.get(v)||0)+1)));
    return{k,label,counts}}).filter(f=>f.counts.size>1);
  function guess(i){const v=rows.map(r=>r.cells[i]?(r.cells[i].dataset.sort??textOf(r.cells[i])):'').filter(v=>!blank(v));return v.length&&v.every(x=>!isNaN(Number(x)))?'num':'text'}

  const urlOn=table.hasAttribute('data-url');
  const st={q:'',sort:[],f:{}};
  facets.forEach(f=>st.f[f.k]=new Set());
  if(urlOn){const p=new URLSearchParams(location.search);
    (p.get('sort')||'').split(',').filter(Boolean).forEach(s=>{const[id,dir]=s.split(':');if(keys.some(k=>k.id===id))st.sort.push({id,dir:dir==='desc'?'desc':'asc'})});
    facets.forEach(f=>(p.get('f_'+f.k)||'').split('|').filter(Boolean).forEach(v=>st.f[f.k].add(v)))}

  // Controls
  const ext=table.dataset.search&&document.querySelector(table.dataset.search);
  const q=ext||el('input',{type:'search',class:'tt-q',placeholder:'Filter rows',autocomplete:'off','aria-label':'Filter '+(table.dataset.name||'rows'),'data-filter':''});
  st.q=q.value.trim().toLowerCase();
  const host=table.dataset.toolbar&&document.querySelector(table.dataset.toolbar);
  const bar=el('div',{class:'tt-bar'+(host?' tt-inline':'')});
  if(!ext)bar.append(q);
  const facetMenus=facets.map(f=>{const m=el('details',{class:'tt-menu'});const sum=el('summary');m.append(sum);
    const pop=el('div',{class:'tt-pop'},el('div',{class:'tt-head'},el('span',{},f.label),el('button',{type:'button',class:'tt-link',onclick:()=>{st.f[f.k].clear();pop.querySelectorAll('input').forEach(c=>c.checked=false);apply()}},'Clear')));
    [...f.counts].sort((a,b)=>coll.compare(a[0],b[0])).forEach(([v,n])=>{const c=el('input',{type:'checkbox'});c.checked=st.f[f.k].has(v);
      c.addEventListener('change',()=>{c.checked?st.f[f.k].add(v):st.f[f.k].delete(v);apply()});
      pop.append(el('label',{},c,v,el('span',{class:'tt-n'},String(n))))});
    m.append(pop);m._f=f;m._sum=sum;bar.append(m);return m});
  const sortMenu=el('details',{class:'tt-menu'});const sortSum=el('summary');const sortPop=el('div',{class:'tt-pop'});
  if(keys.length){sortMenu.append(sortSum,sortPop);bar.append(sortMenu)}
  const count=el('span',{class:'tt-count','aria-live':'polite'});
  const clear=el('button',{type:'button',class:'tt-clear',onclick:()=>{st.sort=[];facets.forEach(f=>st.f[f.k].clear());facetMenus.forEach(m=>m.querySelectorAll('input').forEach(c=>c.checked=false));q.value='';st.q='';apply()}},'Clear all');
  bar.append(clear);
  const extCount=table.dataset.count&&document.querySelector(table.dataset.count);
  if(!extCount)bar.append(count);
  if(rows.length<2)return;
  if(host)host.append(bar);else{const anchor=table.closest('.panel')||table;anchor.before(bar)}
  const none=(table.dataset.empty&&document.querySelector(table.dataset.empty))||(()=>{const p=el('p',{class:'tt-none',hidden:''},'No rows match these filters.');table.after(p);return p})();
  // Close an open menu on outside click or Escape.
  document.addEventListener('click',e=>bar.querySelectorAll('details[open]').forEach(d=>{if(!d.contains(e.target))d.open=false}));
  bar.addEventListener('keydown',e=>{if(e.key==='Escape'){const d=e.target.closest('details');if(d){d.open=false;d.querySelector('summary').focus()}}});
  q.addEventListener('input',()=>{st.q=q.value.trim().toLowerCase();apply()});

  // Headers become buttons: click sorts by that column, shift-click adds it as the next key.
  keys.forEach(k=>{if(!k.th)return;const th=k.th;th.classList.add('tt-sortable');
    const b=el('button',{type:'button',title:'Sort by '+k.label+'. Shift-click to add as another sort.'});
    while(th.firstChild)b.append(th.firstChild);k.ind=el('span',{class:'tt-ind','aria-hidden':'true'});b.append(k.ind);th.append(b);
    b.addEventListener('click',e=>{const at=st.sort.findIndex(s=>s.id===k.id);
      if(e.shiftKey){if(at<0)st.sort.push({id:k.id,dir:fst(k)});else st.sort[at].dir=flip(st.sort[at].dir)}
      else if(at===0&&st.sort.length===1)st.sort[0].dir=flip(st.sort[0].dir);
      else st.sort=[{id:k.id,dir:at>=0?st.sort[at].dir:fst(k)}];
      apply()})});

  function renderSort(){sortPop.replaceChildren(el('div',{class:'tt-head'},el('span',{},'Sort by, in order'),st.sort.length?el('button',{type:'button',class:'tt-link',onclick:()=>{st.sort=[];apply()}},'Clear'):null));
    st.sort.forEach((s,i)=>{const k=keyOf(s.id);
      const pick=el('select',{'aria-label':(i?'Then by':'Sort by')});
      keys.forEach(o=>{if(o.id!==s.id&&st.sort.some(x=>x.id===o.id))return;const op=el('option',{value:o.id},o.label);if(o.id===s.id)op.selected=true;pick.append(op)});
      pick.addEventListener('change',()=>{s.id=pick.value;s.dir=fst(keyOf(s.id));apply()});
      const d=k.dirs||DIRS[k.type]||DIRS.text;
      const dir=el('button',{type:'button',class:'tt-btn','aria-label':'Direction: '+(s.dir===(fst(k))?d[0]:d[1])+'. Click to reverse.',onclick:()=>{s.dir=flip(s.dir);apply()}},s.dir===(fst(k))?d[0]:d[1]);
      const x=el('button',{type:'button',class:'tt-btn tt-x','aria-label':'Remove this sort',onclick:()=>{st.sort.splice(i,1);apply()}},'×');
      sortPop.append(el('div',{class:'tt-level'},el('span',{class:'tt-step'},i?'then':'by'),pick,dir,x))});
    const left=keys.filter(k=>!st.sort.some(s=>s.id===k.id));
    if(left.length)sortPop.append(el('button',{type:'button',class:'tt-btn tt-add',onclick:()=>{const k=left[0];st.sort.push({id:k.id,dir:fst(k)});apply();sortMenu.open=true}},st.sort.length?'+ Then by…':'+ Add a sort'))}

  function apply(){
    let n=0;
    const order=st.sort.map(s=>({k:keyOf(s.id),m:s.dir==='desc'?-1:1})).filter(s=>s.k);
    const sorted=order.length?[...rows].sort((a,b)=>{for(const s of order){const va=s.k.val(a),vb=s.k.val(b);const c=cmp(va,vb);if(c)return blank(va)||blank(vb)?c:c*s.m}return a._i-b._i}):[...rows].sort((a,b)=>a._i-b._i);
    sorted.forEach(r=>{const hit=(!st.q||r._t.includes(st.q))&&facets.every(f=>!st.f[f.k].size||vals(r,f.k).some(v=>st.f[f.k].has(v)));r.hidden=!hit;if(hit)n++;body.append(r)});
    const txt=n===rows.length?rows.length+' rows':n+' of '+rows.length+' rows';
    if(extCount)extCount.textContent=n;else count.textContent=txt;
    none.hidden=n>0;
    facetMenus.forEach(m=>{const s=st.f[m._f.k];m.classList.toggle('on',s.size>0);
      m._sum.replaceChildren(m._f.label,s.size?el('span',{class:'tt-n'},s.size===1?[...s][0]:s.size+' picked'):'')});
    sortMenu.classList.toggle('on',order.length>0);
    sortSum.replaceChildren('Sort',order.length?el('span',{class:'tt-n'},order.map(s=>s.k.label).join(', then ')):'');
    keys.forEach(k=>{if(!k.th)return;const at=st.sort.findIndex(s=>s.id===k.id);
      k.th.setAttribute('aria-sort',at===0?(st.sort[0].dir==='asc'?'ascending':'descending'):'none');
      k.ind.replaceChildren(at<0?'':st.sort[at].dir==='asc'?'↑':'↓',at>=0&&st.sort.length>1?el('sup',{},String(at+1)):'')});
    if(keys.length)renderSort();
    clear.hidden=!(st.q||order.length||facets.some(f=>st.f[f.k].size));
    if(urlOn){const p=new URLSearchParams(location.search);
      st.q?p.set('q',q.value.trim()):p.delete('q');
      order.length?p.set('sort',st.sort.map(s=>s.id+':'+s.dir).join(',')):p.delete('sort');
      facets.forEach(f=>st.f[f.k].size?p.set('f_'+f.k,[...st.f[f.k]].join('|')):p.delete('f_'+f.k));
      const s=p.toString();history.replaceState(history.state,'',location.pathname+(s?'?'+s:'')+location.hash)}
    table.dispatchEvent(new CustomEvent('tt:change',{bubbles:true}));
  }
  function keyOf(id){return keys.find(k=>k.id===id)}
  apply();
}
function vals(r,k){const v=r.dataset['f'+cap(k)];return v?v.split('|'):['Not set']}
function cap(k){return k.replace(/(^|-)(\w)/g,(_,a,b)=>b.toUpperCase())}
function fst(k){return k.first||FIRST[k.type]||'asc'}
function flip(d){return d==='asc'?'desc':'asc'}
})();`;
