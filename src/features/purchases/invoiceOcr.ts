import { createWorker, OEM, PSM } from 'tesseract.js'
import workerPath from 'tesseract.js/dist/worker.min.js?url'
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url'
import { tableFromTokens, type InvoiceToken } from './invoiceGeometry'
import type { ImportRow } from './invoiceImport'

/** The document stays in the local browser worker. All engine and language
 * resources are served from this app using pinned npm assets. */
export async function readInvoiceImage(image:File|HTMLCanvasElement):Promise<ImportRow[]>{
  let canvas:HTMLCanvasElement
  if(image instanceof File){
    const bitmap=await createImageBitmap(image)
    try{
      if(bitmap.width*bitmap.height>36_000_000)throw new Error('الصورة كبيرة جداً؛ اختر صورة أوضح وأصغر')
      const scale=Math.min(1,2400/Math.max(bitmap.width,bitmap.height))
      canvas=document.createElement('canvas')
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale))
      const ctx=canvas.getContext('2d')
      if(!ctx)throw new Error('تعذر قراءة الصورة')
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
    }finally{bitmap.close()}
  }else canvas=image
  const worker=await createWorker(['ara','eng'],OEM.LSTM_ONLY,{workerPath,corePath,langPath:new URL('/ocr-models/v1/',window.location.origin).href,workerBlobURL:false})
  try{
    await worker.setParameters({tessedit_pageseg_mode:PSM.SPARSE_TEXT,preserve_interword_spaces:'1'})
    const {data}=await worker.recognize(canvas,{}, {blocks:true,text:true})
    const tokens:InvoiceToken[]=[]
    for(const block of data.blocks||[])for(const paragraph of block.paragraphs)for(const line of paragraph.lines)for(const word of line.words){
      const {x0,y0,x1,y1}=word.bbox
      tokens.push({x:x0,y:(y0+y1)/2,width:x1-x0,height:y1-y0,text:word.text})
    }
    if(!tokens.length)throw new Error('لم يُقرأ نص واضح من الصورة؛ التقطها مجدداً')
    return tableFromTokens(tokens)
  }finally{await worker.terminate()}
}
