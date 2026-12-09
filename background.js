importScripts("i18n.js");

const API = "https://api.warframe.market/v2";
const WS_URL = "wss://ws.warframe.market/socket";
const WS_PROTOCOL = "wfm";
const SUBSCRIBE_ROUTE = "@wfm|cmd/subscribe/newOrders";
const NEW_ORDER_ROUTE = "@wfm|event/subscriptions/newOrder";
// Mismo mercado que la versión anterior: PC y sin crossplay.
const PLATFORM = "pc";
const CROSSPLAY = false;

// Máximo de vigilancias a la vez. Cada una hace 1 consulta cada 30 s
// (unas 120 por hora). Con 10 son 1.200/hora, muy por debajo del límite
// del servidor, así que sigue siendo un número seguro.
const MAX_WATCHES = 10;

// La alarma NO se usa para escanear cada pocos segundos: solo es la red de
// seguridad que revive el service worker y revisa cambios cada 30 s.
const ALARM = "wfm-maintenance";
const MAINTENANCE_SECONDS = 30;
const MAINTENANCE_MINUTES = MAINTENANCE_SECONDS / 60;
// Pequeña pausa entre consultas para no lanzar todas de golpe.
const REQUEST_GAP_MS = 350;
// Espera mínima entre comprobaciones manuales para no saturar la API.
const MANUAL_CHECK_COOLDOWN_MS = 5000;
// Chrome suspende el service worker tras 30 s sin actividad. Un latido cada
// 20 s mantiene viva la conexión WebSocket y, con ella, el tiempo real.
const KEEPALIVE_MS = 20000;
const REQUEST_TIMEOUT_MS = 8000;
const CLIENT_HEADER = "WFMarketSniper/0.4.2";

// Idioma del catálogo de Warframe Market. Sigue el selector de Ajustes;
// "auto" usa el idioma de Chrome.
let CATALOG_LANG = catalogLanguage(chrome.i18n.getUILanguage());

// Carga el idioma guardado antes de responder mensajes o crear avisos.
const i18nReady = (async () => {
  try {
    const { uiLanguage = "auto" } = await chrome.storage.local.get("uiLanguage");
    await loadI18n(uiLanguage);
    CATALOG_LANG = catalogLanguage(i18nLanguage);
  } catch (_) {
    await loadI18n("auto");
    CATALOG_LANG = catalogLanguage(i18nLanguage);
  }
})();

// Ajustes de avisos. Se guardan en chrome.storage.local.
const DEFAULT_SETTINGS = {
  soundEnabled: true,
  notificationsEnabled: true,
  clipboardEnabled: false
};

let activeWatches = [];
let hasWatches = false;
let socket = null;
let subscribeId = null;
let reconnectAttempts = 0;
let reconnectTimer = null;
let keepaliveTimer = null;
let orderQueue = Promise.resolve();
let checkInProgress = null;
let lastSnapshotAt = 0;
let lastManualCheckAt = 0;

chrome.runtime.onInstalled.addListener(async () => {
  await i18nReady;
  await ensureOffscreen();
  // Limpia la alarma de la versión anterior, que escaneaba cada minuto.
  await chrome.alarms.clear("wfm-price-check");

  const stored = await chrome.storage.local.get(["watches", "alerts", "seenOrders", "logicVersion"]);
  let watches = stored.watches || [];

  // Migra las etiquetas antiguas al modelo de intención actual.
  if (stored.logicVersion !== 2) {
    watches = watches.map(w => ({
      ...w,
      intent: w.intent || (w.mode === "buy" ? "i_buy" : w.mode === "sell" ? "i_sell" : "both"),
      mode: undefined
    }));
    await chrome.storage.local.set({
      watches,
      alerts: [],       // Limpia alertas de la implementación ambigua anterior.
      seenOrders: {},   // Vuelve a revisar las ofertas actuales con las reglas corregidas.
      logicVersion: 2
    });
  }

  // Si vienes de una versión con demasiadas vigilancias, conserva las más recientes.
  if (watches.length > MAX_WATCHES) {
    watches = watches.slice()
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, MAX_WATCHES);
    await chrome.storage.local.set({ watches });
    await pruneWatchData();
  }

  await refreshRuntime();
});

