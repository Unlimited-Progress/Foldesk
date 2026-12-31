const $ = selector => document.querySelector(selector)
const android = /Android/i.test(navigator.userAgent)
const windows = /Windows/i.test(navigator.userAgent)
const symbols = {
  'arrow.up':'↑','arrow.down':'↓',xmark:'×','folder.badge.plus':'+',folder:'▤',
  'doc.zipper':'▥','chevron.right':'›','arrow.up.arrow.down':'↕',
  'checkmark.circle.fill':'✓','exclamationmark.circle':'!'
}
function icon(key) {
  const data = window.icons?.[key]
  if (data) return '<i aria-hidden="true" style="mask-image:url(data:image/png;base64,' + data + ')"></i>'
  return symbols[key] ? '<b aria-hidden="true">' + symbols[key] + '</b>' : ''
}
const escapeText = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const basename = path => path.split('/').pop() || '/'
function parent(path) {
  if (android && path.split('/').length <= 3) return path
  const directory = path.slice(0,path.lastIndexOf('/'))
  if (windows && directory.endsWith(':')) return directory + '/'
  return directory || '/'
}
const revealLabel = android || windows ? '打开结果' : '在访达中显示'
const displayPath = path => android ? path.replace(/^\/\d+\//,'') : path
const tabs = {
  unpack: ['archivebox','批量解压','压缩包','一键解压','选择压缩包所在的文件夹','读取当前目录中的 ZIP、7z、RAR、CBZ 和 TAR 等压缩包'],
  merge: ['square.stack','排序合并','图片文件夹','重命名并合并','拖入多个图片文件夹','按文件夹顺序合并，组内按文件名自然排序'],
  gallery: ['photo.stack','图片排序','图片排序','按顺序重命名','选择或拖入图片文件夹','包含子文件夹中的图片，默认按修改时间从早到晚排列'],
  pack: ['shippingbox','压缩打包','待压缩文件夹','压缩为 ZIP','选择要压缩的文件夹','将整个文件夹及其中的文件打包为 ZIP']
}
const states = {
  unpack:{items:[],dest:''},
  merge:{items:[],dest:'',name:'合并图片',digits:4},
  gallery:{items:[],dest:'',name:'排序图片',digits:4,generation:0,cancelMode:'keep',slots:[]},
  pack:{items:[],dest:''}
}
if (android || windows) {
  if (android) tabs.unpack[5] = '读取当前目录中的 ZIP、CBZ 压缩包'
  tabs.merge[4] = '选择图片文件夹'
  tabs.gallery[4] = '选择图片文件夹'
}
let converting = false
let mode = 'merge'
let state = states.merge
let pending
let dragging
const dialog = $('#status')
const progress = $('progress')
const total = () => mode === 'gallery' ? state.items.length : state.items.reduce((n,item) => n + item.count,0)
const renaming = () => mode === 'merge' || mode === 'gallery'
const number = n => String(n).padStart(Math.max(state.digits,String(total()).length),'0')
const paths = () => state.items.map(item => item.path)
const post = data => window.webkit.messageHandlers.files.postMessage(data)

function receive(event, value) {
  if (event === 'drop') {
    if (!$('#home').hidden || mode === 'pdf') return
    if (!pending && !$('dialog[open]')) add(value)
  } else if (event === 'progress') {
    progress.value = value[0]
    $('#details').textContent = value[1] || value[0] + ' / ' + progress.max
  } else if (pending) {
    const job = pending
    pending = null
    if (!converting) dialog.close()
    if (event === 'error') job.reject(new Error(value))
    else job.resolve(value)
  }
}
function request(data, title, max) {
  if (pending) return Promise.reject(new Error('请等待当前操作完成'))
  if (title) {
    show(title,'',[])
    progress.hidden = false
    progress.removeAttribute('value')
    if (max) progress.max = max
  }
  return new Promise((resolve,reject) => {
    pending = {resolve,reject}
    try {
      post(data)
    } catch (error) {
      pending = null
      dialog.close()
      reject(error)
    }
  })
}
function show(title, detail, choices = [['知道了']], symbol = '') {
  $('#message').innerHTML = (symbol ? icon(symbol) : '') + escapeText(title)
  $('#details').textContent = detail
  progress.hidden = true
  $('#actions').replaceChildren()
  choices.forEach(([label,action],i) => {
    const button = document.createElement('button')
    button.textContent = label
    if (i === choices.length-1) button.className = 'primary'
    button.onclick = () => { dialog.close(); action?.() }
    $('#actions').append(button)
  })
  dialog.showModal()
}
dialog.oncancel = e => { if (pending || converting) e.preventDefault() }
async function choose(multi) {
  try {
    return await request({action:'choose',multi})
  } catch (error) {
    show('无法选择文件夹',error.message)
    return []
  }
}
const reveal = paths => post({action:'show',paths})
function switchTab(key) {
  if (pending || converting) return
  closeGallery?.()
  closeGallery = null
  $('#queue').onscroll = null
  const page = pdfTools[key] ? 'pdf' : ({pack:'unpack',merge:'gallery'}[key] || key)
  const nav = $('nav')
  for (const [i,button] of [...nav.children].entries()) {
    button.setAttribute('aria-pressed',button.dataset.page === page)
    if (button.dataset.page === page) nav.style.setProperty('--index',i)
  }
  const home = key === 'pdf' || key === 'cloud'
  $('#home').hidden = !home
  $('main').hidden = home
  window.scrollTo(0,0)
  if (home) return showHome(key)
  if (pdfTools[key]) return openTool(key)
  mode = key
  state = states[key]
  render()
}
function chooseEntries(folder,entries,initial = []) {
  const picker = $('#folderPicker')
  const search = $('#pickerSearch')
  const list = $('#pickerList')
  const all = $('#selectAll')
  const confirm = $('#pickerConfirm')
  const selected = new Set(initial)
  const importing = mode === 'merge'
  const names = entries.map(path => basename(path).normalize().toLowerCase())
  let matches = entries
  const pageSize = 100
  $('#pickerTitle').textContent = importing ? '选择子文件夹' : '选择压缩包'
  $('#pickerParent').textContent = displayPath(folder)
  search.value = ''
  picker.returnValue = 'cancel'

  function updateCount() {
    $('#pickerCount').textContent = '已选 ' + selected.size + ' / ' + entries.length
    $('#selectNone').disabled = !selected.size
    confirm.disabled = !selected.size
    confirm.textContent = importing ? '导入所选' : '应用选择'
  }

  function showPage(start = 0) {
    const rows = document.createDocumentFragment()
    const end = start + pageSize
    for (const path of matches.slice(start,end)) {
      const row = document.createElement('label')
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.value = path
      box.checked = selected.has(path)
      row.append(box,basename(path))
      rows.append(row)
    }
    if (matches.length > end) {
      const more = document.createElement('button')
      more.textContent = '显示更多（剩余 ' + (matches.length-end) + ' 项）'
      more.onclick = () => {
        more.remove()
        showPage(end)
      }
      rows.append(more)
    }
    list.append(rows)
  }

  search.oninput = () => {
    const query = search.value.trim().normalize().toLowerCase()
    matches = query ? entries.filter((_,i) => names[i].includes(query)) : entries
    all.textContent = query ? '全选匹配项' : '全选'
    all.disabled = !matches.length
    list.textContent = matches.length ? '' : '没有匹配的名称'
    list.scrollTop = 0
    showPage()
  }
  list.onchange = event => {
    const box = event.target
    if (box.checked) selected.add(box.value)
    else selected.delete(box.value)
    updateCount()
  }
  all.onclick = () => {
    for (const path of matches) selected.add(path)
    for (const box of list.querySelectorAll('input')) box.checked = true
    updateCount()
  }
  $('#selectNone').onclick = () => {
    selected.clear()
    for (const box of list.querySelectorAll('input')) box.checked = false
    updateCount()
  }
  $('#pickerCancel').onclick = () => picker.close('cancel')
  confirm.onclick = () => picker.close('apply')
  search.oninput()
  updateCount()
  picker.showModal()
  return new Promise(resolve => {
    picker.onclose = () => {
      resolve(picker.returnValue === 'apply' ? entries.filter(path => selected.has(path)) : [])
      list.replaceChildren()
      picker.onclose = null
      search.oninput = null
      list.onchange = null
      all.onclick = null
      $('#selectNone').onclick = null
    }
  })
}

async function add(folders, expand = false) {
  if (!folders.length) return
  if (folders.length > 1 && mode !== 'merge') {
    show('请一次选择一个文件夹', tabs[mode][4])
    return
  }
  const folder = folders[0]
  try {
    if (mode === 'merge') {
      if (expand) {
        const children = await request({action:'folders',paths:folders},'正在列出子文件夹…')
        if (!children.length) {
          show('没有子文件夹','如需导入当前目录的图片，请使用「添加图片文件夹」。')
          return
        }
        folders = await chooseEntries(folder,children)
        if (!folders.length) return
      }
      const found = await request({action:'scan',paths:folders,keep:paths()},'正在读取图片…')
      if (!found.length) {
        show('没有找到图片',expand ? '请检查所选目录下的子文件夹。也可以直接添加图片所在的文件夹。':'请添加含有 WebP、JPG、PNG 等图片的文件夹。')
        return
      }
      const groups = new Map(state.items.map(item => [item.path,item]))
      for (const item of found) groups.set(item.path,item)
      state.items = Array.from(groups.values())
      if (!state.dest) state.dest = parent(found[0].path)
    } else if (mode === 'gallery') {
      const generation = state.generation + 1
      const items = await request({action:'photos',paths:folders,generation},'正在读取图片时间…')
      if (!items.length) {
        show('没有找到图片','请选择含有 WebP、JPG、PNG 等图片的文件夹。')
        return
      }
      for (const item of items) item.filename = basename(item.name)
      Object.assign(state,{items,generation,folder,order:'modified',time:'modified'})
      if (!state.custom) state.dest = parent(folder)
      sortPhotos()
    } else if (mode === 'unpack') {
      const files = await request({action:'list',paths:folders},'正在查找压缩包…')
      if (!files.length) {
        show('没有找到压缩包','请选择直接存放压缩包的文件夹。')
        return
      }
      state.folder = folder
      state.archives = files
      state.items = files.slice()
      if (!state.custom) state.dest = folder
    } else {
      state.items = [{path:folder}]
      if (!state.custom) state.dest = parent(folder)
    }
    render()
  } catch (error) { show('读取失败',error.message) }
}
async function pick(expand = false) {
  await add(await choose(mode === 'merge' && !expand),expand)
}
function move(from,to) {
  if (from === to) return
  const [item] = state.items.splice(from,1)
  state.items.splice(to,0,item)
  renderQueue()
}
function control(label,symbol,action,disabled = false) {
  const button = document.createElement('button')
  button.title = label
  button.setAttribute('aria-label',label)
  button.innerHTML = icon(symbol)
  button.disabled = disabled
  button.onclick = action
  return button
}
function sortPhotos() {
  const descending = state.order.endsWith('-desc')
  const key = state.order.split('-')[0]
  if (key !== 'name') state.time = key
  const names = new Intl.Collator('zh-CN',{numeric:true})
  state.items.sort((a,b) => {
    const difference = key === 'name' ? 0 : (a[key] - b[key]) * (descending ? -1 : 1)
    return difference || names.compare(a.filename,b.filename) || a.id - b.id
  })
  state.base = state.items
  state.batch = null
  state.slots = []
  state.anchor = null
  state.start = 0
}

let closeGallery
function renderPhotos(queue,position) {
  const {base} = state
  let slots = state.slots
  const selected = new Set(slots.filter(Boolean))
  $('#stats').textContent = base.length + ' 张'
  $('#stats').title = state.folder
  $('#photoOptions').hidden = false
  const cancelMode = $('#cancelMode')
  cancelMode.value = state.cancelMode
  cancelMode.onchange = () => {
    state.cancelMode = cancelMode.value
    if (state.cancelMode === 'compact') {
      slots = slots.filter(Boolean)
      state.slots = slots
    }
    updateSelection()
  }
  $('#clearPhotos').onclick = () => {
    if (state.batch) {
      state.batch = null
      paint()
      selectionBar()
      return
    }
    slots.length = 0
    selected.clear()
    state.anchor = null
    updateSelection()
  }
  const order = document.createElement('select')
  order.setAttribute('aria-label','图片排序方式')
  order.innerHTML = '<option disabled value="manual">手动排序</option>' +
    '<option value="modified">修改时间 · 早到晚</option><option value="modified-desc">修改时间 · 晚到早</option>' +
    (android ? '' : '<option value="created">创建时间 · 早到晚</option><option value="created-desc">创建时间 · 晚到早</option>') +
    '<option value="name">文件名 · 自然排序</option>'
  order.value = state.order
  order.onchange = () => {
    state.order = order.value
    sortPhotos()
    renderQueue()
    queue.scrollTop = 0
  }
  $('#tools').prepend(order)
  queue.className = 'gallery'
  const grid = document.createElement('div')
  grid.className = 'photoGrid'
  queue.append(grid)
  const date = new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
  let moving = null

  function removePhotos() {
    const removed = state.batch || selected
    const keep = item => !removed.has(item)
    const start = state.items.slice(0,state.start).filter(keep).length
    state.items = state.items.filter(keep)
    state.base = base.filter(keep)
    // 移除图片后收紧编号，同时保留未移除图片的手动排序和空位。
    state.slots = state.items.slice(start).map(item => selected.has(item) ? item : null)
    while (state.slots.length && !state.slots.at(-1)) state.slots.pop()
    state.start = state.slots.length ? start : 0
    state.anchor = null
    state.batch = null
    const scroll = queue.scrollTop
    renderQueue()
    queue.scrollTop = scroll
    summary()
  }

  function updateSelection() {
    while (slots.length && !slots[slots.length-1]) slots.pop()
    if (!selected.size) state.start = 0
    const rest = base.filter(item => !selected.has(item))
    let next = 0
    state.items = base.map((_,index) => slots[index-state.start] || rest[next++])
    paint()
    selectionBar()
  }

  function selectionBar() {
    const bar = $('#bottom')
    const clear = $('#clearPhotos')
    clear.textContent = state.batch ? '取消多选' : '全部取消'
    clear.disabled = !state.batch && !selected.size
    cancelMode.disabled = order.disabled = !!state.batch
    summary()
    if (state.batch) {
      $('#nextPhoto').textContent = '批量选择'
      bar.innerHTML = '<span id="batchCount"></span><button id="removePhotos">移出排序</button>'
      $('#removePhotos').onclick = removePhotos
      updateBatchCount()
      return
    }
    const count = selected.size
    const gap = slots.indexOf(null)
    const next = state.start + (gap < 0 ? slots.length : gap)
    const nextPosition = next < total() ? next+1 : slots.length+1
    $('#nextPhoto').textContent = count === total() ? '已全部选中' : '下次点击 → ' + number(nextPosition)
    if (!count) {
      bar.innerHTML = '<span>点击排序，长按滑动可多选</span><button class="soft">批量选择</button>'
      bar.querySelector('button').onclick = () => {
        state.batch = new Set()
        selectionBar()
      }
      return
    }
    bar.innerHTML = '<span>已选 ' + count + ' 张</span>' +
      '<form>移到第 <input aria-label="起始位置" type="number" min="1" max="' + (total()-count+1) + '" required> 位' +
      '<button class="soft">移动</button></form><button id="removePhotos">移出排序</button>'
    $('#removePhotos').onclick = removePhotos
    const input = bar.querySelector('input')
    input.value = state.items.findIndex(item => selected.has(item)) + 1
    bar.querySelector('form').onsubmit = event => {
      event.preventDefault()
      placePhotos(selected,input.valueAsNumber - 1)
    }
  }

  function updateBatchCount() {
    $('#batchCount').textContent = '已选 ' + state.batch.size + ' 张 · 保留原文件'
    $('#removePhotos').disabled = !state.batch.size
  }

  function placePhotos(group,position) {
    const movingItems = state.items.filter(item => group.has(item))
    const rest = state.items.filter(item => !group.has(item))
    state.items = rest.slice(0,position).concat(movingItems,rest.slice(position))
    state.order = 'manual'
    state.base = state.items
    state.start = position
    state.slots = movingItems
    state.anchor = null
    renderQueue(position)
  }

  function select(item,range) {
    if (!range && selected.has(item)) {
      const position = slots.indexOf(item)
      if (state.cancelMode === 'keep') slots[position] = null
      else slots.splice(position,1)
      selected.delete(item)
      state.anchor = null
    } else {
      let additions = [item]
      if (range && state.anchor) {
        const from = base.indexOf(state.anchor)
        const to = base.indexOf(item)
        additions = base.slice(Math.min(from,to),Math.max(from,to)+1)
        if (from > to) additions.reverse()
      }
      let next = 0
      for (const photo of additions) {
        if (selected.has(photo)) continue
        while (slots[next]) next++
        slots[next++] = photo
        selected.add(photo)
      }
      if (state.start + slots.length > base.length) state.start = 0
      state.anchor = item
    }
    updateSelection()
  }

  function createTile(item) {
    const tile = document.createElement('button')
    tile.className = 'photo'
    tile.draggable = !android
    tile.title = item.name + (android ? '' : '\n创建时间 ' + date.format(item.created)) + '\n修改时间 ' + date.format(item.modified)
    const image = document.createElement('img')
    image.loading = 'lazy'
    image.draggable = false
    image.alt = '预览不可用'
    image.src = (window.thumbBase || 'tuxu://thumb/') + state.generation + '/' + item.id
    const caption = document.createElement('span')
    caption.textContent = item.filename
    const stamp = document.createElement('small')
    stamp.textContent = date.format(item[state.time])
    tile.append(image,caption,stamp)
    tile.onclick = event => {
      if (held && event.detail) return
      if (!state.batch) return select(item,event.shiftKey)
      if (state.batch.has(item)) state.batch.delete(item)
      else state.batch.add(item)
      paint()
      updateBatchCount()
    }
    tile.ondragstart = event => {
      if (held || state.batch) {
        event.preventDefault()
        return
      }
      stopPress()
      moving = selected.has(item) ? selected : new Set([item])
      event.dataTransfer.setData('text/plain',String(item.id))
      event.dataTransfer.effectAllowed = 'move'
    }
    tile.ondragover = event => {
      if (!moving || moving.has(item)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      tile.classList.toggle('before',event.clientX < tile.getBoundingClientRect().left + tile.offsetWidth/2)
      tile.classList.add('target')
    }
    tile.ondragleave = () => tile.classList.remove('target')
    tile.ondragend = () => {
      moving = null
      queue.querySelector('.target')?.classList.remove('target')
    }
    tile.ondrop = event => {
      event.preventDefault()
      if (!moving || moving.has(item)) return
      const boundary = state.items.indexOf(item) + (tile.classList.contains('before') ? 0 : 1)
      const position = state.items.slice(0,boundary).filter(photo => !moving.has(photo)).length
      placePhotos(moving,position)
    }
    return tile
  }
  // 只保留视口前后各两行，滚动占位与 CSS 网格使用同一行高。
  let visible = new Map()
  let columns, stride, firstRow
  let press, held = false
  let holdTimer, scrollFrame

  function stopPress() {
    clearTimeout(holdTimer)
    cancelAnimationFrame(scrollFrame)
    press = null
  }

  function extendSelection(index) {
    if (index === press.end) return
    const {start,previous} = press
    const low = Math.min(start,index)
    const high = Math.max(start,index)
    // 只更新端点滑过的区间，回滑时恢复这次长按前的选中状态。
    for (let i = Math.min(index,press.end); i <= Math.max(index,press.end); i++) {
      const item = state.items[i]
      if (previous.has(item) || (i >= low && i <= high)) state.batch.add(item)
      else state.batch.delete(item)
    }
    press.end = index
    paint()
    updateBatchCount()
  }

  function followPointer() {
    const bounds = queue.getBoundingClientRect()
    const speed = press.y < bounds.top+30 ? -9 : press.y > bounds.bottom-30 ? 9 : 0
    const before = queue.scrollTop
    if (speed) queue.scrollTop += speed
    const x = Math.max(bounds.left+4,Math.min(press.x,bounds.right-4))
    const y = Math.max(bounds.top+4,Math.min(press.y,bounds.bottom-4))
    const row = Math.max(0,Math.floor((queue.scrollTop+y-bounds.top)/stride))
    const column = Math.min(columns-1,Math.floor((x-bounds.left)*columns/grid.clientWidth))
    extendSelection(Math.min(total()-1,row*columns+column))
    if (queue.scrollTop !== before) scrollFrame = requestAnimationFrame(followPointer)
  }

  grid.oncontextmenu = event => event.preventDefault()
  grid.onpointerdown = event => {
    if (event.button !== 0 || event.isPrimary === false) return
    const tile = event.target.closest('.photo')
    if (!tile) return
    stopPress()
    held = false
    const start = Number(tile.dataset.number)-1
    press = {start,end:start,id:event.pointerId,x:event.clientX,y:event.clientY}
    holdTimer = setTimeout(() => {
      held = true
      if (event.isTrusted) grid.setPointerCapture(press.id)
      state.batch ||= new Set()
      press.previous = new Set(state.batch)
      state.batch.add(state.items[start])
      selectionBar()
      paint()
    },350)
  }
  grid.onpointermove = event => {
    if (!press || event.pointerId !== press.id) return
    if (!held) {
      if (Math.hypot(event.clientX-press.x,event.clientY-press.y) > 8) stopPress()
      return
    }
    press.x = event.clientX
    press.y = event.clientY
    cancelAnimationFrame(scrollFrame)
    followPointer()
  }
  grid.onpointerup = grid.onpointercancel = stopPress
  grid.onlostpointercapture = event => { if (event.target === grid) stopPress() }
  grid.onpointerleave = () => { if (!held) stopPress() }
  grid.addEventListener('touchmove',event => {
    if (press && held && event.cancelable) event.preventDefault()
  },{passive:false})

  function paint() {
    firstRow = Math.max(0,Math.min(Math.floor(queue.scrollTop / stride),Math.ceil(base.length/columns)-1) - 2)
    const rows = Math.ceil(queue.clientHeight / stride) + 5
    const start = firstRow * columns
    const end = Math.min(start + rows * columns, base.length)
    const next = new Map()
    for (let i = start; i < end; i++) {
      const item = state.items[i]
      const tile = visible.get(item) || createTile(item)
      tile.dataset.number = number(i+1)
      tile.setAttribute('aria-pressed',(state.batch || selected).has(item))
      next.set(item,tile)
    }
    for (const [item,tile] of visible) {
      if (!next.has(item)) tile.remove()
    }
    let cursor = grid.firstChild
    for (const tile of next.values()) {
      if (tile !== cursor) grid.insertBefore(tile,cursor)
      cursor = tile.nextSibling
    }
    visible = next
    grid.style.paddingTop = (4 + firstRow * stride) + 'px'
    grid.style.paddingBottom = (4 + Math.ceil((base.length-end)/columns) * stride) + 'px'
  }
  function layout() {
    const style = getComputedStyle(grid)
    columns = Math.max(1,style.gridTemplateColumns.split(' ').length)
    stride = parseFloat(style.gridAutoRows) + parseFloat(style.rowGap)
    paint()
  }
  selectionBar()
  layout()
  if (position != null) {
    const rowTop = Math.floor(position / columns) * stride
    if (rowTop < queue.scrollTop || rowTop + stride > queue.scrollTop + queue.clientHeight) {
      queue.scrollTop = rowTop
      paint()
    }
  }
  const galleryResize = new ResizeObserver(layout)
  galleryResize.observe(queue,{box:'border-box'})
  closeGallery = () => {
    galleryResize.disconnect()
    stopPress()
  }
  queue.onscroll = () => {
    if (Math.max(0,Math.floor(queue.scrollTop / stride)-2) !== firstRow) paint()
  }
}

function renderQueue(position) {
  const queue = $('#queue')
  const items = state.items
  closeGallery?.()
  closeGallery = null
  $('#cancelMode').onchange = null
  $('#clearPhotos').onclick = null
  queue.onscroll = null
  $('#photoOptions').hidden = true
  queue.replaceChildren()
  queue.className = items.length ? '' : 'empty'
  const merging = mode === 'merge'
  $('#stats').textContent = items.length ? (merging ? items.length + ' 组 · ' + total() + ' 张' : items.length + ' 个') : ''
  $('#tools').replaceChildren()
  $('#bottom').replaceChildren()
  if (!items.length) {
    queue.innerHTML = '<div class="center"><div class="art">' + '<div class="paper"><div class="scene"></div></div>'.repeat(3) +
      '</div><h3>' + tabs[mode][4] + '</h3><p class="hint">' + tabs[mode][5] +
      '</p><button class="primary">' + icon('folder.badge.plus') + (merging ? '添加图片文件夹' : '选择文件夹') + '</button>' +
      (merging ? '<button class="link">从父目录选择子文件夹' + icon('chevron.right') + '</button>' : '') + '</div>'
    queue.querySelector('button').onclick = () => pick()
    if (merging) queue.querySelector('.link').onclick = () => pick(true)
    return
  }
  if (merging) {
    const sort = control('按文件夹名称升序排列','arrow.up.arrow.down',() => {
      items.sort((a,b) => basename(a.path).localeCompare(basename(b.path),'zh-CN',{numeric:true}))
      renderQueue()
    })
    sort.append('按名称')
    const fromParent = document.createElement('button')
    fromParent.textContent = '从父目录选'
    fromParent.onclick = () => pick(true)
    $('#tools').append(sort,fromParent)
  } else if (mode === 'unpack') {
    const filter = document.createElement('button')
    filter.textContent = '选择压缩包'
    filter.onclick = async () => {
      const chosen = await chooseEntries(state.folder,state.archives.map(file => file.path),paths())
      if (!chosen.length) return
      const selected = new Set(chosen)
      state.items = state.archives.filter(file => selected.has(file.path))
      render()
    }
    $('#tools').append(filter)
  }
  const addMore = control('选择文件夹','folder.badge.plus',() => pick())
  addMore.append(merging ? '添加' : '重新选择')
  addMore.className = 'soft'
  $('#tools').append(addMore)
  if (mode === 'gallery') {
    renderPhotos(queue,position)
    return
  }
  let start = 1
  const width = Math.max(state.digits || 0,String(merging ? total() : 0).length)
  items.forEach((item,index) => {
    const row = document.createElement('div')
    row.className = 'row'
    const end = start + item.count - 1
    const info = merging ? item.count + ' 张 · ' + item.first + (item.count > 1 ? ' … ' + item.last : '') : item.size || displayPath(item.path)
    const fileIcon = mode === 'unpack' && !window.icons?.['doc.zipper']
      ? '<b>' + escapeText(item.path.split('.').pop().toUpperCase()) + '</b>'
      : icon(mode === 'unpack' ? 'doc.zipper':'folder')
    const preview = item.thumb ? '<img draggable="false" class="thumb" src="data:image/png;base64,' + item.thumb + '">' :
      '<div class="thumb">' + fileIcon + '</div>'
    row.innerHTML = (merging ? '<div class="grip"></div>' : '') + preview +
      '<div class="info"><div class="title">' + escapeText(basename(item.path)) + '</div><div class="meta">' + escapeText(info) + '</div></div>' +
      (merging ? '<div class="range">' + String(start).padStart(width,'0') + ' – ' + String(end).padStart(width,'0') + '</div>' : '')
    row.title = item.path
    start = end + 1
    const controls = document.createElement('div')
    controls.className = 'controls'
    if (merging) {
      row.draggable = true
      row.ondragstart = event => { dragging = index; event.dataTransfer.setData('text/plain',String(index)) }
      row.ondragover = event => {
        if (dragging == null) return
        event.preventDefault()
        row.classList.add('over')
      }
      row.ondragleave = () => row.classList.remove('over')
      row.ondragend = () => { dragging = null; queue.querySelectorAll('.over').forEach(el => el.classList.remove('over')) }
      row.ondrop = event => {
        event.preventDefault()
        if (dragging != null) move(dragging,index)
        dragging = null
        row.classList.remove('over')
      }
      controls.append(control('上移','arrow.up',() => move(index,index-1),index===0),
                      control('下移','arrow.down',() => move(index,index+1),index===items.length-1))
    }
    controls.append(control('移出列表','xmark',() => {
      items.splice(index,1)
      if (!items.length && !state.custom) state.dest = ''
      render()
    }))
    row.append(controls)
    queue.append(row)
  })
  const clear = document.createElement('button')
  clear.textContent = '清空列表'
  clear.onclick = () => { state.items = []; state.dest = ''; state.custom = false; render() }
  $('#bottom').append(merging ? '拖动或点击箭头调整文件夹顺序' : '移出列表会保留原文件',clear)
}
function summary() {
  const count = total()
  const line = (label,text) => '<div class="summary">' + label + '<strong>' + escapeText(text) + '</strong></div>'
  const ready = state.items.length > 0
  $('#run').disabled = !ready || !!state.batch || (renaming() && !state.name.trim())
  if (mode === 'gallery' && state.pdf) {
    $('#summary').innerHTML = line('PDF 页数',count + ' 页') + '按当前顺序导出所有保留的图片，每张一页。'
  } else if (renaming()) {
    $('#summary').innerHTML = line('编号预览',number(1) + ' – ' + number(count || 9)) + line('输出图片',count + ' 张')
  } else if (mode === 'unpack') {
    $('#summary').innerHTML = line('待解压',state.items.length + ' 个压缩包') + '每个压缩包解压到独立文件夹，重名时自动添加序号。'
  } else {
    $('#summary').innerHTML = line('压缩格式','ZIP') + (ready ? line('文件名',basename(paths()[0])+'.zip') : '') + '重名时自动添加序号。'
  }
}
function render() {
  const sub = $('#sub')
  sub.replaceChildren()
  for (const key of renaming() ? ['gallery','merge'] : ['unpack','pack']) {
    const button = document.createElement('button')
    button.textContent = key === 'gallery' ? '逐张排序' : key === 'merge' ? '按文件夹合并' : tabs[key][1]
    button.setAttribute('aria-pressed',key === mode)
    button.onclick = () => switchTab(key)
    sub.append(button)
  }
  $('#run').onclick = runFiles
  $('h1').textContent = tabs[mode][2]
  $('h2').innerHTML = icon('slider.horizontal.3') + '输出设置'
  renderQueue()
  const merging = renaming()
  $('#settings').innerHTML = (mode === 'gallery' ?
    '<label for="format">输出格式</label><select id="format"><option value="folder">图片文件夹</option><option value="pdf">PDF 文档</option></select>' : '') + (merging ?
    '<label for="name">新文件夹名称</label><input id="name" maxlength="100" placeholder="输入文件夹名称">' +
    '<label for="digits">编号位数</label><select id="digits"><option value="1">自动补齐（从 1 开始）</option><option value="3">3 位（001）</option><option value="4">4 位（0001）</option><option value="5">5 位（00001）</option><option value="6">6 位（000001）</option></select>' : '') +
    '<div class="label">保存位置</div><button class="path">' + icon('folder') + '<span></span>' + icon('chevron.right') + '</button>' +
    (merging ? '<p class="meta">可混排 JPG、PNG、WebP、HEIC 等格式</p><p class="meta">复制原图，保留各自格式</p>' : '')
  if (merging) {
    if (mode === 'gallery') {
      $('#format').value = state.pdf ? 'pdf' : 'folder'
      $('#format').onchange = e => { state.pdf = e.target.value === 'pdf'; render() }
      if (state.pdf) {
        $('label[for="name"]').textContent = 'PDF 文件名'
        $('#name').placeholder = '输入文件名'
        $('#digits').hidden = $('label[for="digits"]').hidden = true
        $('#settings').querySelectorAll('.meta').forEach(el => el.remove())
      }
    }
    $('#name').value = state.name
    $('#name').oninput = e => { state.name = e.target.value; summary() }
    $('#digits').value = state.digits
    $('#digits').onchange = e => { state.digits = Number(e.target.value); renderQueue(); summary() }
  }
  const defaultLocation = mode === 'unpack' ? '压缩包所在目录' : android ? '源文件夹内' : '源文件夹同级目录'
  $('#settings .path span').textContent = state.dest ? basename(state.dest) : defaultLocation
  $('#settings .path').title = state.dest || '选择保存位置'
  $('#settings .path').onclick = async () => {
    const [folder] = await choose(false)
    if (folder) { state.dest = folder; state.custom = true; render() }
  }
  $('#run').innerHTML = state.pdf ? '导出 PDF' : icon(tabs[mode][0]) + tabs[mode][3]
  summary()
}
async function runFiles() {
  if (state.pdf) return exportPhotos()
  const data = {action:mode,dest:state.dest,name:state.name,digits:state.digits}
  if (mode === 'gallery') {
    data.order = state.items.map(item => item.id)
    data.generation = state.generation
  }
  else data.paths = paths()
  try {
    const result = await request(data, {merge:'正在合并图片…',gallery:'正在按顺序复制图片…',unpack:'正在解压…',pack:'正在压缩…'}[mode],renaming() ? total() : state.items.length)
    const choices = [['完成']]
    if (mode === 'unpack') {
      const {paths:folders,errors} = result
      if (folders.length) {
        choices.push([revealLabel,() => reveal(folders)],['添加到排序合并',() => { switchTab('merge'); add(folders) }])
      }
      show('已解压 ' + folders.length + ' 个，失败 ' + errors.length + ' 个',errors.join('\n') || displayPath(state.dest),choices,errors.length ? 'exclamationmark.circle':'checkmark.circle.fill')
    } else {
      choices.push([revealLabel,() => reveal([result])])
      if (renaming()) choices.push(['去压缩',() => { switchTab('pack'); add([result]) }])
      const title = mode === 'gallery' ? '已按顺序重命名 ' : '已合并 '
      show(renaming() ? title + total() + ' 张图片' : '压缩完成',displayPath(result),choices,'checkmark.circle.fill')
    }
  } catch (error) { show('操作失败',error.message,undefined,'exclamationmark.circle') }
}
$('#local').innerHTML = icon('lock') + '本地处理'
