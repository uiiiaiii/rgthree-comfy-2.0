// Minimal local Chrome DevTools transport for product regression tests.
// Launches an isolated headless browser profile so no user browser state is touched.
import {spawn} from "node:child_process";
import {existsSync, mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";

const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].filter(Boolean);

export async function launch(url = process.env.COMFYUI_URL || "http://127.0.0.1:8188") {
  const executable = EDGE_CANDIDATES.find((candidate) => existsSync(candidate));
  if (!executable) throw new Error("No Edge/Chrome executable found. Set EDGE_PATH.");
  const port = Number(process.env.RGTHREE_CDP_PORT || 9339);
  const profile = mkdtempSync(path.join(tmpdir(), "rgthree-product-"));
  const processHandle = spawn(executable, [
    "--headless=new",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--window-size=1500,1000",
    "about:blank",
  ], {stdio: "ignore"});

  let tabs = [];
  for (let i = 0; i < 80; i++) {
    try {
      tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      if (tabs.some((tab) => tab.type === "page")) break;
    } catch {
      // Browser is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const tab = tabs.find((candidate) => candidate.type === "page");
  if (!tab) {
    processHandle.kill();
    throw new Error("Could not connect to headless browser DevTools endpoint.");
  }
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, {once: true});
    ws.addEventListener("error", reject, {once: true});
  });

  let nextId = 1;
  const pending = new Map();
  const events = [];
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const request = pending.get(message.id);
      if (request) {
        pending.delete(message.id);
        message.error ? request.reject(new Error(JSON.stringify(message.error))) : request.resolve(message.result);
      }
    } else {
      events.push(message);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, {resolve, reject});
    ws.send(JSON.stringify({id, method, params}));
  });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Network.enable");
  await send("Page.navigate", {url});

  async function evaluate(expression) {
    const response = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.exceptionDetails) {
      throw new Error("PAGE: " + (response.exceptionDetails.exception?.description ?? response.exceptionDetails.text));
    }
    return response.result.value;
  }

  async function waitFor(expression, timeout = 90000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        if (await evaluate(expression)) return true;
      } catch {
        // Page is still navigating/initializing.
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    throw new Error("TIMEOUT " + expression);
  }

  function errors() {
    return events
      .filter((event) =>
        event.method === "Runtime.exceptionThrown" ||
        (event.method === "Network.responseReceived" && event.params.response.status >= 400) ||
        (event.method === "Runtime.consoleAPICalled" && event.params.type === "error"))
      .map((event) => {
        if (event.method === "Runtime.exceptionThrown") {
          return {exception: event.params.exceptionDetails.exception?.description ?? event.params.exceptionDetails.text};
        }
        if (event.method === "Runtime.consoleAPICalled") {
          return {text: event.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" ").slice(0, 900)};
        }
        return {url: event.params.response.url, status: event.params.response.status};
      });
  }

  return {
    send,
    evaluate,
    waitFor,
    errors,
    events,
    async close() {
      try {
        ws.close();
      } catch {
        // Ignore already-closed sockets.
      }
      processHandle.kill();
    },
  };
}