chrome.runtime.onStartup.addListener(async () => {
  await i18nReady;
  await ensureOffscreen();
  await refreshRuntime();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM) {
    await i18nReady;
    runMaintenance();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      await i18nReady;
      // Mensajes dirigidos al documento offscreen (sonido y portapapeles).
      if (message?.target === "offscreen") {
        sendResponse({ ok: true });
        return;
      }
      if (message?.type === "SEARCH_ITEMS") {
        const items = await getItems();
        const q = String(message.query || "").trim().toLocaleLowerCase();
        const matches = !q ? [] : items.filter(item => item.name.toLocaleLowerCase().includes(q)).slice(0, 15);
        sendResponse({ ok: true, items: matches });
      } else if (message?.type === "ADD_WATCH") {
        const { watches = [] } = await chrome.storage.local.get("watches");
        if (watches.length >= MAX_WATCHES) {
          sendResponse({ ok: false, error: t("errorMaxWatches", [String(MAX_WATCHES)]) });
          return;
        }
        const watch = message.watch;
        // "both" ya no se ofrece en la interfaz, pero se acepta por compatibilidad.
        const requestedIntent = watch.intent || (watch.mode === "buy" ? "i_buy" : "i_sell");
        const saved = {
          ...watch,
          // El catálogo usa "id" para el ID de Warframe Market, pero la
          // vigilancia necesita su propio ID. Guardamos ambos.
          itemId: watch.itemId || watch.id,
          intent: requestedIntent,
          id: crypto.randomUUID(),
          enabled: true,
          createdAt: Date.now()
        };
        await chrome.storage.local.set({ watches: [...watches, saved] });
        await loadActiveWatches();
        let warning = "";
        try {
          await syncAlarm(true);
        } catch (error) {
          warning = t("warningSchedule", [String(error.message || error)]);
        }
        startKeepalive();
        ensureSocket();
        // Primera comprobación inmediata: las ofertas que ya existen también generan alerta.
        // La vigilancia ya está guardada; un fallo al consultar la API no debe
        // hacer que la interfaz informe erróneamente de que no se creó.
        try {
          await checkOneWatch(saved);
        } catch (error) {
          const checkWarning = t("warningInitialCheck", [String(error.message || error)]);
          warning = warning ? `${warning} ${checkWarning}` : checkWarning;
          await setLastError(error);
        }
        sendResponse({ ok: true, warning });
      } else if (message?.type === "REMOVE_WATCH") {
        const { watches = [] } = await chrome.storage.local.get("watches");
        await chrome.storage.local.set({ watches: watches.filter(w => w.id !== message.id) });
        await pruneWatchData();
        await loadActiveWatches();
        await syncAlarm(activeWatches.length > 0);
        if (activeWatches.length) {
          ensureSocket();
          startKeepalive();
        } else {
          closeSocket();
          stopKeepalive();
          await setStatus(hasWatches ? "paused" : "idle");
          await setLastError(null);
        }
        sendResponse({ ok: true });
      } else if (message?.type === "CLEAR_ALERTS") {
        // Solo borra el historial; seenOrders se conserva para no volver a
        // notificar las mismas órdenes ya vistas.
        await chrome.storage.local.set({ alerts: [] });
        sendResponse({ ok: true });
      } else if (message?.type === "UPDATE_WATCH_PRICE") {
        const price = Number(message.price);
        if (!Number.isInteger(price) || price < 1) {
          sendResponse({ ok: false, error: t("errorPriceInteger") });
          return;
        }
        const { watches = [] } = await chrome.storage.local.get("watches");
        const next = watches.map(w => w.id === message.id ? { ...w, price } : w);
        await chrome.storage.local.set({ watches: next });
        await loadActiveWatches();
        let warning = "";
        const watch = activeWatches.find(w => w.id === message.id);
        if (watch) {
          // Aplica el nuevo precio de inmediato sobre las ofertas ya publicadas.
          try {
            await checkOneWatch(watch);
          } catch (error) {
            warning = t("errorPriceSavedCheck", [String(error.message || error)]);
            await setLastError(error);
          }
        }
        sendResponse({ ok: true, warning });
      } else if (message?.type === "REMOVE_ALERT") {
        // Borra una alerta concreta del historial. No toca seenOrders, así que
        // esa misma orden no volverá a notificarse.
        const { alerts = [] } = await chrome.storage.local.get("alerts");
        const alertId = item => item.id || `${item.watchId}:${item.orderId}`;
        await chrome.storage.local.set({
          alerts: alerts.filter(a => alertId(a) !== message.id)
        });
        sendResponse({ ok: true });
      } else if (message?.type === "UPDATE_SETTINGS") {
        const { settings = {} } = await chrome.storage.local.get("settings");
        const next = { ...DEFAULT_SETTINGS, ...settings };
        const incoming = message.settings || message;
        for (const key of Object.keys(DEFAULT_SETTINGS)) {
          if (typeof incoming[key] === "boolean") next[key] = incoming[key];
        }
        await chrome.storage.local.set({ settings: next });
        sendResponse({ ok: true, settings: next });
      } else if (message?.type === "TOGGLE_WATCH") {
        const { watches = [] } = await chrome.storage.local.get("watches");
        const next = watches.map(w => w.id === message.id ? { ...w, enabled: !w.enabled } : w);
        await chrome.storage.local.set({ watches: next });
        await loadActiveWatches();
        if (activeWatches.length) {
          ensureSocket();
          startKeepalive();
          await syncAlarm(true);
        } else {
          closeSocket();
          stopKeepalive();
          await syncAlarm(false);
          await setStatus(hasWatches ? "paused" : "idle");
        }
        sendResponse({ ok: true });
      } else if (message?.type === "CHECK_NOW") {
        const remaining = MANUAL_CHECK_COOLDOWN_MS - (Date.now() - lastManualCheckAt);
        if (remaining > 0) {
          sendResponse({
            ok: false,
            error: t("errorCheckCooldown", [String(Math.ceil(remaining / 1000))]),
            retryInMs: remaining
          });
          return;
        }
        lastManualCheckAt = Date.now();
        try {
          await checkNow();
          sendResponse({ ok: true });
        } catch (error) {
          sendResponse({ ok: false, error: error.message || String(error) });
        } finally {
          // La espera empieza cuando termina la comprobación.
          lastManualCheckAt = Date.now();
        }
      } else if (message?.type === "SET_UI_LANGUAGE") {
        const language = message.language === "auto" ? "auto" : normalizeLanguage(message.language);
        await chrome.storage.local.set({ uiLanguage: language });
        await loadI18n(language);
        CATALOG_LANG = catalogLanguage(i18nLanguage);
        sendResponse({ ok: true, language });
      } else if (message?.type === "GET_STATE") {
        const state = await chrome.storage.local.get(["watches", "alerts", "lastCheck", "status", "lastError", "settings", "uiLanguage"]);
        sendResponse({
          ok: true,
          ...state,
          uiLanguage: state.uiLanguage || "auto",
          settings: { ...DEFAULT_SETTINGS, ...state.settings },
          maxWatches: MAX_WATCHES
        });
      } else {
        sendResponse({ ok: false, error: t("errorUnknownAction") });
      }
    } catch (error) {
      sendResponse({ ok: false, error: error.message || String(error) });
    }
  })();
  return true;
});

