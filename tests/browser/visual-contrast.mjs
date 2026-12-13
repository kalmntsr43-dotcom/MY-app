// Browser-computed contrast audit; no business writes and no external URLs.
// Report unresolved backgrounds separately; a gradient is not a flat color.
export async function measureContrast(page) {
  await page.evaluate(()=>window.scrollTo({top:0,left:0,behavior:'instant'}))
  const records=await page.evaluate(()=>{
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
    function record(el,text,style,fgValue,kind,rects){
      if(!text.trim()||el.closest('script,style,template,noscript,[hidden]'))return
      if(el.closest('button:disabled,input:disabled,select:disabled,textarea:disabled,[aria-disabled="true"]'))return
      if(!el.getClientRects().length||style.visibility!=='visible'||style.display==='none')return
      if(el.closest('nav[aria-label="مسارات الاختبار"]'))return
      // Closed details descendants can have layout rectangles in Chromium but
      // are not painted. The open barcode state is audited separately.
      for(let current=el;current;current=current.parentElement){
        if(current.matches('details:not([open])')&&!current.querySelector(':scope > summary')?.contains(el))return
      }
      const bounds=el.getBoundingClientRect()
      if(bounds.width<=1||bounds.height<=1)return
      let bg=[0,0,0,0],hidden=false
      const reasons=new Set()
      const ancestors=[]
      for(let current=el;current;current=current.parentElement){
        const css=getComputedStyle(current);ancestors.push([current,css])
        if(+css.opacity===0||css.display==='none'||css.visibility==='hidden')hidden=true
      }
      if(hidden)return
      for(const [current,css] of ancestors){
        if(+css.opacity<1||css.mixBlendMode!=='normal'||css.filter!=='none')reasons.add('opacity/filter/blend')
        if(bg[3]>=.999)continue
        if(css.backgroundImage!=='none')reasons.add('background-image')
        if(current instanceof SVGElement && current.tagName.toLowerCase()==='svg' && current.querySelector('rect,path[fill]:not([fill="none"])'))reasons.add('svg background')
        bg=over(bg,rgba(css.backgroundColor))
      }
      bg=over(bg,[255,255,255,1])
      const fg=over(rgba(fgValue),bg)
      const size=parseFloat(style.fontSize),weight=parseInt(style.fontWeight)||400
      const required=size>=24||(size>=18.6667&&weight>=700)?3:4.5
      const id=el.tagName.toLowerCase()+'.'+(typeof el.className==='string'?el.className:el.getAttribute('class')||'')
      const item={kind,element:id.slice(0,220),text:text.trim().replace(/\s+/g,' ').slice(0,75),fg:fgValue,bg:bg.slice(0,3).map(Math.round),size,weight,required}
      const reason=[...reasons].sort().join(', ')
      const r=ratio(fg,bg)
      const status=reason?'unresolved':r+1e-7>=required?'pass':'fail'
      const key=JSON.stringify([id,item.text,fgValue,item.bg,size,weight,kind,reason])
      if(seen.has(key))return;seen.add(key)
      const areas=(rects||[bounds]).map(r=>({x:r.x+scrollX,y:r.y+scrollY,w:r.width,h:r.height}))
      result.push({...item,status,ratio:reason?null:Number(r.toFixed(3)),reason:reason||undefined,foreground:rgba(fgValue),areas:reason==='background-image'||reason==='svg background'?areas:undefined})
    }
    while(walker.nextNode()){
      const node=walker.currentNode,el=node.parentElement
      if(!el)continue
      const range=document.createRange();range.selectNodeContents(node)
      if(![...range.getClientRects()].some(r=>r.width>1&&r.height>1))continue
      const css=getComputedStyle(el)
      record(el,node.textContent,css,el instanceof SVGElement?css.fill:css.color,'text',[...range.getClientRects()])
    }
    for(const el of document.querySelectorAll('input:not([type="hidden"]),textarea,select')){
      const css=getComputedStyle(el)
      if(el.value&&el.type!=='password')record(el,el.tagName==='SELECT'?el.selectedOptions[0]?.textContent||'':el.value,css,css.color,'field')
      else if(el.placeholder){const placeholder=getComputedStyle(el,'::placeholder');record(el,el.placeholder,placeholder,placeholder.color,'placeholder')}
    }
    return result
  })
  // Sample the rendered gradient under text, without changing computed color,
  // layout, background, borders, or currentColor-based decoration. Do not
  // assert opacity/filter/blend or SVG overlays from this approximation.
  const candidates=records.filter(row=>['background-image','svg background'].includes(row.reason)&&row.kind==='text'&&row.areas?.length)
  if(candidates.length){
    const png=await page.screenshot({fullPage:true,animations:'disabled',scale:'css',style:'* { -webkit-text-fill-color:transparent !important; text-shadow:none !important; } svg text { fill:transparent !important; }'})
    const sampled=await page.evaluate(async ({base64,candidates})=>{
      const img=new Image();img.src='data:image/png;base64,'+base64;await img.decode()
      const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height
      const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0)
      const data=ctx.getImageData(0,0,canvas.width,canvas.height).data
      const lum=rgb=>[.2126,.7152,.0722].reduce((sum,w,i)=>{const x=rgb[i]/255;return sum+w*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)},0)
      return candidates.map(row=>{
        let min=Infinity,count=0
        for(const area of row.areas){
          if(area.x<0||area.y<0||area.x+area.w>canvas.width||area.y+area.h>canvas.height)continue
          for(const u of [.1,.3,.5,.7,.9])for(const v of [.2,.5,.8]){
            const x=Math.min(canvas.width-1,Math.max(0,Math.floor(area.x+area.w*u))),y=Math.min(canvas.height-1,Math.max(0,Math.floor(area.y+area.h*v))),i=(y*canvas.width+x)*4
            const bg=[data[i],data[i+1],data[i+2]]
            const fg=bg.map((c,j)=>row.foreground[j]*row.foreground[3]+c*(1-row.foreground[3]))
            const a=lum(fg),b=lum(bg);min=Math.min(min,(Math.max(a,b)+.05)/(Math.min(a,b)+.05));count++
          }
        }
        return count?{ratio:Number(min.toFixed(3)),status:min>=row.required?'pass':'fail',method:'rendered-background-samples',samples:count}:null
      })
    },{base64:png.toString('base64'),candidates:candidates.map(({areas,foreground,required})=>({areas,foreground,required}))})
    candidates.forEach((row,i)=>{if(sampled[i]){Object.assign(row,sampled[i]);row.reason=undefined}})
  }
  for(const row of records){delete row.foreground;delete row.areas}
  return records
}

export function reportContrast(cases) {
  const totals={pass:0,fail:0,unresolved:0},groups=new Map(),methods={flat:0,sampled:0},unresolvedReasons={}
  for(const row of cases){
    totals[row.status]++
    if(row.method==='rendered-background-samples')methods.sampled++
    else if(row.status!=='unresolved')methods.flat++
    else unresolvedReasons[row.reason]=(unresolvedReasons[row.reason]||0)+1
    if(row.status==='fail'){
      const key=JSON.stringify([row.screen,row.dark,row.element,row.fg,row.bg,row.required])
      const group=groups.get(key)||{screen:row.screen,dark:row.dark,element:row.element,fg:row.fg,bg:row.bg,ratio:row.ratio,required:row.required,text:row.text,count:0}
      group.count++;groups.set(key,group)
    }
  }
  return {totals,methods,unresolvedReasons,failures:[...groups.values()].sort((a,b)=>a.ratio-b.ratio)}
}
