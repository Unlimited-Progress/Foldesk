import {PDFDocument} from 'pdf-lib'
import JSZip from 'jszip'
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {WorkerMessageHandler} from 'pdfjs-dist/legacy/build/pdf.worker.mjs'
import {Document, ImageRun, Packer, Paragraph, TextRun} from 'docx'
import {printDocument} from './print.js'

// Run PDF.js in this WebView with the same local bundle on all platforms.
globalThis.pdfjsWorker = {WorkerMessageHandler}

function resource(name) {
  const data = PDF_RESOURCES[name]
  if (typeof data !== 'string') throw Error('缺少 PDF 字体资源')
  return Uint8Array.from(atob(data), c => c.charCodeAt(0))
}

class CMaps {
  async fetch({name}) {
    return {cMapData: resource(name + '.bcmap'), isCompressed: true}
  }
}
class Fonts {
  async fetch({filename}) {
    return resource(filename)
  }
}

const pdfResult = async pdf => ({ext: 'pdf', bytes: await pdf.save()})
const zipResult = async zip => ({ext: 'zip', bytes: await zip.generateAsync({type:'uint8array'})})

async function loadPDF(file) {
  const source = await PDFDocument.load(await file.read())
  if (!source.getPageCount()) throw Error('PDF 没有可用页面')
  return source
}

async function merge(files, progress) {
  const pdf = await PDFDocument.create()
  for (const [index,file] of files.entries()) {
    const source = await loadPDF(file)
    for (const page of await pdf.copyPages(source,source.getPageIndices())) pdf.addPage(page)
    progress(index+1,files.length)
  }
  return pdfResult(pdf)
}

function pageGroups(range, count) {
  if (!range.trim()) return Array.from({length:count}, (_,i) => [i+1,i+1])
  const groups = range.split(/[,，]/).map(part => {
    const match = part.trim().match(/^(\d+)(?:\s*[-–—]\s*(\d+))?$/)
    if (!match) throw Error('请输入页码或范围，例如 1-3, 5, 7-9')
    const start = Number(match[1])
    const end = Number(match[2] || match[1])
    if (start < 1 || start > end || end > count) throw Error('页码范围无效，本文件共 ' + count + ' 页')
    return [start,end]
  })
  return groups
}

async function split(file, range, progress) {
  const source = await loadPDF(file)
  const groups = pageGroups(range,source.getPageCount())
  const zip = new JSZip()
  for (const [index,[start,end]] of groups.entries()) {
    const pdf = await PDFDocument.create()
    const indices = Array.from({length:end-start+1}, (_,i) => start-1+i)
    for (const page of await pdf.copyPages(source,indices)) pdf.addPage(page)
    const label = start === end ? start : start+'-'+end
    zip.file(String(index+1).padStart(4,'0') + '_p' + label + '.pdf',await pdf.save())
    progress(index+1,groups.length)
  }
  return zipResult(zip)
}

export async function jpeg(canvas) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .94))
  if (!blob) throw Error('无法生成图片，请降低文件分辨率后再试')
  return new Uint8Array(await blob.arrayBuffer())
}

