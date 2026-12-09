const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ImbrisDesktop", {
  isDesktopApp: () => true,
  openAuthUrl: (url) => {
    if (typeof url === "string" && url.trim()) {
      ipcRenderer.send("imbris:open-auth-url", url);
    }
  },
  onAuthCallback: (handler) => {
    if (typeof handler !== "function") return () => {};
    const listener = (_event, url) => handler(url);
    ipcRenderer.on("imbris:auth-callback", listener);
    return () => ipcRenderer.removeListener("imbris:auth-callback", listener);
  },
  onAuthCancelled: (handler) => {
    if (typeof handler !== "function") return () => {};
    const listener = () => handler();
    ipcRenderer.on("imbris:auth-cancelled", listener);
    return () => ipcRenderer.removeListener("imbris:auth-cancelled", listener);
  },
});
