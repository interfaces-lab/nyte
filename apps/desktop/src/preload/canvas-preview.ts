import { contextBridge, ipcRenderer } from "electron";
import { CANVAS_PREVIEW_CHANNELS } from "../shared/canvas-preview.ts";
import type { CanvasPreviewBridge } from "../shared/canvas-preview.ts";

const preview: CanvasPreviewBridge = {
  preview: (request) => ipcRenderer.invoke(CANVAS_PREVIEW_CHANNELS.preview, request),
  cancel: (id) => ipcRenderer.send(CANVAS_PREVIEW_CHANNELS.cancel, id),
};

contextBridge.exposeInMainWorld("nyteCanvasPreview", preview);
