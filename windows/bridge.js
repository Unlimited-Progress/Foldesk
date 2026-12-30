window.thumbBase = '/thumb/'
window.webkit = {messageHandlers:{files:{
  async postMessage(data) {
    try {
      const result = await window.go.main.App.Run(data)
      if (data.action !== 'show') receive(data.action === 'choose' ? 'chosen' : 'done',result)
    } catch (error) {
      if (data.action !== 'show') receive('error',String(error))
    }
  }
}}}
window.runtime.EventsOn('progress',value => receive('progress',value))
window.runtime.OnFileDrop((_x,_y,paths) => receive('drop',paths.map(path => path.replaceAll('\\','/'))),false)
