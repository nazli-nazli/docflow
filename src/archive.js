function openDatabase(){
  return new Promise((resolve,reject)=>{
    const request = indexedDB.open('NeedleLine',1);
    request.onupgradeneeded = ()=>{
      for(const name of ['books','history']) request.result.createObjectStore(name,{keyPath:'id'});
    };
    request.onsuccess = ()=>resolve(request.result);
    request.onerror = ()=>reject(request.error);
    request.onblocked = ()=>reject(new Error('blocked'));
  });
}

function transaction(db,stores,mode,run){
  return new Promise((resolve,reject)=>{
    const tx = db.transaction(stores,mode);
    tx.onabort = ()=>reject(tx.error);
    const request = run(...stores.map(name=>tx.objectStore(name)));
    tx.oncomplete = ()=>resolve(request?.result);
  });
}

async function contentId(text){
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

// Map rendered strings back to source in order, including repeated paragraphs.
// Unit formatting can remove Markdown heading markers and change whitespace.
function anchors(selector,text){
  let cursor = 0;
  return Array.from(document.querySelectorAll(selector),el=>{
    const value = el.textContent;
    while(/\s/.test(text[cursor] || '')) cursor++;
    if(text[cursor]==='#' && value[0]!=='#') cursor += text.slice(cursor,cursor+16).match(/^#{1,6}\s+/)?.[0].length || 0;
    const start = cursor;
    const shifts = [];
    for(let i=0; i<value.length; i++){
      if(value[i]!==text[cursor]){
        if(/\s/.test(value[i])){ shifts.push([i+1,cursor-start-i-1]); continue; }
        while(/\s/.test(text[cursor] || '')) cursor++;
        shifts.push([i,cursor-start-i]);
      }
      cursor++;
    }
    return {el,start,shifts};
  });
}

function lastBefore(list,condition){
  let lo=0, hi=list.length;
  while(lo<hi){
    const mid=(lo+hi)>>1;
    if(condition(list[mid],mid)) lo=mid+1;
    else hi=mid;
  }
  return Math.max(0,lo-1);
}

function charTop(el,index,edge='top'){
  const range = document.createRange();
  range.setStart(el.firstChild,index);
  range.setEnd(el.firstChild,index+1);
  return range.getBoundingClientRect()[edge];
}

function readingLine(){
  return document.querySelector('.top').getBoundingClientRect().bottom+16;
}

function measure(book){
  const list = book[book.mode];
  const y = readingLine();
  const row = list[lastBefore(list,r=>r.el.getBoundingClientRect().top<=y+1)];
  const {el,start,shifts} = row;
  let lo=0, hi=el.firstChild.length;
  // Locate the first character on the line intersecting the reading edge.
  while(lo<hi){
    const mid=(lo+hi)>>1;
    if(charTop(el,mid,'bottom')<y-1) lo=mid+1;
    else hi=mid;
  }
  const local = Math.min(lo,el.firstChild.length-1);
  const textOffset = start+local+(shifts.findLast(([i])=>i<=local)?.[1] || 0);
  const atEnd = scrollY>0 && scrollY+innerHeight>=document.documentElement.scrollHeight-2;
  return {
    mode:book.mode, textOffset,
    unitIndex:lastBefore(book.flow,r=>r.start<=textOffset),
    percent:atEnd ? 100 : Math.min(99,Math.round(100*textOffset/book.text.length))
  };
}

function restore(book,progress){
  const list=book[book.mode];
  const offset=progress.textOffset ?? book.flow[progress.unitIndex]?.start ?? 0;
  const {el,start,shifts}=list[lastBefore(list,r=>r.start<=offset)];
  const delta=shifts.findLast(([i,d])=>i+d<=offset-start)?.[1] || 0;
  const index=Math.max(0,Math.min(el.firstChild.length-1,offset-start-delta));
  const top=progress.percent===100 ? document.documentElement.scrollHeight :
    scrollY+charTop(el,index)-readingLine();
  window.scrollTo({top,behavior:'instant'});
}

export function initArchive({display,showFlow,showOriginal}){
  const panel=document.querySelector('#recent');
  const button=document.querySelector('#recentBtn');
  const list=document.querySelector('#recentList');
  const warning=document.querySelector('#archiveError');
  const status=document.querySelector('#fileStatus');
  let db, current, timer, sequence=0;
  const records=new Map();

  function failure(error){
    warning.textContent=error?.name==='QuotaExceededError'
      ? '浏览器空间不足，存档未更新。请腾出空间后重试。'
      : '本地存档操作失败，可继续阅读。请检查浏览器存储权限。';
    if(current) status.textContent=current.meta.name;
  }

  function toggle(open){
    panel.hidden=!open || !records.size;
    button.setAttribute('aria-expanded',String(!panel.hidden));
  }

  function refresh(){
    list.replaceChildren();
    button.hidden=!records.size || !document.body.classList.contains('hasContent');
    const recent=[...records.values()].sort((a,b)=>b.lastReadAt-a.lastReadAt);
    recent.forEach(({id,name,readingProgress},index)=>{
      const row=document.createElement('div');
      row.className='recentRow';
      const open=document.createElement('button');
      const title=document.createElement('span');
      title.textContent=name;
      title.title=name;
      open.append(title,readingProgress.percent+'%',index===0?'继续阅读':'打开');
      open.onclick=()=>read(id);
      const remove=document.createElement('button');
      remove.textContent='删除';
      remove.setAttribute('aria-label','删除 '+name);
      remove.onclick=async ()=>{
        if(!confirm('删除《'+name+'》的本地存档和阅读进度？')) return;
        try{
          await transaction(db,['books','history'],'readwrite',(books,history)=>{
            books.delete(id);
            history.delete(id);
          });
          records.delete(id);
          if(current?.meta.id===id){
            clearTimeout(timer);
            current=null;
            status.textContent='存档已删除，可继续阅读当前内容。';
          }
          refresh();
        }catch(error){failure(error)}
      };
      row.append(open,remove);
      list.append(row);
    });
    toggle(button.hidden || !panel.hidden);
  }

  const ready=openDatabase().then(async connection=>{
    db=connection;
    const rows=await transaction(db,['history'],'readonly',s=>s.getAll());
    rows.forEach(row=>records.set(row.id,row));
    refresh();
  }).catch(error=>{db=null; failure(error)});

  function save(){
    clearTimeout(timer);
    timer=null;
    if(!current) return;
    const {meta}=current;
    meta.readingProgress=measure(current);
    meta.lastReadAt=Date.now();
    // Only update an existing record. A second tab may have deleted it.
    transaction(db,['history'],'readwrite',s=>{
      const request=s.getKey(meta.id);
      request.onsuccess=()=>{if(request.result!==undefined) s.put(meta)};
    }).catch(failure);
  }

  function leave(){
    sequence++;
    save();
    current=null;
    status.textContent='';
    toggle(false);
    button.hidden=!records.size;
  }

  function activate(doc,meta){
    leave();
    display(doc);
    button.hidden=!records.size;
    if(!meta || !doc.text) return;
    warning.textContent='';
    current={
      meta,text:doc.text,mode:meta.readingProgress.mode,
      flow:anchors('.unitText',doc.text),
      original:anchors('#originalView p',doc.text)
    };
    if(current.mode==='original') showOriginal();
    restore(current,meta.readingProgress);
    save();
  }

  async function read(id){
    const ticket=++sequence;
    try{
      const doc=await transaction(db,['books'],'readonly',s=>s.get(id));
      if(ticket!==sequence) return;
      if(!doc){records.delete(id); refresh(); return}
      const meta=records.get(id);
      activate({...doc,...meta},meta);
    }catch(error){failure(error)}
  }

  async function add(doc){
    const ticket=++sequence;
    let meta;
    try{
      await ready;
      if(!db || !doc.text) throw new Error('Unavailable');
      const id=await contentId(doc.text);
      if(ticket!==sequence) return;
      meta=records.get(id);
      if(!meta){
        const now=Date.now();
        const entry={id,name:doc.name,type:doc.type,createdAt:now,lastReadAt:now,
          readingProgress:{mode:'flow',textOffset:0,unitIndex:0,percent:0}};
        await transaction(db,['books','history'],'readwrite',(books,history)=>{
          books.add({id,text:doc.text,sections:doc.sections});
          history.add(entry);
        });
        records.set(id,entry);
        meta=entry;
      }
    }catch(error){failure(error)}
    if(ticket!==sequence) return;
    activate(doc,meta);
    if(!meta) status.textContent=doc.name+' · 已完成本地解析，未存档';
  }

  function switchMode(mode){
    const progress=current && measure(current);
    if(mode==='original') showOriginal();
    else showFlow();
    if(current){
      current.mode=mode;
      restore(current,progress);
      save();
    }
  }

  button.onclick=()=>{
    if(!panel.hidden) return toggle(false);
    save();
    refresh();
    toggle(true);
  };
  document.addEventListener('keydown',e=>{if(e.key==='Escape') toggle(false)});
  window.addEventListener('scroll',()=>{
    if(current && !timer) timer=setTimeout(save,600);
  },{passive:true});
  function flush(){
    if(!current) return;
    clearTimeout(timer);
    timer=null;
    const {meta}=current;
    meta.readingProgress=measure(current);
    meta.lastReadAt=Date.now();
    // Queue the write and commit before the page can be discarded.
    try{
      const tx=db.transaction('history','readwrite');
      tx.onabort=()=>failure(tx.error);
      tx.objectStore('history').put(meta);
      tx.commit?.();
    }catch(error){failure(error)}
  }
  window.addEventListener('pagehide',flush);
  document.addEventListener('visibilitychange',()=>{if(document.hidden) flush()});
  return {add,leave,switchMode,reopen(text){
    if(!current || current.text!==text) return false;
    switchMode('flow');
    return true;
  }};
}
