import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { AppState, RpApi } from '../shared/types';

const api: RpApi = {
  getState: () => ipcRenderer.invoke('getState'),
  addProject: () => ipcRenderer.invoke('addProject'),
  renameProject: (id, name) => ipcRenderer.invoke('renameProject', id, name),
  removeProject: (id) => ipcRenderer.invoke('removeProject', id),
  createSession: (input) => ipcRenderer.invoke('createSession', input),
  removeSession: (id) => ipcRenderer.invoke('removeSession', id),
  renameSession: (id, title, ticket, ticketOff) => ipcRenderer.invoke('renameSession', id, title, ticket, ticketOff),
  selectSession: (id) => ipcRenderer.invoke('selectSession', id),
  setView: (view) => ipcRenderer.send('setView', view),
  setWorkPath: (id, pick) => ipcRenderer.invoke('setWorkPath', id, pick),
  relaunch: () => ipcRenderer.send('relaunch'),
  platform: process.platform,
  setChromeTheme: (theme) => ipcRenderer.send('setChromeTheme', theme),
  readClipboard: () => ipcRenderer.invoke('readClipboard'),
  writeClipboard: (text) => ipcRenderer.send('writeClipboard', text),
  startPlan: (input) => ipcRenderer.invoke('startPlan', input),
  stopPlan: (id) => ipcRenderer.invoke('stopPlan', id),
  draftPipeline: (description) => ipcRenderer.invoke('draftPipeline', description),
  removePlan: (id) => ipcRenderer.invoke('removePlan', id),
  readPlanOverview: (id) => ipcRenderer.invoke('readPlanOverview', id),
  markPlanSeen: (id) => ipcRenderer.send('markPlanSeen', id),
  openInIde: (base, ref) => ipcRenderer.invoke('openInIde', base, ref),
  defaultPipelines: () => ipcRenderer.invoke('defaultPipelines'),
  postJiraComment: (ticket, markdown) => ipcRenderer.invoke('postJiraComment', ticket, markdown),
  searchConversations: (query) => ipcRenderer.invoke('searchConversations', query),
  setOpenProjects: (ids) => ipcRenderer.invoke('setOpenProjects', ids),
  ensureRunning: (id, cols, rows) => ipcRenderer.invoke('ensureRunning', id, cols, rows),
  restart: (id) => ipcRenderer.invoke('restart', id),
  write: (id, data) => ipcRenderer.send('write', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('resize', id, cols, rows),
  gitInfo: (cwd) => ipcRenderer.invoke('gitInfo', cwd),
  gitDiff: (cwd, change) => ipcRenderer.invoke('gitDiff', cwd, change),
  gitLog: (cwd) => ipcRenderer.invoke('gitLog', cwd),
  gitShow: (cwd, hash) => ipcRenderer.invoke('gitShow', cwd, hash),
  setProjectColor: (id, color) => ipcRenderer.invoke('setProjectColor', id, color),
  listConversations: () => ipcRenderer.invoke('listConversations'),
  resumeConversation: (conversation) => ipcRenderer.invoke('resumeConversation', conversation),
  testNotification: () => ipcRenderer.invoke('testNotification'),
  onChime: (cb) => {
    const handler = (_e: IpcRendererEvent, kind: 'done' | 'needs') => cb(kind);
    ipcRenderer.on('chime', handler);
    return () => ipcRenderer.removeListener('chime', handler);
  },
  listSkills: () => ipcRenderer.invoke('listSkills'),
  saveSettings: (settings, secrets) => ipcRenderer.invoke('saveSettings', settings, secrets),
  refreshWork: () => ipcRenderer.invoke('refreshWork'),
  openExternal: (url) => ipcRenderer.invoke('openExternal', url),
  runRoutine: (id) => ipcRenderer.invoke('runRoutine', id),
  openPath: (p) => ipcRenderer.invoke('openPath', p),
  onData: (cb) => {
    const handler = (_e: IpcRendererEvent, id: string, data: string) => cb(id, data);
    ipcRenderer.on('data', handler);
    return () => ipcRenderer.removeListener('data', handler);
  },
  onState: (cb) => {
    const handler = (_e: IpcRendererEvent, state: AppState) => cb(state);
    ipcRenderer.on('state', handler);
    return () => ipcRenderer.removeListener('state', handler);
  },
  onFocusSession: (cb) => {
    const handler = (_e: IpcRendererEvent, id: string) => cb(id);
    ipcRenderer.on('focusSession', handler);
    return () => ipcRenderer.removeListener('focusSession', handler);
  },
};

contextBridge.exposeInMainWorld('rp', api);
