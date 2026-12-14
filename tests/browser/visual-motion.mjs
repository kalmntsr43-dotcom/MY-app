import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
const {chromium}=await import(pathToFileURL(process.env.STAGE3_PLAYWRIGHT).href)
const browser=await chromium.launch({headless:true})
const evidence={motion:[],palettes:[]}
try{
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,reducedMotion:'no-preference'})
  const page=await context.newPage()
  await page.goto('http://127.0.0.1:4173/tests/browser/')
  await page.waitForFunction(()=>typeof window.stage3Snapshot==='function')
  const before=await page.evaluate(()=>window.stage3Snapshot())
  const measure=async(locator,name,property,min,max)=>{
    const durations=await locator.evaluate((el,property)=>getComputedStyle(el)[property].split(',').map(value=>parseFloat(value)*(value.trim().endsWith('ms')?1:1000)),property)
    const ms=Math.max(...durations)
    evidence.motion.push({name,property,ms,min,max})
    assert.ok(ms>=min&&ms<=max,JSON.stringify(evidence.motion.at(-1)))
  }
  await page.getByRole('link',{name:'اختبار الرئيسية',exact:true}).click()
  const sale=page.locator('.daily-gateway-card').first()
  await sale.waitFor()
  await measure(sale,'home shortcut press','transitionDuration',80,140)
  await page.getByRole('link',{name:'اختبار الديون',exact:true}).click()
  const debt=page.locator('.page-debt')
  await debt.waitFor()
  await measure(debt,'debt navigation','animationDuration',120,200)
  const open=page.getByRole('button',{name:'إضافة دين',exact:true}).first()
  await open.click()
  const dialog=page.getByRole('dialog',{name:'إضافة دين مستقل'})
  await dialog.waitFor()
  await measure(dialog,'debt dialog','animationDuration',160,220)
  await measure(dialog.getByRole('button',{name:'إلغاء',exact:true}),'dialog press','transitionDuration',80,140)
  await dialog.getByRole('button',{name:'إلغاء',exact:true}).click()
  await page.getByRole('link',{name:'اختبار التقارير',exact:true}).click()
  const report=page.locator('.page-reports')
  await report.waitFor()
  await measure(report,'report navigation','animationDuration',120,200)
  await page.getByRole('button',{name:'7 أيام',exact:true}).click()
  const bar=page.locator('.report-trend-svg .merchant-trend-bar').first()
  await bar.waitFor({state:'attached'})
  await measure(bar,'report bar opacity','transitionDuration',100,140)
  const probe=await page.evaluate(()=>{
    const root=document.documentElement,prev={dark:root.classList.contains('dark'),palette:root.dataset.palette}
    const div=document.createElement('div');div.style.cssText='position:fixed;pointer-events:none;inset:0 auto auto 0;transition:none!important'
    document.body.append(div)
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d')
    const lum=value=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=value;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].slice(0,3).reduce((n,c,i)=>{const x=c/255;return n+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)},0)}
    const pairs=[
      ['--ds-ink','--ds-canvas',4.5],['--ds-ink','--ds-surface',4.5],['--ds-ink','--ds-surface-soft',4.5],
      ['--ds-muted','--ds-canvas',4.5],['--ds-muted','--ds-surface',4.5],['--ds-muted','--ds-surface-soft',4.5],
      ['--control-ink','--control-primary',4.5],['--control-ink','--control-hover',4.5],['--control-focus','--control-soft',4.5],
      ['--control-focus','--ds-surface',4.5],['--report-sales','--ds-surface',3],['--report-expenses','--ds-surface',3],['--report-profit','--ds-surface',3],
      ['--ds-muted','--day-panel',4.5],['--ds-ink','--day-panel',4.5]
    ]
    const results=[]
    for(const dark of [false,true])for(const palette of ['emerald','ocean','violet','sapphire']){
      root.classList.toggle('dark',dark);root.dataset.palette=palette
      for(const [foreground,background,required] of pairs){
        div.style.color='var('+foreground+')';div.style.backgroundColor='var('+background+')'
        const style=getComputedStyle(div),a=lum(style.color),b=lum(style.backgroundColor)
        results.push({dark,palette,foreground,background,required,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)})
      }
    }
    div.remove();root.classList.toggle('dark',prev.dark);if(prev.palette===undefined)delete root.dataset.palette;else root.dataset.palette=prev.palette
    return results
  })
  evidence.palettes=probe
  assert.equal(probe.length,120)
  assert.deepEqual(probe.filter(row=>row.ratio<row.required),[])
  await page.evaluate(()=>document.documentElement.dataset.motion='off')
  await measure(bar,'app reduced motion','transitionDuration',0,1)
  await measure(bar,'app reduced animation','animationDuration',0,1)
  await page.evaluate(()=>document.documentElement.dataset.motion='on')
  await page.emulateMedia({reducedMotion:'reduce'})
  await measure(bar,'OS reduced motion','transitionDuration',0,1)
  await measure(bar,'OS reduced animation','animationDuration',0,1)
  await measure(report,'OS reduced route motion','animationDuration',0,1)
  assert.deepEqual(await page.evaluate(()=>window.stage3Snapshot()),before)
  console.log('VISUAL-MOTION '+JSON.stringify(evidence.motion))
  console.log('VISUAL-PALETTES '+JSON.stringify({count:probe.length,minText:Math.min(...probe.filter(x=>x.required===4.5).map(x=>x.ratio)),minGraphic:Math.min(...probe.filter(x=>x.required===3).map(x=>x.ratio))}))
}finally{
  await writeFile(join(process.env.DESIGN_BASELINE_DIR,'motion-and-palettes.json'),JSON.stringify(evidence,null,2))
  await browser.close()
}
