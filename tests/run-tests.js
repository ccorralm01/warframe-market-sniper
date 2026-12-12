// Pruebas automatizadas de WFMarket Sniper.
// Uso: node tests/run-tests.js
// No necesitan navegador real: simulan chrome.*, fetch, alarmas y el reloj.

const fs = require("fs");
const vm = require("vm");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const rules = require(path.join(ROOT, "trade-rules.js"));

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  [ok] ${name}`);
  } else {
    failed += 1;
    failures.push(`${name}${detail ? `: ${detail}` : ""}`);
    console.log(`  [FAIL] ${name}${detail ? `: ${detail}` : ""}`);
  }
}

function equal(name, actual, expected) {
  check(name, Object.is(actual, expected), `esperado ${JSON.stringify(expected)}, recibido ${JSON.stringify(actual)}`);
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function jsonResponse(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => data };
}

function makeItems(count = 12) {
  return Array.from({ length: count }, (_, i) => ({
    id: `item-${i}`,
    slug: `item_${i}`,
    tradable: true,
    i18n: {
      es: { name: `Objeto ${i}` },
      en: { name: `Item ${i}` }
    }
  }));
}

function makeOrder(id, itemId, type, platinum, extra = {}) {
  return {
    id,
    itemId,
    type,
    platinum,
    user: { status: "ingame", ingameName: "Vendedor", ...(extra.user || {}) },
    createdAt: "2026-01-01T00:00:00.000Z",
    ...extra
  };
}

// ---------------------------------------------------------------------------
// 1. Manifest, archivos y traducciones
// ---------------------------------------------------------------------------
console.log("\nManifest y archivos");

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
const popupHtml = fs.readFileSync(path.join(ROOT, "popup.html"), "utf8");
const backgroundSource = fs.readFileSync(path.join(ROOT, "background.js"), "utf8");
const contentSource = fs.readFileSync(path.join(ROOT, "content.js"), "utf8");

equal("manifest_version es 3", manifest.manifest_version, 3);
equal("default_locale es en", manifest.default_locale, "en");
check("el nombre usa localización del manifest", manifest.name === "__MSG_extName__", manifest.name);

for (const file of [
  "background.js", "content.js", "i18n.js", "trade-rules.js", "popup.html", "popup.js", "popup.css",
  "offscreen.html", "offscreen.js", "icon.png", "icon16.png", "icon32.png", "icon48.png", "README.txt"
]) {
  check(`existe ${file}`, fs.existsSync(path.join(ROOT, file)));
}
check("el manifest no usa <all_urls>", !JSON.stringify(manifest).includes("<all_urls>"));
check(
  "los permisos de host son la API y warframe.market",
  JSON.stringify(manifest.host_permissions) === JSON.stringify(["https://api.warframe.market/*", "https://warframe.market/*"]),
  JSON.stringify(manifest.host_permissions)
);
check(
  "el content script solo se inyecta en warframe.market",
  JSON.stringify(manifest.content_scripts?.[0]?.matches) === JSON.stringify(["https://warframe.market/*"]),
  JSON.stringify(manifest.content_scripts?.[0]?.matches)
);
check("el content script es content.js", manifest.content_scripts?.[0]?.js?.includes("content.js") === true);
check("el content script abre el WebSocket", contentSource.includes("new WebSocket"));
check("el content script usa el protocolo wfm", contentSource.includes('"wfm"'));
check("el content script se suscribe a las órdenes nuevas", contentSource.includes("@wfm|cmd/subscribe/newOrders"));
check("background carga i18n.js", backgroundSource.includes('importScripts("i18n.js")'));
check("background carga trade-rules.js", backgroundSource.includes('importScripts("trade-rules.js")'));
check("el popup no usa __MSG__", !popupHtml.includes("__MSG_"));
check("el popup referencia i18n.js", popupHtml.includes('src="i18n.js"'));
check("el popup referencia popup.js", popupHtml.includes('src="popup.js"'));
check("el popup referencia popup.css", popupHtml.includes('href="popup.css"'));
check("el manifest referencia background.js", manifest.background?.service_worker === "background.js");
check("el manifest referencia popup.html", manifest.action?.default_popup === "popup.html");
check("la versión del cliente coincide con el manifest", backgroundSource.includes(`WFMarketSniper/${manifest.version}`));
check("el README muestra la versión actual", fs.readFileSync(path.join(ROOT, "README.txt"), "utf8").includes(manifest.version));
check("pide permiso para modificar la cabecera User-Agent", manifest.permissions.includes("declarativeNetRequestWithHostAccess"));
check("configura el User-Agent solo para la API", backgroundSource.includes('requestDomains: ["api.warframe.market"]') && backgroundSource.includes('header: "user-agent"'));
check("la revisión de respaldo es cada 30 s", backgroundSource.includes("POLL_SECONDS = 30"));
check("el content script espera la confirmación de suscripción", contentSource.includes("SUBSCRIBE_ROUTE}:ok") && contentSource.includes("ACK_TIMEOUT_MS"));
check("el popup muestra el aviso para abrir Market", popupHtml.includes('id="live-hint"') && popupHtml.includes('data-i18n="liveHint"'));
check("el manifest declara iconos de 16, 32, 48 y 128", ["16", "32", "48", "128"].every(size => manifest.icons?.[size]) && manifest.action?.default_icon?.["48"] === "icon48.png");
check("el popup permite exportar e importar", popupHtml.includes('id="export-data"') && popupHtml.includes('id="import-file"'));
check("el popup permite silenciar los avisos", popupHtml.includes('id="mute-toggle"') && popupHtml.includes('id="mute-hint"'));
check("el popup permite probar la alerta", popupHtml.includes('id="test-alert"'));
check("el background abre el objeto al pulsar la notificación", backgroundSource.includes("notifications.onClicked") && backgroundSource.includes("chrome.tabs.create"));
check("el background gestiona el silencio temporal", backgroundSource.includes('"SET_MUTE"') && backgroundSource.includes("mutedUntil"));
check("el background exporta e importa copias", backgroundSource.includes('"EXPORT_DATA"') && backgroundSource.includes('"IMPORT_DATA"'));

const staticKeys = [...popupHtml.matchAll(/data-i18n(?:-placeholder|-title|-aria-label)?="([A-Za-z0-9_]+)"/g)].map(match => match[1]);
for (const lang of ["es", "en"]) {
  const messages = JSON.parse(fs.readFileSync(path.join(ROOT, "_locales", lang, "messages.json"), "utf8"));
  const missing = [...new Set(staticKeys)].filter(key => !messages[key]?.message);
  check(`traducciones ${lang} completas`, missing.length === 0, missing.join(", "));
}

// ---------------------------------------------------------------------------
// 2. Reglas de negocio puras
// ---------------------------------------------------------------------------
console.log("\nReglas de negocio");

const buyWatch = { intent: "i_buy", price: 100 };
const sellWatch = { intent: "i_sell", price: 100 };

check("comprar: WTS por debajo del límite", rules.matchesOrder(buyWatch, makeOrder("a", "i", "sell", 99)) !== null);
check("comprar: WTS exactamente en el límite", rules.matchesOrder(buyWatch, makeOrder("b", "i", "sell", 100)) !== null);
check("comprar: WTS por encima del límite", rules.matchesOrder(buyWatch, makeOrder("c", "i", "sell", 101)) === null);
check("comprar: rechaza WTB", rules.matchesOrder(buyWatch, makeOrder("d", "i", "buy", 50)) === null);
check("vender: WTB por encima del límite", rules.matchesOrder(sellWatch, makeOrder("e", "i", "buy", 101)) !== null);
check("vender: WTB exactamente en el límite", rules.matchesOrder(sellWatch, makeOrder("f", "i", "buy", 100)) !== null);
check("vender: WTB por debajo del límite", rules.matchesOrder(sellWatch, makeOrder("g", "i", "buy", 99)) === null);
check("vender: rechaza WTS", rules.matchesOrder(sellWatch, makeOrder("h", "i", "sell", 150)) === null);
check("both: acepta WTS barato", rules.matchesOrder({ intent: "both", price: 100 }, makeOrder("i", "i", "sell", 90)) !== null);
check("both: acepta WTB caro", rules.matchesOrder({ intent: "both", price: 100 }, makeOrder("j", "i", "buy", 110)) !== null);
check("both: rechaza WTS caro", rules.matchesOrder({ intent: "both", price: 100 }, makeOrder("k", "i", "sell", 110)) === null);
check("both: rechaza WTB barato", rules.matchesOrder({ intent: "both", price: 100 }, makeOrder("l", "i", "buy", 90)) === null);

for (const status of ["online", "offline", "", "invisible"]) {
  check(`estado ${status || "ausente"} rechazado`, rules.matchesOrder(buyWatch, makeOrder(`s-${status}`, "i", "sell", 50, { user: { status } })) === null);
}
check("estado ingame aceptado", rules.matchesOrder(buyWatch, makeOrder("s-ingame", "i", "sell", 50, { user: { status: "ingame" } })) !== null);
check("estado desconocido rechazado", rules.matchesOrder(buyWatch, { id: "x", type: "sell", platinum: 50 }) === null);

for (const bad of [null, undefined, {}, "texto", { id: "x", type: "sell", platinum: "no", user: { status: "ingame" } }]) {
  let threw = false;
  try { rules.matchesOrder(buyWatch, bad); } catch (_) { threw = true; }
  check(`orden malformada no lanza (${JSON.stringify(bad)})`, !threw);
}

equal("normalizeIntent buy", rules.normalizeIntent("buy"), "i_buy");
equal("normalizeIntent i_sell", rules.normalizeIntent("i_sell"), "i_sell");
equal("normalizeIntent both", rules.normalizeIntent("both"), "both");
equal("normalizeIntent inválido", rules.normalizeIntent("otro"), null);

const bestSell = rules.pickBestAlert([
  { type: "sell", price: 120 },
  { type: "sell", price: 90 },
  { type: "sell", price: 100 }
]);
equal("mejor alerta de compra: la más barata", bestSell.price, 90);
const bestBuy = rules.pickBestAlert([
  { type: "buy", price: 120 },
  { type: "buy", price: 150 },
  { type: "buy", price: 100 }
]);
equal("mejor alerta de venta: la más cara", bestBuy.price, 150);

equal(
  "mensaje al portapapeles al comprar",
  rules.buildWhisper({ type: "sell", seller: "Jugador", itemName: "Objeto", price: 149 }),
  '/w Jugador Hi! I want to buy: "Objeto" for 149 platinum. (warframe.market)'
);
equal(
  "mensaje al portapapeles al vender",
  rules.buildWhisper({ type: "buy", seller: "Jugador", itemName: "Objeto", price: 149 }),
  '/w Jugador Hi! I want to sell: "Objeto" for 149 platinum. (warframe.market)'
);
equal(
  "URL de Market con idioma",
  rules.marketItemUrl("item_0", "en"),
  "https://warframe.market/en/items/item_0"
);

// ---------------------------------------------------------------------------
// 2. Simulador del service worker
// ---------------------------------------------------------------------------
function createWorker(options = {}) {
  const store = options.store || {};
  const listeners = { installed: [], startup: [], message: [], alarm: [] };
  const sentToOffscreen = [];
  const notifications = [];
  const notificationClicks = [];
  const openedTabs = [];
  const requests = [];
  const timers = new Set();
  const alarms = new Map();
  const badge = { text: "", color: "", textColor: "" };
  const items = options.items || makeItems();
  const uiLang = options.uiLang || "es";
  let alive = true;
  let uuidCounter = 0;
  let offscreenExists = options.offscreenExists !== false;

  const trackTimeout = (fn, ms) => {
    const id = setTimeout(() => {
      timers.delete(id);
      if (alive) fn();
    }, ms);
    timers.add(id);
    return id;
  };
  const trackInterval = (fn, ms) => {
    const id = setInterval(() => {
      if (alive) fn();
    }, ms);
    timers.add(id);
    return id;
  };
  const clearTracked = id => {
    timers.delete(id);
    clearTimeout(id);
    clearInterval(id);
  };

  function storeGet(keys) {
    if (keys == null) return { ...store };
    if (typeof keys === "string") return { [keys]: store[keys] };
    if (Array.isArray(keys)) return Object.fromEntries(keys.map(key => [key, store[key]]));
    const result = {};
    for (const [key, fallback] of Object.entries(keys)) {
      result[key] = store[key] !== undefined ? store[key] : fallback;
    }
    return result;
  }

  const chrome = {
    i18n: {
      getUILanguage: () => uiLang,
      getMessage: key => key
    },
    runtime: {
      getURL: file => `https://extension/${file}`,
      getPlatformInfo: async () => ({ os: "win" }),
      onInstalled: { addListener: fn => listeners.installed.push(fn) },
      onStartup: { addListener: fn => listeners.startup.push(fn) },
      onMessage: { addListener: fn => listeners.message.push(fn) },
      sendMessage: message => {
        sentToOffscreen.push(message);
        return Promise.resolve();
      },
      lastError: undefined
    },
    storage: {
      local: {
        get: async keys => storeGet(keys),
        set: async values => { Object.assign(store, values); }
      }
    },
    alarms: {
      onAlarm: { addListener: fn => listeners.alarm.push(fn) },
      get: async name => alarms.get(name),
      create: async (name, info) => { alarms.set(name, { name, ...info }); },
      clear: async name => { alarms.delete(name); return true; }
    },
    notifications: {
      create: (id, notification) => {
        notifications.push({ id, ...notification });
        return Promise.resolve(id);
      },
      clear: async () => true,
      onClicked: { addListener: fn => notificationClicks.push(fn) }
    },
    tabs: {
      create: async ({ url }) => {
        openedTabs.push(url);
        return { id: openedTabs.length, url };
      }
    },
    offscreen: {
      hasDocument: async () => offscreenExists,
      createDocument: async () => { offscreenExists = true; }
    },
    action: {
      setBadgeText: async ({ text }) => { badge.text = text; },
      setBadgeBackgroundColor: async ({ color }) => { badge.color = color; },
      setBadgeTextColor: async ({ color }) => { badge.textColor = color; }
    }
  };

  async function fetchMock(url) {
    requests.push(url);
    if (url.includes("/_locales/")) {
      const relative = url.split("/_locales/")[1];
      try {
        const text = fs.readFileSync(path.join(ROOT, "_locales", relative), "utf8");
        return jsonResponse(JSON.parse(text));
      } catch (_) {
        return jsonResponse({}, 404);
      }
    }
    if (url.endsWith("/items")) {
      if (options.catalogError) throw new Error(options.catalogError);
      return options.catalogResponse || jsonResponse({ data: items });
    }
    if (url.includes("/orders/item/")) {
      const rest = decodeURIComponent(url.split("/orders/item/")[1]);
      const slug = rest.endsWith("/top") ? rest.slice(0, -4) : rest;
      const entry = options.ordersBySlug?.[slug];
      if (entry !== undefined) return typeof entry === "function" ? entry(slug, store) : entry;
      return jsonResponse({
        data: { sell: [makeOrder(`order-${slug}`, slug.replace("_", "-"), "sell", 100)], buy: [] }
      });
    }
    throw new Error(`URL inesperada: ${url}`);
  }

  const sandbox = {
    chrome,
    console,
    fetch: fetchMock,
    AbortSignal,
    URL,
    setTimeout: trackTimeout,
    clearTimeout: clearTracked,
    setInterval: trackInterval,
    clearInterval: clearTracked,
    crypto: { randomUUID: () => `uuid-${++uuidCounter}` },
    importScripts: () => {}
  };
  vm.createContext(sandbox);
  for (const file of ["i18n.js", "trade-rules.js", "background.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), sandbox, { filename: file });
  }

  function send(message, sender = {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Sin respuesta a ${message.type}`)), 5000);
      try {
        listeners.message[0](message, sender, response => {
          clearTimeout(timer);
          resolve(response || {});
        });
      } catch (error) {
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  return {
    store,
    listeners,
    sentToOffscreen,
    notifications,
    openedTabs,
    requests,
    badge,
    send,
    async ready() { await delay(30); },
    async install() { await listeners.installed[0]?.(); },
    async startup() { await listeners.startup[0]?.(); },
    async alarm() { await listeners.alarm[0]?.({ name: "wfm-maintenance" }); },
    async clickNotification(id) {
      for (const fn of notificationClicks) await fn(id);
      await delay(10);
    },
    async state() { return send({ type: "GET_STATE" }); },
    kill() {
      alive = false;
      for (const id of timers) {
        clearTimeout(id);
        clearInterval(id);
      }
      timers.clear();
    }
  };
}

async function withWorker(options, fn) {
  const worker = createWorker(options);
  try {
    await worker.ready();
    await worker.install();
    await fn(worker);
  } finally {
    worker.kill();
  }
}

// ---------------------------------------------------------------------------
// 3. Pruebas de integración
// ---------------------------------------------------------------------------
const integrationTests = [];
function test(name, fn) { integrationTests.push({ name, fn }); }

test("crear vigilancia revisa ofertas existentes y actualiza el badge", async () => {
  await withWorker({}, async worker => {
    const result = await worker.send({
      type: "ADD_WATCH",
      watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 }
    });
    check("ADD_WATCH devuelve ok", result.ok === true, JSON.stringify(result));
    const state = await worker.state();
    equal("se guarda una vigilancia", state.watches.length, 1);
    equal("se detecta la oferta existente", state.alerts.length, 1);
    check("la alerta usa el idioma del catálogo", String(state.alerts[0].url).includes("/es/"), state.alerts[0].url);
    equal("unreadAlerts cuenta la alerta", worker.store.unreadAlerts, 1);
    equal("badge muestra el número", worker.badge.text, "1");

    const marked = await worker.send({ type: "MARK_ALERTS_READ" });
    equal("MARK_ALERTS_READ ok", marked.ok, true);
    equal("badge se limpia", worker.badge.text, "");
  });
});

test("dos altas simultáneas del mismo objeto no se duplican", async () => {
  await withWorker({}, async worker => {
    const watch = { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 };
    const [first, second] = await Promise.all([
      worker.send({ type: "ADD_WATCH", watch }),
      worker.send({ type: "ADD_WATCH", watch })
    ]);
    check("ambas respuestas son ok", first.ok === true && second.ok === true);
    equal("solo se guarda una vigilancia", worker.store.watches.length, 1);
    const warnings = [first.warning, second.warning].filter(Boolean);
    check("una de las dos avisa de duplicado", warnings.length === 1, JSON.stringify(warnings));
  });
});

test("límite de 10 vigilancias", async () => {
  await withWorker({}, async worker => {
    for (let i = 0; i < 10; i++) {
      const result = await worker.send({
        type: "ADD_WATCH",
        watch: { id: `item-${i}`, slug: `item_${i}`, name: `Objeto ${i}`, intent: "i_buy", price: 500 }
      });
      check(`alta ${i} correcta`, result.ok === true, JSON.stringify(result));
    }
    const eleventh = await worker.send({
      type: "ADD_WATCH",
      watch: { id: "item-10", slug: "item_10", name: "Objeto 10", intent: "i_sell", price: 50 }
    });
    equal("la número 11 se rechaza", eleventh.ok, false);
    check("el error menciona el máximo", /10/.test(eleventh.error), eleventh.error);
    equal("siguen siendo 10", (await worker.state()).watches.length, 10);
  });
});

test("la revisión HTTP detecta órdenes nuevas y evita duplicados", async () => {
  let orders = [];
  await withWorker({
    ordersBySlug: { item_0: () => jsonResponse({ data: { sell: orders, buy: [] } }) }
  }, async worker => {
    await worker.send({
      type: "ADD_WATCH",
      watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 }
    });
    equal("sin ofertas al crear no hay alertas", (await worker.state()).alerts.length, 0);

    orders = [makeOrder("poll-1", "item-0", "sell", 120, {
      user: { status: "ingame", ingameName: "Nuevo" }
    })];
    await worker.alarm();
    equal("detecta la orden nueva", (await worker.state()).alerts.length, 1);

    await worker.alarm();
    equal("no duplica la misma orden", (await worker.state()).alerts.length, 1);

    orders = [
      makeOrder("poll-1", "item-0", "sell", 120, {
        user: { status: "ingame", ingameName: "Nuevo" }
      }),
      makeOrder("poll-2", "item-0", "sell", 500, {
        user: { status: "ingame", ingameName: "Caro" }
      }),
      makeOrder("poll-3", "item-0", "sell", 10, {
        user: { status: "online", ingameName: "NoIngame" }
      })
    ];
    await worker.alarm();
    equal("no avisa si el precio no encaja ni si no está ingame", (await worker.state()).alerts.length, 1);
  });
});

test("usa WebSocket desde el content script y respaldo HTTP", async () => {
  check("el service worker no abre el WebSocket directamente", !backgroundSource.includes("new WebSocket"));
  check("existe un intervalo de revisión", backgroundSource.includes("POLL_MS"));
  check("usa el endpoint ligero /top", backgroundSource.includes("slug)}/top"));

  await withWorker({
    ordersBySlug: { item_0: jsonResponse({ data: { sell: [], buy: [] } }) }
  }, async worker => {
    await worker.send({
      type: "ADD_WATCH",
      watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 }
    });
    const state = await worker.state();
    equal("sin WebSocket, el estado es revisión automática", state.status, "backup");
    check("no aparece el estado de reconexión", state.status !== "reconnecting", state.status);
    const orderRequests = worker.requests.filter(url => url.includes("/orders/item/"));
    check(
      "todas las consultas de ofertas usan /top",
      orderRequests.length > 0 && orderRequests.every(url => url.endsWith("/top")),
      orderRequests.join(", ")
    );
  });
});

test("el WebSocket del content script genera alertas al instante", async () => {
  await withWorker({
    ordersBySlug: { item_0: jsonResponse({ data: { sell: [], buy: [] } }) }
  }, async worker => {
    await worker.send({
      type: "ADD_WATCH",
      watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 }
    });
    const tab = { tab: { id: 7 } };
    const status = await worker.send({ type: "WFM_SOCKET_STATUS", connected: true }, tab);
    equal("el estado pasa a tiempo real", (await worker.state()).status, "live");
    equal("el content script recibe confirmación", status.ok, true);

    const order = makeOrder("ws-1", "item-0", "sell", 120, {
      user: { status: "ingame", ingameName: "Socket" }
    });
    await worker.send({ type: "WFM_SOCKET_EVENT", order }, tab);
    equal("el evento WebSocket genera una alerta", (await worker.state()).alerts.length, 1);

    await worker.send({ type: "WFM_SOCKET_EVENT", order }, tab);
    equal("el mismo evento no duplica la alerta", (await worker.state()).alerts.length, 1);

    await worker.send({ type: "WFM_SOCKET_HEARTBEAT" }, tab);
    equal("el latido mantiene el tiempo real", (await worker.state()).status, "live");

    await worker.send({ type: "WFM_SOCKET_STATUS", connected: false }, tab);
    equal("al cerrar la pestaña vuelve al respaldo", (await worker.state()).status, "backup");
  });
});

test("el WebSocket ignora otros objetos, usuarios offline y precios que no encajan", async () => {
  await withWorker({
    ordersBySlug: { item_0: jsonResponse({ data: { sell: [], buy: [] } }) }
  }, async worker => {
    await worker.send({
      type: "ADD_WATCH",
      watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 }
    });
    const tab = { tab: { id: 9 } };
    await worker.send({ type: "WFM_SOCKET_STATUS", connected: true }, tab);

    await worker.send({
      type: "WFM_SOCKET_EVENT",
      order: makeOrder("ws-other", "item-1", "sell", 100, { user: { status: "ingame" } })
    }, tab);
    equal("otro objeto no genera alerta", (await worker.state()).alerts.length, 0);

    await worker.send({
      type: "WFM_SOCKET_EVENT",
      order: makeOrder("ws-offline", "item-0", "sell", 100, { user: { status: "offline" } })
    }, tab);
    equal("un usuario offline no genera alerta", (await worker.state()).alerts.length, 0);

    await worker.send({
      type: "WFM_SOCKET_EVENT",
      order: makeOrder("ws-price", "item-0", "sell", 500, { user: { status: "ingame" } })
    }, tab);
    equal("un precio que no encaja no genera alerta", (await worker.state()).alerts.length, 0);

    await worker.send({
      type: "WFM_SOCKET_EVENT",
      order: makeOrder("ws-good", "item-0", "sell", 90, { user: { status: "ingame" } })
    }, tab);
    equal("una oferta válida sí genera alerta", (await worker.state()).alerts.length, 1);
  });
});

test("lee las ofertas de compra y venta del endpoint /top", async () => {
  await withWorker({
    ordersBySlug: {
      item_0: jsonResponse({
        data: {
          sell: [makeOrder("top-sell", "item-0", "sell", 90, {
            user: { status: "ingame", ingameName: "Vende" }
          })],
          buy: [makeOrder("top-buy", "item-0", "buy", 160, {
            user: { status: "ingame", ingameName: "Compra" }
          })]
        }
      })
    }
  }, async worker => {
    await worker.send({
      type: "ADD_WATCH",
      watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 100 }
    });
    equal("alerta de venta desde /top", (await worker.state()).alerts.length, 1);

    await worker.send({
      type: "ADD_WATCH",
      watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_sell", price: 150 }
    });
    equal("alerta de compra desde /top", (await worker.state()).alerts.length, 2);
  });
});

test("pausar una vigilancia detiene sus avisos", async () => {
  let orders0 = [];
  let orders1 = [];
  await withWorker({
    ordersBySlug: {
      item_0: () => jsonResponse({ data: { sell: orders0, buy: [] } }),
      item_1: () => jsonResponse({ data: { sell: orders1, buy: [] } })
    }
  }, async worker => {
    await worker.send({ type: "ADD_WATCH", watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 } });
    await worker.send({ type: "ADD_WATCH", watch: { id: "item-1", slug: "item_1", name: "Objeto 1", intent: "i_buy", price: 150 } });
    const watch = (await worker.state()).watches.find(item => item.slug === "item_0");
    await worker.send({ type: "TOGGLE_WATCH", id: watch.id });
    const before = (await worker.state()).alerts.length;

    orders0 = [makeOrder("paused-1", "item-0", "sell", 100, { user: { status: "ingame", ingameName: "Pausado" } })];
    await worker.alarm();
    equal("la vigilancia pausada no genera alerta", (await worker.state()).alerts.length, before);

    orders1 = [makeOrder("active-1", "item-1", "sell", 100, { user: { status: "ingame", ingameName: "Activo" } })];
    await worker.alarm();
    equal("la otra vigilancia sigue activa", (await worker.state()).alerts.length, before + 1);
  });
});

test("eliminar una vigilancia limpia sus alertas e historial", async () => {
  await withWorker({}, async worker => {
    await worker.send({ type: "ADD_WATCH", watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 } });
    const state = await worker.state();
    const id = state.watches[0].id;
    check("hay alertas antes de eliminar", state.alerts.length > 0);
    await worker.send({ type: "REMOVE_WATCH", id });
    const after = await worker.state();
    equal("no quedan vigilancias", after.watches.length, 0);
    check("no quedan alertas de esa vigilancia", after.alerts.every(alert => alert.watchId !== id));
    equal("no queda historial de órdenes", Object.prototype.hasOwnProperty.call(worker.store.seenOrders, id), false);
  });
});

test("respuesta de API inesperada y error de red se gestionan sin romper", async () => {
  let state = {};
  await withWorker({
    store: state,
    ordersBySlug: {
      item_0: jsonResponse({ data: null }),
      item_1: () => { throw new Error("sin conexión"); }
    }
  }, async worker => {
    const malformed = await worker.send({
      type: "ADD_WATCH",
      watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 }
    });
    check("la vigilancia se guarda aunque falle la consulta", malformed.ok === true);
    check("avisa de la comprobación fallida", Boolean(malformed.warning), JSON.stringify(malformed));
    check("registra el error", Boolean(worker.store.lastError), worker.store.lastError);

    const network = await worker.send({
      type: "ADD_WATCH",
      watch: { id: "item-1", slug: "item_1", name: "Objeto 1", intent: "i_buy", price: 150 }
    });
    check("la segunda vigilancia también se guarda", network.ok === true);
    check("avisa del error de red", Boolean(network.warning), JSON.stringify(network));
    equal("no se generan alertas falsas", (await worker.state()).alerts.length, 0);
  });
});

test("catálogo con estructura inesperada devuelve error claro", async () => {
  await withWorker({ catalogResponse: jsonResponse({ data: null }) }, async worker => {
    const result = await worker.send({ type: "SEARCH_ITEMS", query: "volt" });
    equal("la búsqueda falla", result.ok, false);
    check("el error es comprensible", /inesperada/i.test(result.error), result.error);
  });
});

test("entrada de vigilancia inválida se rechaza", async () => {
  await withWorker({}, async worker => {
    const missing = await worker.send({ type: "ADD_WATCH", watch: { slug: "item_0" } });
    equal("sin nombre/precio se rechaza", missing.ok, false);
    await worker.send({ type: "ADD_WATCH", watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "otro", price: 100 } });
    const badIntent = await worker.send({ type: "ADD_WATCH", watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "otro", price: 100 } });
    equal("intención desconocida se rechaza", badIntent.ok, false);
    equal("no se guarda nada", (await worker.state()).watches.length, 0);
  });
});

test("un fallo en una vigilancia no se oculta con el éxito de otra", async () => {
  await withWorker({
    ordersBySlug: {
      item_0: () => { throw new Error("fallo de red"); },
      item_1: jsonResponse({ data: [makeOrder("ok-1", "item-1", "sell", 100, { user: { status: "ingame", ingameName: "Bien" } })] })
    }
  }, async worker => {
    await worker.send({ type: "ADD_WATCH", watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 } });
    await worker.send({ type: "ADD_WATCH", watch: { id: "item-1", slug: "item_1", name: "Objeto 1", intent: "i_buy", price: 150 } });
    const result = await worker.send({ type: "CHECK_NOW" });
    equal("CHECK_NOW informa del fallo", result.ok, false);
    const state = await worker.state();
    check("lastError sigue visible", Boolean(state.lastError), state.lastError);
    check("la vigilancia buena sí generó alerta", state.alerts.some(alert => alert.watchId === state.watches.find(w => w.slug === "item_1").id));
  });
});

test("migración desde versiones antiguas y segunda ejecución segura", async () => {
  const store = {
    watches: [{ id: "old-1", slug: "item_0", name: "Objeto viejo", mode: "buy", price: 100, enabled: true, createdAt: 1 }],
    alerts: [{ id: "old:1", watchId: "old-1", orderId: "1", itemName: "Objeto viejo", price: 90 }],
    seenOrders: { "old-1": ["1"] },
    logicVersion: 1
  };
  const worker = createWorker({ store });
  try {
    await worker.ready();
    await worker.install();
    const state = await worker.state();
    equal("se migra a i_buy", state.watches[0].intent, "i_buy");
    equal("se elimina el campo mode", state.watches[0].mode, undefined);
    equal("se vacían las alertas ambiguas", state.alerts.length, 0);
    equal("se vacía seenOrders", Object.keys(worker.store.seenOrders).length, 0);
    equal("logicVersion queda en 2", worker.store.logicVersion, 2);

    worker.store.alerts = [{ id: "keep", watchId: "old-1", orderId: "2", itemName: "Objeto viejo", price: 90 }];
    await worker.install();
    equal("una segunda migración no borra alertas nuevas", (await worker.state()).alerts.length, 1);
    equal("la vigilancia antigua recibe itemId", Boolean(worker.store.watches[0].itemId), true);
  } finally {
    worker.kill();
  }
});

test("reinicio del service worker conserva cooldown, deduplicación y badge", async () => {
  const store = {};
  const orders = [makeOrder("order-item_0", "item-0", "sell", 100, { user: { status: "ingame", ingameName: "Vendedor" } })];
  const options = { store, ordersBySlug: { item_0: jsonResponse({ data: { sell: orders, buy: [] } }) } };
  const first = createWorker(options);
  try {
    await first.ready();
    await first.install();
    await first.send({
      type: "ADD_WATCH",
      watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 }
    });
    const checkNow = await first.send({ type: "CHECK_NOW" });
    equal("primera comprobación manual", checkNow.ok, true);
    equal("badge antes del reinicio", first.badge.text, "1");
  } finally {
    first.kill();
  }

  const second = createWorker(options);
  try {
    await second.ready();
    await second.startup();
    await delay(30);
    equal("el badge se recupera al reiniciar", second.badge.text, "1");
    const cooldown = await second.send({ type: "CHECK_NOW" });
    equal("el cooldown persiste tras reiniciar", cooldown.ok, false);
    check("informa de los segundos restantes", Number(cooldown.retryInMs) > 0, JSON.stringify(cooldown));

    second.store.unreadAlerts = 150;
    await second.startup();
    equal("el badge se limita a 99+", second.badge.text, "99+");
    equal("se usa el color dorado", second.badge.color, "#d7a93b");

    await second.alarm();
    equal("no repite la alerta ya vista", (await second.state()).alerts.length, 1);
  } finally {
    second.kill();
  }
});

test("dos cambios de ajustes simultáneos no se pisan", async () => {
  await withWorker({}, async worker => {
    const sound = "data:audio/mpeg;base64,BBBB";
    const [soundChange, toggleChange] = await Promise.all([
      worker.send({
        type: "UPDATE_SETTINGS",
        settings: { customSound: sound, customSoundName: "aviso.mp3" }
      }),
      worker.send({ type: "UPDATE_SETTINGS", settings: { soundEnabled: false } })
    ]);
    check("ambos cambios se aceptan", soundChange.ok === true && toggleChange.ok === true);
    equal("se conserva el sonido propio", worker.store.settings.customSound, sound);
    equal("se conserva el interruptor", worker.store.settings.soundEnabled, false);
    equal("se conserva el nombre", worker.store.settings.customSoundName, "aviso.mp3");
  });
});

test("sonido propio y vista previa", async () => {
  await withWorker({}, async worker => {
    const sound = "data:audio/mpeg;base64,AAAA";
    const saved = await worker.send({
      type: "UPDATE_SETTINGS",
      settings: { customSound: sound, customSoundName: "mi-sonido.mp3" }
    });
    check("guarda el sonido propio", saved.ok === true, JSON.stringify(saved));
    equal("el nombre se guarda", saved.settings.customSoundName, "mi-sonido.mp3");
    equal("el popup recibe solo el indicador", saved.settings.hasCustomSound, true);
    equal("el audio completo queda en storage", worker.store.settings.customSound, sound);

    worker.sentToOffscreen.length = 0;
    const preview = await worker.send({ type: "PREVIEW_SOUND" });
    equal("la vista previa responde ok", preview.ok, true);
    equal("envía el sonido al offscreen", worker.sentToOffscreen[0]?.sound, sound);

    const invalid = await worker.send({ type: "UPDATE_SETTINGS", settings: { customSound: "javascript:alert(1)" } });
    equal("rechaza un sonido que no es audio", invalid.ok, false);
    const oversized = await worker.send({
      type: "UPDATE_SETTINGS",
      settings: { customSound: "data:audio/mpeg;base64," + "A".repeat(3_100_000) }
    });
    equal("rechaza un sonido demasiado grande", oversized.ok, false);

    const reset = await worker.send({ type: "UPDATE_SETTINGS", settings: { customSound: "", customSoundName: "x" } });
    equal("se puede quitar el sonido propio", reset.settings.hasCustomSound, false);
    equal("el nombre se limpia al quitarlo", reset.settings.customSoundName, "");
    equal("el audio se borra de storage", worker.store.settings.customSound, "");
  });
});

test("portapapeles, notificaciones y sonido respetan los ajustes", async () => {
  let orders = [];
  await withWorker({
    ordersBySlug: { item_0: () => jsonResponse({ data: { sell: orders, buy: [] } }) }
  }, async worker => {
    await worker.send({ type: "ADD_WATCH", watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 } });
    worker.sentToOffscreen.length = 0;
    const notificationsBefore = worker.notifications.length;
    const saved = await worker.send({
      type: "UPDATE_SETTINGS",
      settings: { soundEnabled: false, notificationsEnabled: false, clipboardEnabled: true }
    });
    check("ajustes guardados", saved.ok === true);

    orders = [makeOrder("copy-1", "item-0", "sell", 120, { user: { status: "ingame", ingameName: "Comprador" } })];
    await worker.alarm();
    const copies = worker.sentToOffscreen.filter(message => message.type === "COPY_TEXT");
    equal("se copia un mensaje", copies.length, 1);
    equal(
      "el mensaje copiado usa el nombre en inglés",
      copies[0]?.text,
      '/w Comprador Hi! I want to buy: "Item 0" for 120 platinum. (warframe.market)'
    );
    equal(
      "la alerta mostrada conserva el nombre en el idioma de la interfaz",
      (await worker.state()).alerts[0].itemName,
      "Objeto 0"
    );
    equal("no se reproduce sonido", worker.sentToOffscreen.some(message => message.type === "PLAY_SOUND"), false);
    equal("no se crean notificaciones", worker.notifications.length, notificationsBefore);
  });
});

test("idioma automático y selector manual", async () => {
  const preloadedWatches = Array.from({ length: 10 }, (_, i) => ({
    id: `watch-${i}`,
    itemId: `item-${i}`,
    slug: `item_${i}`,
    name: `Objeto ${i}`,
    intent: "i_buy",
    price: 100,
    enabled: true,
    createdAt: i + 1
  }));

  const french = createWorker({ store: { watches: preloadedWatches }, uiLang: "fr" });
  try {
    await french.ready();
    await french.install();
    const result = await french.send({
      type: "ADD_WATCH",
      watch: { id: "item-10", slug: "item_10", name: "Objeto 10", intent: "i_sell", price: 50 }
    });
    check("Chrome en francés usa inglés", /Maximum 10 watches/.test(result.error), result.error);
  } finally {
    french.kill();
  }

  const spanish = createWorker({ store: { watches: preloadedWatches.map(item => ({ ...item })) }, uiLang: "es" });
  try {
    await spanish.ready();
    await spanish.install();
    const result = await spanish.send({
      type: "ADD_WATCH",
      watch: { id: "item-10", slug: "item_10", name: "Objeto 10", intent: "i_sell", price: 50 }
    });
    check("Chrome en español usa español", /Máximo 10 vigilancias/.test(result.error), result.error);

    await spanish.send({ type: "SET_UI_LANGUAGE", language: "en" });
    const english = await spanish.send({
      type: "ADD_WATCH",
      watch: { id: "item-10", slug: "item_10", name: "Objeto 10", intent: "i_sell", price: 50 }
    });
    check("el selector manual cambia a inglés", /Maximum 10 watches/.test(english.error), english.error);
  } finally {
    spanish.kill();
  }

  await withWorker({ uiLang: "en" }, async worker => {
    await worker.send({
      type: "ADD_WATCH",
      watch: { id: "item-0", slug: "item_0", name: "Item 0", intent: "i_buy", price: 150 }
    });
    const alert = (await worker.state()).alerts[0];
    check("el enlace de la alerta sigue el idioma", String(alert?.url).includes("/en/"), alert?.url);
  });
});

test("borrar el historial y detectar una orden a la vez no resucita alertas", async () => {
  let orders = [makeOrder("order-item_0", "item-0", "sell", 100, { user: { status: "ingame", ingameName: "Vendedor" } })];
  await withWorker({
    ordersBySlug: { item_0: () => jsonResponse({ data: { sell: orders, buy: [] } }) }
  }, async worker => {
    await worker.send({ type: "ADD_WATCH", watch: { id: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 } });
    const initial = (await worker.state()).alerts.find(alert => alert.orderId === "order-item_0");
    check("existe la alerta inicial", Boolean(initial));

    orders = [makeOrder("race-1", "item-0", "sell", 120, { user: { status: "ingame", ingameName: "Carrera" } })];
    await Promise.all([
      worker.send({ type: "CLEAR_ALERTS" }),
      worker.alarm()
    ]);
    const state = await worker.state();
    check("la alerta borrada no reaparece", !state.alerts.some(alert => alert.id === initial.id), JSON.stringify(state.alerts));
    check("como mucho queda la orden nueva", state.alerts.length <= 1, String(state.alerts.length));
  });
});

test("exportar e importar vigilancias y ajustes", async () => {
  await withWorker({}, async worker => {
    const sound = "data:audio/mpeg;base64,AAAA";
    await worker.send({
      type: "ADD_WATCH",
      watch: { itemId: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 }
    });
    await worker.send({
      type: "UPDATE_SETTINGS",
      settings: { soundEnabled: false, notificationsEnabled: true, clipboardEnabled: true, customSound: sound, customSoundName: "aviso.mp3" }
    });
    await worker.send({ type: "SET_UI_LANGUAGE", language: "en" });

    const exported = await worker.send({ type: "EXPORT_DATA" });
    check("la exportación responde ok", exported.ok === true, JSON.stringify(exported));
    equal("el formato se identifica", exported.data?.app, "WFMarketSniper");
    equal("exporta la vigilancia", exported.data?.watches?.length, 1);
    equal("exporta el objeto", exported.data?.watches?.[0]?.slug, "item_0");
    equal("exporta el sonido propio", exported.data?.settings?.customSound, sound);
    equal("exporta el idioma", exported.data?.uiLanguage, "en");

    // Simula otra instalación: se borra todo y se importa la copia.
    worker.store.watches = [];
    worker.store.alerts = [{ id: "old-alert" }];
    worker.store.seenOrders = { old: ["1"] };
    worker.store.unreadAlerts = 7;
    worker.store.settings = {};
    const imported = await worker.send({ type: "IMPORT_DATA", data: exported.data });
    check("la importación responde ok", imported.ok === true, JSON.stringify(imported));
    equal("restaura una vigilancia", imported.imported, 1);
    equal("restaura el idioma", imported.uiLanguage, "en");

    const state = await worker.state();
    equal("la vigilancia restaurada se conserva", state.watches.length, 1);
    equal("conserva el objeto", state.watches[0].slug, "item_0");
    equal("conserva el precio", state.watches[0].price, 150);
    equal("conserva el interruptor de sonido", state.settings.soundEnabled, false);
    equal("conserva el sonido propio", state.settings.hasCustomSound, true);
    equal("se borra el historial anterior", state.alerts.length, 0);
    equal("se reinicia el contador", state.unreadAlerts, 0);
    check("se vacían las órdenes vistas", Object.keys(worker.store.seenOrders || {}).length === 0);
  });
});

test("rechaza copias inválidas o demasiado grandes", async () => {
  await withWorker({}, async worker => {
    const before = JSON.stringify(worker.store);
    for (const data of [
      null,
      { app: "Otra", watches: [] },
      { app: "WFMarketSniper", watches: [{ slug: "", name: "X", price: 10, intent: "i_buy" }] },
      { app: "WFMarketSniper", watches: [{ slug: "x", name: "X", price: 0, intent: "i_buy" }] },
      { app: "WFMarketSniper", watches: [{ slug: "x", name: "X", price: 10, intent: "otro" }] }
    ]) {
      const result = await worker.send({ type: "IMPORT_DATA", data });
      equal("se rechaza la copia inválida", result.ok, false);
    }
    const huge = {
      app: "WFMarketSniper",
      watches: [],
      settings: { customSound: "data:audio/mpeg;base64," + "A".repeat(4_100_000) }
    };
    const tooLarge = await worker.send({ type: "IMPORT_DATA", data: huge });
    equal("se rechaza una copia enorme", tooLarge.ok, false);
    equal("no se toca el estado", JSON.stringify(worker.store), before);
  });
});

test("el silencio temporal guarda el historial pero no avisa", async () => {
  let orders = [];
  await withWorker({
    ordersBySlug: { item_0: () => jsonResponse({ data: { sell: orders, buy: [] } }) }
  }, async worker => {
    await worker.send({
      type: "ADD_WATCH",
      watch: { itemId: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 }
    });
    worker.sentToOffscreen.length = 0;
    const notificationsBefore = worker.notifications.length;

    const muted = await worker.send({ type: "SET_MUTE", minutes: 30 });
    check("se activa el silencio", muted.ok === true && muted.mutedUntil > Date.now());
    orders = [makeOrder("muted-1", "item-0", "sell", 90)];
    await worker.alarm();
    let state = await worker.state();
    check("la alerta se guarda en el historial", state.alerts.some(alert => alert.orderId === "muted-1"));
    equal("el contador sigue subiendo", state.unreadAlerts, 1);
    equal("no suena durante el silencio", worker.sentToOffscreen.some(message => message.type === "PLAY_SOUND"), false);
    equal("no copia durante el silencio", worker.sentToOffscreen.some(message => message.type === "COPY_TEXT"), false);
    equal("no notifica durante el silencio", worker.notifications.length, notificationsBefore);

    const resumed = await worker.send({ type: "SET_MUTE", minutes: 0 });
    equal("se puede reactivar", resumed.mutedUntil, 0);
    orders = [makeOrder("muted-2", "item-0", "sell", 80)];
    await worker.alarm();
    state = await worker.state();
    check("la nueva alerta vuelve a notificar", worker.notifications.length > notificationsBefore);
    check("también se guarda", state.alerts.some(alert => alert.orderId === "muted-2"));
  });
});

test("probar alerta usa los canales activos", async () => {
  await withWorker({}, async worker => {
    await worker.send({
      type: "UPDATE_SETTINGS",
      settings: { soundEnabled: true, notificationsEnabled: true, clipboardEnabled: true }
    });
    worker.sentToOffscreen.length = 0;
    const notificationsBefore = worker.notifications.length;
    const result = await worker.send({ type: "TEST_ALERT" });
    check("la prueba responde ok", result.ok === true, JSON.stringify(result));
    check("reproduce el sonido", worker.sentToOffscreen.some(message => message.type === "PLAY_SOUND"));
    const copy = worker.sentToOffscreen.find(message => message.type === "COPY_TEXT");
    equal(
      "copia un susurro de ejemplo en inglés",
      copy?.text,
      '/w SamplePlayer Hi! I want to buy: "Mesa Prime Set" for 100 platinum. (warframe.market)'
    );
    equal("crea una notificación de prueba", worker.notifications.length, notificationsBefore + 1);

    await worker.send({
      type: "UPDATE_SETTINGS",
      settings: { soundEnabled: false, notificationsEnabled: false, clipboardEnabled: false }
    });
    const none = await worker.send({ type: "TEST_ALERT" });
    equal("avisa si no hay ningún canal activo", none.ok, false);
  });
});

test("pulsar una notificación abre el objeto en Market", async () => {
  await withWorker({}, async worker => {
    await worker.send({
      type: "ADD_WATCH",
      watch: { itemId: "item-0", slug: "item_0", name: "Objeto 0", intent: "i_buy", price: 150 }
    });
    const alert = (await worker.state()).alerts[0];
    check("hay una alerta para pulsar", Boolean(alert));
    await worker.clickNotification(alert.id);
    check(
      "abre la página del objeto",
      worker.openedTabs.at(-1)?.includes("/items/item_0"),
      worker.openedTabs.at(-1)
    );

    await worker.send({ type: "TEST_ALERT" });
    const testNotification = worker.notifications.at(-1);
    check("la notificación de prueba tiene un ID propio", testNotification.id.startsWith("wfm-test-"));
    await worker.clickNotification(testNotification.id);
    equal("la prueba abre Market", worker.openedTabs.at(-1), "https://warframe.market/");
  });
});

// ---------------------------------------------------------------------------
// 4. Ejecución
// ---------------------------------------------------------------------------
(async () => {
  for (const testCase of integrationTests) {
    console.log(`\n${testCase.name}`);
    try {
      await testCase.fn();
    } catch (error) {
      failed += 1;
      failures.push(`${testCase.name}: ${error.stack || error}`);
      console.log(`  [FAIL] excepción: ${error.message}`);
    }
  }

  console.log(`\nResultado: ${passed} correctas, ${failed} fallidas.`);
  if (failures.length) {
    console.log("\nFallos:");
    for (const failure of failures) console.log(`- ${failure}`);
  }
  process.exit(failed ? 1 : 0);
})();
