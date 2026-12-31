const pdfTools = {
  pdfword: ['PDF 转 Word','提取文字到 DOCX，扫描页保留为图片','W','blue'],
  wordpdf: ['Word 转 PDF','将 DOCX 按页面渲染为 PDF','W','blue',['docx']],
  mergePDF: ['合并 PDF','按指定顺序合并多份文件','＋','green'],
  split: ['拆分 PDF','逐页或按指定页码分组，打包为 ZIP','✂','green'],
  pdfjpg: ['PDF 转 JPG','逐页生成图片，多页打包为 ZIP','JPG','amber'],
  jpgpdf: ['图片转 PDF','JPG、PNG、WebP，一图一页','JPG','amber',['jpg','jpeg','png','webp']],
  htmlpdf: ['HTML 转 PDF','渲染静态网页和内嵌图片','</>','red',['html','htm']]
}
const drives = {
  feishu:['飞书云空间','feishu.cn','飞','green'],
  baidu:['百度网盘','pan.baidu.com','百','blue'],
  quark:['夸克网盘','pan.quark.cn','夸','amber']
}
function showHome(key) {
  const cloud = key === 'cloud'
  $('#hero strong').textContent = cloud ? '云盘上传' : 'PDF 工具箱'
  $('#hero p').textContent = cloud ? '在浏览器中登录网盘，点击「上传」并选择本地文件。' : '在本机转换、合并与拆分文档。'
  const cards = $('#cards')
  cards.replaceChildren()
  cards.className = cloud ? 'drives' : ''
  const options = cloud ? drives : {...pdfTools,gallery:['排序后导出 PDF','从文件夹选图，调整页面顺序','图','green']}
  for (const [id,[title,description,mark,tone]] of Object.entries(options)) {
    const button = document.createElement('button')
    button.className = 'card ' + tone
    button.innerHTML = '<span class="sheet">' + escapeText(mark) + '</span><span class="arrow">' +
      (cloud ? '↗' : '→') + '</span><strong>' + title + '</strong><small>' + description + '</small>'
    button.onclick = async () => {
      if (cloud) {
        try { await request({action:'cloud',provider:id}) }
        catch (error) { show('无法打开浏览器',error.message) }
      } else {
        if (id === 'gallery') states.gallery.pdf = true
        switchTab(id)
      }
    }
    cards.append(button)
  }
}

function openTool(key) {
  mode = 'pdf'
  const [title,description,,tone,extensions = ['pdf']] = pdfTools[key]
  const multi = key === 'mergePDF' || key === 'jpgpdf'
  const files = []
  let dest = ''
  let custom = false
  const queue = $('#queue')
  $('#sub').innerHTML = '<button>‹　PDF 工具箱</button>'
  $('#sub button').onclick = () => switchTab('pdf')
  $('h1').textContent = title
  $('#photoOptions').hidden = true
  $('#bottom').replaceChildren()
  $('#tools').innerHTML = '<button class="soft"></button>'
  $('#tools button').onclick = pickFiles
  $('h2').textContent = '输出设置'
  $('#settings').innerHTML = (key === 'split' ?
    '<label for="pages">页码分组</label><input id="pages" placeholder="留空逐页拆分"><p class="hint">例如 1-3, 5, 7-9 将生成三份 PDF</p>' : '') +
    '<label for="docName">文件名</label><input id="docName" maxlength="100" placeholder="自动添加扩展名">' +
    '<div class="label">保存位置</div><button class="path"></button>'
  const location = $('#settings .path')
  const name = $('#docName')
  location.onclick = async () => {
    const [folder] = await choose(false)
    if (folder) {
      custom = true
      dest = folder
      update()
    }
  }
  $('#summary').textContent = description + (['wordpdf','htmlpdf'].includes(key) ? '。输出为图像型 PDF，复杂排版可能有差异。' : '')
  const run = $('#run')
  run.textContent = key === 'mergePDF' ? '合并 PDF' : key === 'split' ? '拆分 PDF' : '开始转换'
  run.onclick = () => convertFiles(key === 'mergePDF' ? 'merge' : key,files,dest,name.value,$('#pages')?.value)
  function update() {
    location.textContent = dest ? basename(dest) : android ? '请选择保存文件夹' : '首个文件所在目录'
    location.title = dest
    run.disabled = !name.value.trim() || files.length < (key === 'mergePDF' ? 2 : 1) || !dest
  }
  name.oninput = update
  async function pickFiles() {
    try {
      const picked = await request({action:'pickDocs',extensions,multi})
      if (!picked?.length) return
      if (!multi) files.length = 0
      const seen = new Map(files.map(file => [file.path,file]))
      for (const file of picked) seen.set(file.path,{...file,read:() => readFile(file)})
      files.splice(0,files.length,...seen.values())
      if (!custom && !android) dest = parent(files[0].path)
      if (!name.value || !multi) name.value = key === 'mergePDF' ? '合并文档' : files[0].name.replace(/\.[^.]+$/,'') +
        ({split:'-拆分',pdfjpg:'-图片',jpgpdf:'-图集'}[key] || '')
      refresh()
    } catch (error) { show('无法选择文件',error.message) }
  }
  function reorder(index,step) {
    const [file] = files.splice(index,1)
    if (step) files.splice(index + step,0,file)
    if (!custom && !android) dest = files.length ? parent(files[0].path) : ''
    refresh()
  }
  function refresh() {
    update()
    $('#stats').textContent = files.length ? files.length + ' 个文件' : ''
    $('#tools button').hidden = !files.length
    $('#tools button').textContent = multi ? '继续添加' : '重新选择'
    queue.className = files.length ? '' : 'empty'
    queue.replaceChildren()
    if (!files.length) {
      queue.innerHTML = '<div class="center"><div class="art">' + $('#hero .art').innerHTML +
        '</div><h3>' + (key === 'mergePDF' ? '选择至少两份 PDF' : '选择 ' + extensions.join(' / ').toUpperCase() + ' 文件') +
        '</h3><p class="hint">' + description + '</p><button class="primary">＋ 选择文件</button></div>'
      queue.querySelector('button').onclick = pickFiles
    }
    files.forEach((file,index) => {
      const row = document.createElement('div')
      row.className = 'row ' + tone
      row.innerHTML = '<div class="thumb"><b>' + (index+1) + '</b></div><div class="info"><div class="title">' +
        escapeText(file.name) + '</div><div class="meta">' + (file.size >= 0 ? (file.size/1048576).toFixed(2)+' MB' : '') + '</div></div>'
      const actions = document.createElement('div')
      actions.className = 'controls'
      if (multi) actions.append(control('上移','arrow.up',() => reorder(index,-1),!index),
        control('下移','arrow.down',() => reorder(index,1),index === files.length-1))
      actions.append(control('移出列表','xmark',() => reorder(index,0)))
      row.append(actions)
      queue.append(row)
    })
  }
  refresh()
}

