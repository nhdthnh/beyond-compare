const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('native', {
  core: (method, args, token) => ipcRenderer.invoke('core', method, args, token),
  cancel: token => ipcRenderer.send('cancel', token),
  pick: (kind, def) => ipcRenderer.invoke('pick', kind, def),
  saveAs: (def, filters) => ipcRenderer.invoke('saveAs', def, filters),
  trash: paths => ipcRenderer.invoke('trash', paths),
  reveal: p => ipcRenderer.invoke('reveal', p),
  clipboard: text => ipcRenderer.invoke('clipboard', text),
  pathOf: file => webUtils.getPathForFile(file),
  onProgress: fn => ipcRenderer.on('progress', (_e, p) => fn(p)),
  update: {
    info: () => ipcRenderer.invoke('update:info'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    onState: fn => ipcRenderer.on('update', (_e, s) => fn(s)),
  },
  onOpen: fn => ipcRenderer.on('open', (_e, p) => fn(p)),
});
