// Keep the items separate until we know whether the row spans two columns.
export function layoutPdfPage(items,viewport){
  const {width,height}=viewport;
  const blocks=items.filter(item=>item.str?.trim()).map(item=>{
    const [x,baseline]=viewport.convertToViewportPoint(item.transform[4],item.transform[5]);
    const size=item.height || Math.hypot(item.transform[2],item.transform[3]) || 10;
    return {text:item.str,x,right:x+item.width,baseline,size};
  });
  const rows=[];
  for(const item of blocks.sort((a,b)=>a.baseline-b.baseline || a.x-b.x)){
    let row=rows.at(-1);
    if(!row || item.baseline-row.baseline>Math.min(item.size,row.size)*.4){
      row={baseline:item.baseline,size:item.size,items:[]};
      rows.push(row);
    }
    row.items.push(item);
  }
  for(const row of rows) row.items.sort((a,b)=>a.x-b.x);
  return {width,height,lines:orderRows(rows,width)};
}

const han=/\p{Script=Han}/u;
function separator(left,right){
  const a=left.trimEnd().slice(-1), b=right.trimStart()[0];
  if(han.test(a) || han.test(b) || /[，。！？；：、（《【“‘]/.test(a) ||
     /^[,.;:!?%)\]}，。！？；：、）》】’”]/.test(b)) return '';
  return ' ';
}

function lineOf(items){
  let text='',prev;
  for(const item of items){
    if(prev && item.x-prev.right>item.size*.12) text+=separator(prev.text,item.text);
    text+=item.text;
    prev=item;
  }
  const size=Math.max(...items.map(i=>i.size));
  const bottom=Math.max(...items.map(i=>i.baseline));
  return {
    text:text.replace(/\s+/g,' ').replace(/(\p{Script=Han}) (?=\p{Script=Han}|[，。！？；：、）》】’”])/gu,'$1').trim(),
    x:items[0].x, top:bottom-size, bottom, size
  };
}

// Look for a clear central gutter sustained over several lines. Short lines
// participate in reading order even if they are too short to prove a column.
function orderRows(rows,width){
  const ordered=[];
  let left=[],right=[],group=[];
  function flush(){
    const body=column=>column.filter(l=>l.text.length>=4);
    const a=body(left),b=body(right);
    const paired=a.length>=3 && b.length>=3 &&
      Math.max(a[0].top,b[0].top)<Math.min(a.at(-1).bottom,b.at(-1).bottom);
    if(paired){
      // Short running heads or footers outside the overlapping columns
      // must not move into the middle of the body.
      const top=Math.min(a[0].top,b[0].top);
      const bottom=Math.max(a.at(-1).bottom,b.at(-1).bottom);
      const both=[...left,...right];
      const inside=line=>line.bottom>=top && line.top<=bottom;
      const rightBody=right.filter(inside);
      rightBody[0].breakBefore=true;
      ordered.push(...both.filter(line=>line.bottom<top).sort((x,y)=>x.top-y.top),
        ...left.filter(inside),...rightBody,
        ...both.filter(line=>line.top>bottom).sort((x,y)=>x.top-y.top));
    }else{
      for(const row of group) ordered.push(lineOf(row.items));
    }
    left=[]; right=[]; group=[];
  }
  for(const row of rows){
    const l=row.items.filter(i=>i.right<=width*.495);
    const r=row.items.filter(i=>i.x>=width*.505);
    if(l.length+r.length!==row.items.length ||
       (l.length && r.length && r[0].x-l.at(-1).right<width*.022)){
      flush();
      ordered.push(lineOf(row.items));
      continue;
    }
    group.push(row);
    if(l.length) left.push(lineOf(l));
    if(r.length) right.push(lineOf(r));
  }
  flush();
  return ordered;
}

const chapter=/^(第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节篇卷部]|(?:chapter|part|section)\s+[\divxlc]+\b)/i;
const number=/^(?:[-–—]\s*)?(?:(?:page\s*|第\s*)?\d{1,4}(?:\s*(?:页|of\s*\d+|\/\s*\d+))?)(?:\s*[-–—])?$/i;

function marginKey(line,page){
  const zone=line.bottom<page.height*.10?'top':line.top>page.height*.90?'bottom':null;
  if(!zone || (zone==='bottom' && /^\d+[.、)]/.test(line.text)) || line.text.length>90 || chapter.test(line.text)) return null;
  // Do not normalize arbitrary digits in titles, dates, or numbered notes.
  const key=line.text.replace(/\s+page\s+\d+$/i,'').toLowerCase();
  return zone+':'+key;
}

export function extractPages(pages){
  const counts=new Map();
  for(const page of pages){
    const keys=new Set(page.lines.map(line=>marginKey(line,page)));
    for(const key of keys) if(key) counts.set(key,(counts.get(key)||0)+1);
  }
  const threshold=Math.max(2,Math.ceil(pages.length/2));
  return pages.map(page=>{
    const kept=page.lines.filter(line=>{
      const key=marginKey(line,page);
      if(!key) return true;
      if(number.test(line.text) && !/^(?:19|20)\d\d$/.test(line.text)) return false;
      return counts.get(key)<threshold;
    });
    return joinLines(kept);
  });
}

function joinLines(lines){
  let text='',prev;
  for(const line of lines){
    if(prev){
      const gap=line.top-prev.bottom;
      const sizeChange=Math.min(line.size,prev.size)<Math.max(line.size,prev.size)*.82;
      const indent=line.x-prev.x;
      if(line.breakBefore || gap>Math.max(6,prev.size*.85) || sizeChange ||
         chapter.test(prev.text) || chapter.test(line.text) ||
         (indent>prev.size*1.3 && /[。！？.!?]$/.test(prev.text))){
        text+='\n\n';
      }else if(/[a-z]-$/.test(prev.text) && /^[a-z]/.test(line.text)){
        text=text.slice(0,-1);
      }else{
        text+=separator(prev.text,line.text);
      }
    }
    text+=line.text;
    prev=line;
  }
  return text;
}
