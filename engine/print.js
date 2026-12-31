import {renderAsync} from 'docx-preview'
import DOMPurify from 'dompurify'
import html2canvas from 'html2canvas'
import {PDFDocument} from 'pdf-lib'
import {jpeg} from './convert.js'

function renderHTML(doc,bytes) {
  const template = doc.createElement('template')
  template.innerHTML = new TextDecoder().decode(bytes)
  const page = template.content.ownerDocument.createElement('main')
  page.append(template.content)
  DOMPurify.sanitize(page, {
    IN_PLACE:true, USE_PROFILES:{html:true},
    FORBID_TAGS:['base','link','meta','iframe','object','embed','video','audio','source','form','input'],
    FORBID_ATTR:['srcset','background','href','autofocus']
  })
  for (const node of page.querySelectorAll('[src]')) {
    if (!/^data:image\/(png|jpeg|webp|gif|bmp);base64,/i.test(node.getAttribute('src'))) {
      node.removeAttribute('src')
    }
  }
  page.style.cssText = 'box-sizing:border-box;width:794px;min-height:1123px;padding:40px;overflow-wrap:anywhere'
  doc.body.append(page)
  return [page]
}

async function capture(pdf,element) {
  const width = element.offsetWidth || 794
  const height = parseFloat(getComputedStyle(element).minHeight) || 1123
  const size = Math.round(height)
  const totalHeight = Math.max(size,element.scrollHeight)
  for (let y=0; y<totalHeight; y+=size) {
    const rendering = html2canvas(element,{
      x:0,y,width,height:size,scale:1.5,backgroundColor:'#fff',logging:false,
      imageTimeout:5000, scrollX:0,scrollY:0
    })
    // WKWebView suppresses the nested frame's onload in a scriptless sandbox.
    // html2canvas checks readyState itself once its load handler has started.
    const clone = element.ownerDocument.querySelector('iframe.html2canvas-container')
    clone?.onload?.()
    const canvas = await rendering
    try {
      const image = await pdf.embedJpg(await jpeg(canvas))
      pdf.addPage([width*.75,size*.75]).drawImage(image,{width:width*.75,height:size*.75})
    } finally {
      canvas.width = 0
    }
  }
}

export async function printDocument(kind,file,progress) {
  const bytes = await file.read()
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox','allow-same-origin')
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;pointer-events:none'
  try {
    const ready = new Promise(resolve => frame.onload = resolve)
    frame.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; font-src data:; style-src \'unsafe-inline\'; frame-src about:; base-uri \'none\'"><style>body{margin:0}img{max-width:100%}</style><body></body>'
    document.body.append(frame)
    await ready
    const doc = frame.contentDocument
    let pages
    if (kind === 'htmlpdf') {
      pages = renderHTML(doc,bytes)
    } else {
      if (bytes[0] !== 80 || bytes[1] !== 75) throw Error('请先将旧版 Word 文档另存为 .docx')
      await renderAsync(bytes,doc.body,doc.body,{
        renderAltChunks:false, useBase64URL:true, inWrapper:false, ignoreLastRenderedPageBreak:false
      })
      pages = [...doc.querySelectorAll('section.docx')]
    }
    if (!pages.length) throw Error('文档没有可转换的页面')
    await doc.fonts.ready
    const pdf = await PDFDocument.create()
    for (const [index,page] of pages.entries()) {
      await capture(pdf,page)
      progress(index+1,pages.length)
    }
    return pdf
  } finally {
    frame.remove()
  }
}