async function setStatus(status) {
  await chrome.storage.local.set({ status });
}

async function setLastError(error) {
  await chrome.storage.local.set({ lastError: error ? String(error.message || error) : "" });
}

async function getSettings() {
  const { settings = {} } = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...settings };
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// La alarma existe mientras haya alguna vigilancia activa. Es la red de
// seguridad, no el mecanismo principal.
async function syncAlarm(active) {
  if (active) {
    const existing = await chrome.alarms.get(ALARM);
    if (!existing) {
      try {
        await chrome.alarms.create(ALARM, { periodInMinutes: MAINTENANCE_MINUTES });
      } catch (_) {
        // Si una versión de Chrome no acepta 30 s, usa el mínimo de 1 minuto.
        await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
      }
    }
  } else {
    await chrome.alarms.clear(ALARM);
  }
}

async function refreshRuntime() {
  await loadActiveWatches();
  await syncAlarm(activeWatches.length > 0);
  if (activeWatches.length) {
    ensureSocket();
    startKeepalive();
  } else {
    closeSocket();
    stopKeepalive();
    await setStatus(hasWatches ? "paused" : "idle");
  }
}

async function loadActiveWatches() {
  const { watches = [] } = await chrome.storage.local.get("watches");
  hasWatches = watches.length > 0;
  const resolved = [];
  for (const watch of watches.filter(w => w.enabled)) {
    resolved.push(watch.itemId ? watch : await resolveItemId(watch));
  }
  activeWatches = resolved;
  return activeWatches;
}

