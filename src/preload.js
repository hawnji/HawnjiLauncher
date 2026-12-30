const { contextBridge, ipcRenderer } = require('electron');

const actions = ['state', 'check', 'install', 'cancel', 'uninstall', 'play', 'folder', 'github', 'outside', 'download', 'choose-folder'];
contextBridge.exposeInMainWorld('mglp', {
  call: (name, id) => (actions.includes(name) ? ipcRenderer.invoke(name, id) : Promise.resolve({ error: 'Unknown action.' })),
  onState: (fn) => { ipcRenderer.on('state', (_e, s) => fn(s)); },
  onToast: (fn) => { ipcRenderer.on('toast', (_e, t) => fn(t)); }
});