function decodeChunk(data) {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i=0;i<binary.length;i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}
async function readFile(file) {
  const chunks = []
  let offset = 0
  for (;;) {
    const part = await request({action:'docRead',path:file.path,offset})
    const bytes = decodeChunk(part.data)
    chunks.push(bytes)
    offset += bytes.length
    if (part.done) break
    if (!bytes.length) throw Error('无法继续读取 ' + file.name)
  }
  if (file.size >= 0 && offset !== file.size) throw Error('文件大小已变更，请重新选择')
  if (chunks.length === 1) return chunks[0]
  return new Uint8Array(await new Blob(chunks).arrayBuffer())
}
async function saveFile(dest,name,bytes) {
  const chunk = 512 * 1024
  if (!bytes.length) throw Error('转换结果为空')
  try {
    for (let offset=0;offset<bytes.length;offset+=chunk) {
      const end = Math.min(offset+chunk,bytes.length)
      let binary = ''
      for (let i=offset;i<end;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,Math.min(i+8192,end)))
      const result = await request({action:'docSave',dest,name,data:btoa(binary),offset,done:end === bytes.length})
      if (end === bytes.length) return result
    }
  } catch (error) {
    await request({action:'docAbort'}).catch(() => {})
    throw error
  }
}
function exportPhotos() {
  const {generation,items,dest,name} = state
  const photos = items.map(({id,filename}) => ({
    name:filename,
    read:async () => decodeChunk((await request({action:'galleryRead',generation,id})).data)
  }))
  return convertFiles('jpgpdf',photos,dest,name)
}
async function convertFiles(kind,files,dest,name,range) {
  if (pending || converting) return
  converting = true
  show('正在本地处理…','准备文档',[])
  progress.hidden = false
  progress.removeAttribute('value')
  try {
    if (!window.convertLocal) await new Promise((resolve,reject) => {
      const script = document.createElement('script')
      script.onload = resolve
      script.onerror = () => reject(Error('无法加载本地转换组件'))
      script.src = 'engine/bundle.js'
      document.head.append(script)
    })
    const {bytes,ext} = await window.convertLocal(kind,files,{range,progress(current,total) {
      progress.max = total
      progress.value = current
      $('#details').textContent = current + ' / ' + total
    }})
    $('#details').textContent = '正在写入文件…'
    const suffix = '.' + ext
    const base = name.trim()
    const result = await saveFile(dest,base.toLowerCase().endsWith(suffix) ? base : base+suffix,bytes)
    show('已保存 ' + ext.toUpperCase(),displayPath(result),[
      ['完成'],['云盘上传',() => switchTab('cloud')],[revealLabel,() => reveal([result])]
    ],'checkmark.circle.fill')
  } catch (error) {
    show('转换失败',error.message,undefined,'exclamationmark.circle')
  } finally {
    converting = false
  }
}

for (const button of $('nav').children) button.onclick = () => switchTab(button.dataset.page)
switchTab('pdf')
