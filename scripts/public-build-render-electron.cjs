const { app, BrowserWindow } = require("./electron-muted.cjs");

const [, , targetUrl] = process.argv;
const brand = ["kro", "nos"].join("");
// Each of these starts the shared client with another mode or map.
const pages = ["", "#brid-lab"];

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForGame(window) {
  const deadline = Date.now() + 60000;

  while (Date.now() < deadline) {
    const state = await window.webContents.executeJavaScript(`
      (() => ({
        title: document.title,
        ready: Boolean(document.querySelector(".nativeHud")) && !document.querySelector(".nativeLoading"),
        failed: document.querySelector(".nativeLoading p")?.innerText ?? null,
        brandInDom: document.documentElement.outerHTML.toLowerCase().includes(${JSON.stringify(brand)}),
        sourceDebugAttrCount: document.querySelectorAll("[data-source-plugin], [data-source-layer], [data-source-overlay]").length,
        refAttrCount: document.querySelectorAll("[data-ref-plugin], [data-ref-layer], [data-ref-overlay]").length
      }))()
    `);

    if (state.failed) {
      throw new Error(`the game could not load: ${state.failed}`);
    }

    if (state.ready) {
      return state;
    }

    await delay(250);
  }

  throw new Error("Timed out waiting for the game in the public build.");
}

async function main() {
  if (!targetUrl) {
    throw new Error("usage: public-build-render-electron.cjs <url>");
  }

  const consoleIssues = [];

  await app.whenReady();

  const window = new BrowserWindow({
    width: 1043,
    height: 760,
    show: false,
    webPreferences: {
      contextIsolation: true,
      sandbox: true
    }
  });

  window.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    // A graphics driver's performance notices are not faults.
    if (level >= 2 && !message.includes("GL Driver Message (OpenGL, Performance")) {
      consoleIssues.push({ level, message, line, sourceId });
    }
  });

  window.webContents.on("render-process-gone", (_event, details) => {
    consoleIssues.push({ level: 3, message: `render-process-gone: ${details.reason}` });
  });

  const failedLoad = new Promise((_, reject) => {
    window.webContents.once("did-fail-load", (_event, errorCode, errorDescription, validatedUrl) => {
      reject(new Error(`failed to load ${validatedUrl}: ${errorCode} ${errorDescription}`));
    });
  });

  const states = {};

  for (const page of pages) {
    await window.loadURL("about:blank");
    await Promise.race([window.loadURL(targetUrl + page), failedLoad]);
    const state = await waitForGame(window);
    states[page || "/"] = state;

    if (state.brandInDom) {
      throw new Error(`sanitized public build still shows the brand name in the DOM: ${JSON.stringify(state)}`);
    }

    if (state.sourceDebugAttrCount !== 0) {
      throw new Error(`sanitized public build still exposes data-source debug attrs: ${JSON.stringify(state)}`);
    }
  }

  if (consoleIssues.length > 0) {
    throw new Error(`sanitized public build emitted console errors: ${JSON.stringify(consoleIssues, null, 2)}`);
  }

  console.log(JSON.stringify({ ok: true, targetUrl, states }, null, 2));
}

// app.quit() always reports success, so a failure has to leave through app.exit().
main().then(
  () => app.exit(0),
  (error) => {
    console.error(error);
    app.exit(1);
  }
);