// Las vigilancias creadas con versiones antiguas no guardaban el itemId de
// Warframe Market. Se recupera del catálogo cacheado usando el slug.
async function resolveItemId(watch) {
  try {
    const items = await getItems();
    const item = items.find(i => i.slug === watch.slug);
    if (!item) return watch;
    const updated = { ...watch, itemId: item.id };
    const { watches = [] } = await chrome.storage.local.get("watches");
    await chrome.storage.local.set({
      watches: watches.map(w => w.id === watch.id ? updated : w)
    });
    return updated;
  } catch (error) {
    await setLastError(error);
    return watch;
  }
}

// Limpia alertas e historial de órdenes de vigilancias que ya no existen.
async function pruneWatchData() {
  const { watches = [], seenOrders = {}, alerts = [] } = await chrome.storage.local.get(["watches", "seenOrders", "alerts"]);
  const ids = new Set(watches.map(w => w.id));
  const nextSeen = {};
  for (const [id, list] of Object.entries(seenOrders)) {
    if (ids.has(id)) nextSeen[id] = list;
  }
  await chrome.storage.local.set({
    seenOrders: nextSeen,
    alerts: alerts.filter(a => ids.has(a.watchId))
  });
}

function isSocketOpen() {
  return Boolean(socket && socket.readyState === WebSocket.OPEN);
}

function ensureSocket() {
  if (!activeWatches.length) {
    closeSocket();
    return;
  }
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;

  closeSocket();
  let ws;
  try {
    ws = new WebSocket(WS_URL, WS_PROTOCOL);
  } catch (error) {
    setStatus("error");
    setLastError(new Error(t("errorSocketOpen", [String(error.message || error)])));
    scheduleReconnect();
    return;
  }
  socket = ws;
  setStatus("connecting");

  ws.addEventListener("open", () => {
    if (socket !== ws) return;
    reconnectAttempts = 0;
    subscribeId = crypto.randomUUID();
    try {
      ws.send(JSON.stringify({
        route: SUBSCRIBE_ROUTE,
        id: subscribeId,
        payload: { platform: PLATFORM, crossplay: CROSSPLAY }
      }));
    } catch (error) {
      setStatus("error");
      setLastError(new Error(t("errorSubscribe", [String(error.message || error)])));
      closeSocket();
      scheduleReconnect();
    }
  });

  ws.addEventListener("message", (event) => handleSocketMessage(event.data));

  ws.addEventListener("close", () => {
    // Ignora el cierre de un socket antiguo que ya fue reemplazado.
    if (socket !== ws) return;
    socket = null;
    subscribeId = null;
    if (activeWatches.length) {
      setStatus("reconnecting");
      scheduleReconnect();
    }
  });

  ws.addEventListener("error", () => {
    // El evento "close" que viene después se encarga de reconectar.
  });
}

