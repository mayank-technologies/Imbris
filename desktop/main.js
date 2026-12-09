const { app, BrowserWindow, Menu, ipcMain, session, shell } = require("electron");
const path = require("node:path");

const IMBRIS_URL = "https://imbris.vercel.app";
const SUPABASE_ORIGIN = "https://pfblkhotgrsabagnyxgn.supabase.co";
const PROTOCOL_SCHEME = "imbris";
const CALLBACK_PREFIX = `${PROTOCOL_SCHEME}://auth-callback`;

let splashWindow = null;
let mainWindow = null;
let pendingCallbackUrl = null;
let pageLoaded = false;
let awaitingAuthResult = false;
let cancelTimer = null;
let splashFallbackTimer = null;

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(PROTOCOL_SCHEME, process.execPath, [
      path.resolve(process.argv[1]),
    ]);
  }
} else {
  app.setAsDefaultProtocolClient(PROTOCOL_SCHEME);
}

function getProtocolUrlFromArgv(argv) {
  if (!Array.isArray(argv)) return null;
  return (
    argv.find(
      (arg) =>
        typeof arg === "string" &&
        arg.toLowerCase().startsWith(`${PROTOCOL_SCHEME}://`)
    ) || null
  );
}

function normalizeAuthorizeUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      host.endsWith(".supabase.co") &&
      parsed.pathname.startsWith("/auth/v1/authorize")
    ) {
      const currentRedirect = parsed.searchParams.get("redirect_to");
      if (!currentRedirect || !currentRedirect.startsWith(CALLBACK_PREFIX)) {
        parsed.searchParams.set("redirect_to", CALLBACK_PREFIX);
      }
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function isAllowedInAppHost(hostname) {
  const host = (hostname || "").toLowerCase();
  return (
    host === "imbris.vercel.app" ||
    host.endsWith(".imbris.vercel.app") ||
    host.endsWith(".supabase.co")
  );
}

function isOAuthExternalUrl(urlObj) {
  const host = urlObj.hostname.toLowerCase();
  const isAuthAuthorize =
    host.endsWith(".supabase.co") &&
    urlObj.pathname.startsWith("/auth/v1/authorize");
  return host === "accounts.google.com" || isAuthAuthorize;
}

function openExternalAuth(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return;
  try {
    const normalized = normalizeAuthorizeUrl(rawUrl.trim());
    const parsed = new URL(normalized);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return;
    awaitingAuthResult = true;
    if (cancelTimer) {
      clearTimeout(cancelTimer);
      cancelTimer = null;
    }
    shell.openExternal(parsed.toString());
  } catch {
    // Ignore invalid external URL
  }
}

function flushPendingCallback() {
  if (!pendingCallbackUrl || !pageLoaded || !mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  const url = pendingCallbackUrl;
  pendingCallbackUrl = null;
  awaitingAuthResult = false;
  if (cancelTimer) {
    clearTimeout(cancelTimer);
    cancelTimer = null;
  }
  mainWindow.webContents.send("imbris:auth-callback", url);
  mainWindow.webContents
    .executeJavaScript(
      `if (typeof window.__handleAndroidAuthCallback === "function") { window.__handleAndroidAuthCallback(${JSON.stringify(
        url
      )}); } else { window.__pendingAndroidAuthCallback = ${JSON.stringify(url)}; }`
    )
    .catch(() => {});
}

function handleDeepLink(url) {
  if (!url || typeof url !== "string") return;
  if (!url.toLowerCase().startsWith(`${PROTOCOL_SCHEME}://`)) return;
  awaitingAuthResult = false;
  if (cancelTimer) {
    clearTimeout(cancelTimer);
    cancelTimer = null;
  }
  pendingCallbackUrl = url;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
  flushPendingCallback();
}

function buildOfflineHtml() {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Imbris Intelligence</title>
<style>
  body {
    margin: 0;
    min-height: 100vh;
    background: #0C1222;
    color: #F8FAFC;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 32px;
  }
  .card { max-width: 420px; }
  h1 { font-size: 22px; margin: 0 0 10px; font-weight: 700; }
  p { color: #94A3B8; font-size: 14px; line-height: 1.5; margin: 0 0 24px; }
  button {
    background: #C96A3D;
    color: #FFFFFF;
    border: none;
    border-radius: 10px;
    padding: 12px 28px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }
  button:hover { background: #b55a30; }
</style>
</head>
<body>
  <div class="card">
    <h1>Unable to connect to Imbris</h1>
    <p>Check your internet connection and click Retry to reload your Imbris Intelligence workspace.</p>
    <button onclick="window.location.href='${IMBRIS_URL}'">Retry</button>
  </div>
</body>
</html>`;
}

function closeSplash() {
  if (splashFallbackTimer) {
    clearTimeout(splashFallbackTimer);
    splashFallbackTimer = null;
  }
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.close();
  }
  splashWindow = null;
}

function revealMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
    mainWindow.show();
    mainWindow.focus();
  }
  closeSplash();
}

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 400,
    height: 290,
    frame: false,
    resizable: false,
    movable: true,
    center: true,
    alwaysOnTop: true,
    backgroundColor: "#0C1222",
    icon: path.join(__dirname, "assets", "icon.ico"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  splashWindow.loadFile(path.join(__dirname, "splash.html"));
  splashWindow.on("closed", () => {
    splashWindow = null;
  });

  splashFallbackTimer = setTimeout(() => {
    revealMainWindow();
  }, 8000);
}

function createMainWindow() {
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 880,
    minHeight: 580,
    show: false,
    title: "Imbris Intelligence",
    backgroundColor: "#0C1222",
    autoHideMenuBar: true,
    icon: path.join(__dirname, "assets", "icon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      v8CacheOptions: "bypassHeatCheck",
      backgroundThrottling: false,
    },
  });

  mainWindow.webContents.userAgent = `${mainWindow.webContents.userAgent} ImbrisDesktopApp/1.0`;

  mainWindow.once("ready-to-show", () => {
    revealMainWindow();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (isOAuthExternalUrl(parsed)) {
        openExternalAuth(url);
        return { action: "deny" };
      }
      if (isAllowedInAppHost(parsed.hostname)) {
        return { action: "allow" };
      }
    } catch {
      // Fall through to external
    }
    shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === `${PROTOCOL_SCHEME}:`) {
        event.preventDefault();
        handleDeepLink(url);
        return;
      }
      if (isOAuthExternalUrl(parsed)) {
        event.preventDefault();
        openExternalAuth(url);
        return;
      }
      if (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        isAllowedInAppHost(parsed.hostname)
      ) {
        return;
      }
      event.preventDefault();
      shell.openExternal(url);
    } catch {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on("did-finish-load", () => {
    const currentUrl = mainWindow.webContents.getURL();
    if (currentUrl.startsWith(IMBRIS_URL)) {
      pageLoaded = true;
      flushPendingCallback();
    }
    revealMainWindow();
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, _desc, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (validatedURL && validatedURL.startsWith("data:")) return;
    pageLoaded = false;
    mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildOfflineHtml())}`);
    revealMainWindow();
  });

  mainWindow.on("focus", () => {
    if (awaitingAuthResult && !pendingCallbackUrl) {
      if (cancelTimer) clearTimeout(cancelTimer);
      cancelTimer = setTimeout(() => {
        if (awaitingAuthResult && !pendingCallbackUrl && mainWindow && !mainWindow.isDestroyed()) {
          awaitingAuthResult = false;
          mainWindow.webContents.send("imbris:auth-cancelled");
        }
      }, 800);
    }
  });

  mainWindow.on("closed", () => {
    closeSplash();
    mainWindow = null;
    pageLoaded = false;
  });

  mainWindow.loadURL(IMBRIS_URL);
}

ipcMain.on("imbris:open-auth-url", (_event, url) => {
  openExternalAuth(url);
});

app.on("second-instance", (_event, argv) => {
  const deepLinkUrl = getProtocolUrlFromArgv(argv);
  if (deepLinkUrl) {
    handleDeepLink(deepLinkUrl);
    return;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.on("open-url", (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});

app.whenReady().then(() => {
  try {
    session.defaultSession.preconnect({ url: IMBRIS_URL, numSockets: 4 });
    session.defaultSession.preconnect({ url: SUPABASE_ORIGIN, numSockets: 2 });
  } catch {
    // Ignore preconnect unavailability
  }

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents.getURL();
    const isImbris = url.startsWith(IMBRIS_URL);
    if (
      isImbris &&
      (permission === "media" ||
        permission === "clipboard-read" ||
        permission === "notifications")
    ) {
      callback(true);
      return;
    }
    callback(false);
  });

  const coldStartUrl = getProtocolUrlFromArgv(process.argv);
  if (coldStartUrl) {
    pendingCallbackUrl = coldStartUrl;
  }

  createSplashWindow();
  createMainWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