async function embed(pdf,file) {
  const bytes = await file.read()
  const jpg = bytes[0] === 255 && bytes[1] === 216
  const png = bytes[0] === 137 && bytes[1] === 80
  // Keep the original compressed image for JPEG without EXIF orientation.
  if (jpg && bytes[3] !== 225 && !new TextDecoder('latin1').decode(bytes.subarray(0,1024)).includes('Exif')) {
    return pdf.embedJpg(bytes)
  }
  if (png) return pdf.embedPng(bytes)
  const image = new Image()
  const url = URL.createObjectURL(new Blob([bytes]))
  try {
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    const scale = Math.min(1,4096/Math.max(image.naturalWidth,image.naturalHeight))
    canvas.width = Math.max(1,Math.round(image.naturalWidth*scale))
    canvas.height = Math.max(1,Math.round(image.naturalHeight*scale))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(image,0,0,canvas.width,canvas.height)
    const data = await jpeg(canvas)
    canvas.width = 0
    return pdf.embedJpg(data)
  } catch {
    throw Error('无法解码 ' + file.name + '，请先转换为 JPG 或 PNG')
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function imagesToPDF(files, progress) {
  const pdf = await PDFDocument.create()
  for (const [index,file] of files.entries()) {
    const image = await embed(pdf,file)
    const {width,height} = image.scaleToFit(842,842)
    pdf.addPage([width,height]).drawImage(image,{width,height})
    progress(index+1,files.length)
  }
  return pdfResult(pdf)
}

async function renderPage(page) {
  const natural = page.getViewport({scale:1})
  const scale = Math.min(2,3072/Math.max(natural.width,natural.height))
  const viewport = page.getViewport({scale})
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  try {
    await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise
    return await jpeg(canvas)
  } finally {
    canvas.width = 0
  }
}

async function wordSection(page) {
  const {width,height} = page.getViewport({scale:1})
  const {items} = await page.getTextContent()
  const lines = []
  let line = ''
  let lastY
  let fontSize = 11
  function flush() {
    if (line.trim()) {
      const text = new TextRun({text:line,size:Math.round(2*fontSize)})
      lines.push(new Paragraph({children:[text],spacing:{after:0}}))
    }
    line = ''
  }
  for (const item of items) {
    if (!item.str) {
      if (item.hasEOL) flush()
      continue
    }
    const y = item.transform[5]
    if (Math.abs(y-lastY) > fontSize*.6) flush()
    if (!line) fontSize = Math.min(48,Math.max(7,item.height))
    line += item.str
    lastY = y
    if (item.hasEOL) flush()
  }
  flush()
  if (!lines.length) {
    // A scan has no editable text layer. Preserve its visual page without claiming OCR.
    const scale = Math.min(690/width,940/height)
    const image = new ImageRun({type:'jpg', data:await renderPage(page),
      transformation:{width:Math.round(width*scale),height:Math.round(height*scale)}})
    lines.push(new Paragraph({children:[image]}))
  }
  return {properties:{page:{margin:{top:640,right:640,bottom:640,left:640}}},children:lines}
}

async function readPDF(kind,file,progress) {
  const task = getDocument({
    data:await file.read(), isEvalSupported:false, useWorkerFetch:false,
    CMapReaderFactory:CMaps, StandardFontDataFactory:Fonts
  })
  try {
    const pdf = await task.promise
    const sections = []
    const zip = new JSZip()
    for (let i=1;i<=pdf.numPages;i++) {
      const page = await pdf.getPage(i)
      if (kind === 'pdfword') sections.push(await wordSection(page))
      else {
        const bytes = await renderPage(page)
        if (pdf.numPages === 1) {
          progress(1,1)
          return {ext:'jpg',bytes}
        }
        zip.file(String(i).padStart(4,'0')+'.jpg',bytes)
      }
      page.cleanup()
      progress(i,pdf.numPages)
    }
    if (kind === 'pdfjpg') return zipResult(zip)
    const doc = new Document({sections})
    return {ext:'docx',bytes:new Uint8Array(await Packer.toArrayBuffer(doc))}
  } finally {
    await task.destroy()
  }
}

window.convertLocal = async (kind, files, {range='',progress=()=>{}} = {}) => {
  if (!files.length) throw Error('请先选择文件')
  try {
    switch (kind) {
      case 'merge': return await merge(files,progress)
      case 'split': return await split(files[0],range,progress)
      case 'pdfjpg':
      case 'pdfword': return await readPDF(kind,files[0],progress)
      case 'jpgpdf': return await imagesToPDF(files,progress)
      case 'wordpdf':
      case 'htmlpdf': return await pdfResult(await printDocument(kind,files[0],progress))
      default: throw Error('不支持该转换类型')
    }
  } catch (error) {
    if (/encrypted|password/i.test(error.message)) throw Error('请先解除 PDF 密码保护')
    throw error
  }
}