function closeSocket() {
  const old = socket;
  socket = null;
  subscribeId = null;
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  if (old) {
    try { old.close(); } catch (_) {}
  }
}

function scheduleReconnect() {
  if (!activeWatches.length || reconnectTimer) return;
  const delayMs = Math.min(30000, 1000 * Math.pow(2, reconnectAttempts));
  reconnectAttempts += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    ensureSocket();
  }, delayMs);
}

function startKeepalive() {
  if (keepaliveTimer || !activeWatches.length) return;
  keepaliveTimer = setInterval(() => {
    if (!activeWatches.length) {
      stopKeepalive();
      return;
    }
    // Cualquier llamada a la API de extensiones reinicia el temporizador de
    // inactividad del service worker. Así el WebSocket no se cierra solo.
    chrome.runtime.getPlatformInfo().catch(() => {});
    ensureSocket();
  }, KEEPALIVE_MS);
}

function stopKeepalive() {
  clearInterval(keepaliveTimer);
  keepaliveTimer = null;
}

function handleSocketMessage(raw) {
  let message;
  try {
    message = JSON.parse(raw);
  } catch (_) {
    return;
  }
  if (!message || typeof message.route !== "string") return;

  if (message.route === NEW_ORDER_ROUTE) {
    const order = message.payload;
    if (!order) return;
    const itemId = order.itemId || order.item?.id;
    const slug = order.item?.slug;
    // La suscripción es global: llegan órdenes de todos los objetos.
    const matches = activeWatches.filter(w =>
      itemId ? w.itemId === itemId : (slug && w.slug === slug)
    );
    for (const watch of matches) {
      enqueueProcess(watch, [order]).catch(error => setLastError(error));
    }
    return;
  }

  if (message.route === `${SUBSCRIBE_ROUTE}:ok`) {
    setStatus("connected");
    // Al conectar (o reconectar) se recupera lo que pudiera haberse perdido.
    // Si la revisión acaba de hacerse, no se repite la consulta.
    if (activeWatches.length && Date.now() - lastSnapshotAt > 5000) {
      checkAllWatches().catch(error => setLastError(error));
    }
    return;
  }

  if (message.route === `${SUBSCRIBE_ROUTE}:error`) {
    if (message.payload === "app.errors.alreadySubscribed") {
      setStatus("connected");
    } else {
      setStatus("error");
      setLastError(new Error(t("errorSubscriptionRejected", [String(message.payload || "?")])));
    }
  }
}

// Serializa el procesado de órdenes para que la foto HTTP y los eventos
// WebSocket no compitan al leer/escribir seenOrders y alerts.
function enqueueProcess(watch, orders) {
  const run = orderQueue.then(() => processOrders(watch, orders));
  orderQueue = run.catch(error => setLastError(error));
  return run;
}

async function checkNow() {
  await loadActiveWatches();
  if (!activeWatches.length) {
    await setStatus(hasWatches ? "paused" : "idle");
    return;
  }
  ensureSocket();
  startKeepalive();
  try {
    await checkAllWatches();
  } catch (error) {
    await setLastError(error);
    throw error;
  }
  if (!isSocketOpen()) {
    await setStatus("backup");
  }
}

async function runMaintenance() {
  await loadActiveWatches();
  if (!activeWatches.length) {
    closeSocket();
    stopKeepalive();
    await syncAlarm(false);
    await setStatus(hasWatches ? "paused" : "idle");
    return;
  }
  ensureSocket();
  startKeepalive();
  try {
    await checkAllWatches();
    if (!isSocketOpen()) {
      await setStatus("backup");
    }
  } catch (error) {
    await setLastError(error);
  }
}

// Evita que una revisión de mantenimiento y otra de reconexión se solapen.
function checkAllWatches() {
  if (checkInProgress) return checkInProgress;
  checkInProgress = doCheckAllWatches().finally(() => { checkInProgress = null; });
  return checkInProgress;
}

