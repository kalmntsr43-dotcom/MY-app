// Browser-computed contrast audit; no business writes and no external URLs.
// Report unresolved backgrounds separately; a gradient is not a flat color.
export async function measureContrast(page) {
  return page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    const colors=new Map()
    const rgba=value=>{
      if(colors.has(value))return colors.get(value)
      ctx.clearRect(0,0,1,1);ctx.fillStyle='transparent';ctx.fillStyle=value;ctx.fillRect(0,0,1,1)
      const result=[...ctx.getImageData(0,0,1,1).data];result[3]/=255;colors.set(value,result);return result
    }
    const over=(fg,bg)=>{
      const a=fg[3]+bg[3]*(1-fg[3])
      if(!a)return [0,0,0,0]
      return [...[0,1,2].map(i=>(fg[i]*fg[3]+bg[i]*bg[3]*(1-fg[3]))/a),a]
    }
    const lum=rgb=>[.2126,.7152,.0722].reduce((sum,w,i)=>{const x=rgb[i]/255;return sum+w*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)},0)
    const ratio=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05)
    const result=[]
    const seen=new Set()
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
    function record(el,text,style,fgValue,kind){
      if(!text.trim()||el.closest('script,style,template,noscript,[hidden]'))return
      if(el.closest('button:disabled,input:disabled,select:disabled,textarea:disabled,[aria-disabled="true"]'))return
      if(!el.getClientRects().length||style.visibility!=='visible'||style.display==='none')return
      if(el.closest('nav[aria-label="مسارات الاختبار"]'))return
      const bounds=el.getBoundingClientRect()
      if(bounds.width<=1||bounds.height<=1)return
      let bg=[0,0,0,0],reason='',hidden=false
      const ancestors=[]
      for(let current=el;current;current=current.parentElement){
        const css=getComputedStyle(current);ancestors.push([current,css])
        if(+css.opacity===0||css.display==='none'||css.visibility==='hidden')hidden=true
      }
      if(hidden)return
      for(const [current,css] of ancestors){
        if(+css.opacity<1||css.mixBlendMode!=='normal'||css.filter!=='none')reason ||= 'opacity/filter/blend'
        if(bg[3]>=.999)continue
        if(css.backgroundImage!=='none')reason ||= 'background-image'
        if(current instanceof SVGElement && current.tagName.toLowerCase()==='svg' && current.querySelector('rect,path[fill]:not([fill="none"])'))reason ||= 'svg background'
        bg=over(bg,rgba(css.backgroundColor))
      }
      bg=over(bg,[255,255,255,1])
      const fg=over(rgba(fgValue),bg)
      const size=parseFloat(style.fontSize),weight=parseInt(style.fontWeight)||400
      const required=size>=24||(size>=18.6667&&weight>=700)?3:4.5
      const id=el.tagName.toLowerCase()+'.'+(typeof el.className==='string'?el.className:el.getAttribute('class')||'')
      const item={kind,element:id.slice(0,220),text:text.trim().replace(/\s+/g,' ').slice(0,75),fg:fgValue,bg:bg.slice(0,3).map(Math.round),size,weight,required}
      const r=ratio(fg,bg)
      const status=reason?'unresolved':r+1e-7>=required?'pass':'fail'
      const key=JSON.stringify([id,item.text,fgValue,item.bg,size,weight,kind,reason])
      if(seen.has(key))return;seen.add(key)
      result.push({...item,status,ratio:reason?null:Number(r.toFixed(3)),reason:reason||undefined})
    }
    while(walker.nextNode()){
      const node=walker.currentNode,el=node.parentElement
      if(!el)continue
      const range=document.createRange();range.selectNodeContents(node)
      if(![...range.getClientRects()].some(r=>r.width>1&&r.height>1))continue
      const css=getComputedStyle(el)
      record(el,node.textContent,css,el instanceof SVGElement?css.fill:css.color,'text')
    }
    for(const el of document.querySelectorAll('input:not([type="hidden"]),textarea,select')){
      const css=getComputedStyle(el)
      if(el.value&&el.type!=='password')record(el,el.tagName==='SELECT'?el.selectedOptions[0]?.textContent||'':el.value,css,css.color,'field')
      else if(el.placeholder){const placeholder=getComputedStyle(el,'::placeholder');record(el,el.placeholder,placeholder,placeholder.color,'placeholder')}
    }
    return result
  })
}

export function reportContrast(cases) {
  const totals={pass:0,fail:0,unresolved:0},groups=new Map()
  for(const row of cases){
    totals[row.status]++
    if(row.status==='fail'){
      const key=JSON.stringify([row.screen,row.dark,row.element,row.fg,row.bg,row.required])
      const group=groups.get(key)||{screen:row.screen,dark:row.dark,element:row.element,fg:row.fg,bg:row.bg,ratio:row.ratio,required:row.required,text:row.text,count:0}
      group.count++;groups.set(key,group)
    }
  }
  return {totals,failures:[...groups.values()].sort((a,b)=>a.ratio-b.ratio)}
}