async function doCheckAllWatches() {
  lastSnapshotAt = Date.now();
  const watches = activeWatches.slice();
  let firstError = null;
  for (let i = 0; i < watches.length; i++) {
    if (i > 0) await delay(REQUEST_GAP_MS);
    try {
      await checkOneWatch(watches[i]);
    } catch (error) {
      if (!firstError) firstError = error;
      await setLastError(error);
    }
  }
  if (firstError) throw firstError;
}

async function ensureOffscreen() {
  if (!chrome.offscreen) return;
  const exists = await chrome.offscreen.hasDocument?.();
  if (!exists) {
    try {
      await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: ["AUDIO_PLAYBACK", "CLIPBOARD"],
        justification: "Reproducir un aviso sonoro y copiar el mensaje de la oferta al portapapeles."
      });
    } catch (e) {
      // Puede existir ya por una carrera de inicialización.
    }
  }
}

function sendToOffscreen(message) {
  try {
    const pending = chrome.runtime.sendMessage(message);
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch (_) {
    // El documento offscreen aún no está listo; no hay nada más que hacer.
  }
}

async function playAlertSound() {
  await ensureOffscreen();
  sendToOffscreen({ target: "offscreen", type: "PLAY_SOUND" });
}

async function copyToClipboard(text) {
  if (!text) return;
  await ensureOffscreen();
  sendToOffscreen({ target: "offscreen", type: "COPY_TEXT", text });
}

// Mensaje listo para pegar en el chat del juego.
// Si la oferta es de venta (type "sell"), nosotros queremos comprar; y al revés.
function buildWhisper(alert) {
  const action = alert.type === "sell" ? "buy" : "sell";
  return `/w ${alert.seller} Hi! I want to ${action}: "${alert.itemName}" for ${alert.price} platinum. (warframe.market)`;
}

// Si varias ofertas coinciden a la vez, se elige la mejor para el portapapeles:
// la más barata si compramos y la más cara si vendemos.
function pickBestAlert(alerts) {
  return alerts.reduce((best, alert) => {
    if (!best) return alert;
    if (best.type !== alert.type) return best;
    if (alert.type === "sell") return alert.price < best.price ? alert : best;
    return alert.price > best.price ? alert : best;
  }, null);
}

async function getItems() {
  const cached = await chrome.storage.local.get(["itemsCache", "itemsCacheAt", "itemsCacheLang"]);
  if (cached.itemsCache && cached.itemsCacheLang === CATALOG_LANG && Date.now() - (cached.itemsCacheAt || 0) < 6 * 60 * 60 * 1000) {
    return cached.itemsCache;
  }
  const response = await fetch(`${API}/items`, {
    headers: { "Accept": "application/json", "Language": CATALOG_LANG, "X-Client": CLIENT_HEADER }
  });
  if (!response.ok) throw new Error(t("errorCatalogStatus", [String(response.status)]));
  const json = await response.json();
  const raw = Array.isArray(json.data) ? json.data : (Array.isArray(json) ? json : []);
  const items = raw.filter(x => x && x.slug).map(x => ({
    id: x.id,
    slug: x.slug,
    name: x.i18n?.[CATALOG_LANG]?.name || x.i18n?.en?.name || x.i18n?.es?.name || x.slug.replaceAll("_", " "),
    tradable: x.tradable !== false
  })).filter(x => x.tradable);
  await chrome.storage.local.set({ itemsCache: items, itemsCacheAt: Date.now(), itemsCacheLang: CATALOG_LANG });
  return items;
}

// Petición HTTP de foto/reconciliación de un objeto.
async function checkOneWatch(watch) {
  lastSnapshotAt = Date.now();
  const url = `${API}/orders/item/${encodeURIComponent(watch.slug)}`;
  let response;
  try {
    response = await fetch(url, {
      headers: { "Accept": "application/json", "Language": CATALOG_LANG, "X-Client": CLIENT_HEADER },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch (error) {
    const reason = error?.name === "TimeoutError" ? t("reasonTimeout") : String(error.message || error);
    throw new Error(t("errorConnect", [reason]));
  }
  if (!response.ok) throw new Error(t("errorQueryItem", [watch.name, String(response.status)]));
  const json = await response.json();
  const orders = Array.isArray(json.data) ? json.data : [];
  await enqueueProcess(watch, orders);
  await chrome.storage.local.set({ lastCheck: Date.now(), lastError: "" });
}

async function processOrders(watch, orders) {
  // Si la vigilancia se eliminó o pausó mientras había órdenes en cola, se descartan.
  if (!activeWatches.some(w => w.id === watch.id)) return;
  const { seenOrders = {}, alerts = [] } = await chrome.storage.local.get(["seenOrders", "alerts"]);
  const seen = new Set(seenOrders[watch.id] || []);
  const matches = [];

  for (const order of orders) {
    const type = String(order.type || "").toLowerCase();
    const price = Number(order.platinum);
    const limit = Number(watch.price);
    // Warframe Market v2: type="sell" means this player sells (WTS);
    // type="buy" means this player buys (WTB).
    // Only "ingame" corresponds to the requested "Online in game" status.
    const userStatus = String(order.user?.status || "").toLowerCase();
    if (!order.id || !Number.isFinite(price) || !Number.isFinite(limit) || userStatus !== "ingame") continue;

    // Express the rule from OUR point of view, not the other player's:
    // i_buy: we want to buy -> match their SELL/WTS order at or below our max.
    // i_sell: we want to sell -> match their BUY/WTB order at or above our min.
    const isMatch =
      (watch.intent === "i_buy" && type === "sell" && price <= limit) ||
      (watch.intent === "i_sell" && type === "buy" && price >= limit) ||
      (watch.intent === "both" && (
        (type === "sell" && price <= limit) ||
        (type === "buy" && price >= limit)
      ));

    if (!isMatch || seen.has(order.id)) continue;
    seen.add(order.id);
    matches.push({ order, type, price, limit });
  }

  seenOrders[watch.id] = Array.from(seen).slice(-1000);
  if (matches.length) {
    const freshAlerts = matches.map(({ order, type, price, limit }) => ({
      id: `${watch.id}:${order.id}`,
      watchId: watch.id,
      itemName: watch.name,
      intent: watch.intent,
      type,
      price,
      limit,
      orderId: order.id,
      seller: order.user?.ingameName || order.user?.slug || t("sellerFallback"),
      status: order.user?.status || "unknown",
      createdAt: order.createdAt || new Date().toISOString(),
      alertedAt: Date.now(),
      url: `https://warframe.market/es/items/${encodeURIComponent(watch.slug)}`
    }));
    const best = pickBestAlert(freshAlerts);
    const merged = [...freshAlerts.reverse(), ...alerts].slice(0, 100);
    await chrome.storage.local.set({ seenOrders, alerts: merged });

    const settings = await getSettings();
    // Sonido único: un solo aviso aunque coincidan varias órdenes.
    if (settings.soundEnabled) await playAlertSound();
    if (settings.clipboardEnabled && best) await copyToClipboard(buildWhisper(best));
    if (settings.notificationsEnabled) {
      for (const alert of freshAlerts) {
        chrome.notifications.create(alert.id, {
          type: "basic",
          iconUrl: "icon.png",
          title: t("notificationTitle", [alert.itemName, String(alert.price)]),
          message: alert.type === "sell"
            ? t("notificationSell", [String(alert.price), String(alert.limit), alert.seller])
            : t("notificationBuy", [String(alert.price), String(alert.limit), alert.seller]),
          priority: 2
        });
      }
    }
  } else {
    await chrome.storage.local.set({ seenOrders });
  }
}

// Al despertar el service worker, reconecta el WebSocket y recrea la alarma.
(async () => {
  try {
    await ensureOffscreen();
    await refreshRuntime();
  } catch (_) {
    // Sin conexión o sin almacenamiento todavía; la siguiente alarma reintenta.
  }
})();
