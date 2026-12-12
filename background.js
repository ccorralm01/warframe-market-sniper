importScripts("i18n.js");
importScripts("trade-rules.js");

const API = "https://api.warframe.market/v2";
// El WebSocket da alertas instantáneas, pero Warframe Market solo lo acepta si
// el Origin es https://warframe.market (rechaza chrome-extension:// con 403).
// Por eso lo abre un content script en la propia web (content.js) y reenvía
// los eventos aquí. Sin una pestaña de warframe.market abierta, se usa
// revisión HTTP cada 30 s como respaldo.
const POLL_SECONDS = 30;
const POLL_MS = POLL_SECONDS * 1000;
// Con el WebSocket conectado, la revisión HTTP se espacia: solo hace falta
// para detectar cambios de precio o de estado, porque el socket únicamente
// avisa de órdenes nuevas.
const SOCKET_STALE_MS = 45000;
const LIVE_RECONCILE_MS = 30000;

// Máximo de vigilancias a la vez. Cada una se revisa cada 30 s con el
// endpoint /top, que devuelve como mucho 5 ofertas de venta y 5 de compra
// en unos pocos KB. Con 10 vigilancias son unas 1.200 consultas/hora
// (0,33/s de media), muy por debajo del límite público de 3/s.
const MAX_WATCHES = 10;

// La alarma NO se usa para escanear cada pocos segundos: solo es la red de
// seguridad que revive el service worker si el intervalo se ha perdido.
const ALARM = "wfm-maintenance";
const MAINTENANCE_SECONDS = 30;
const MAINTENANCE_MINUTES = MAINTENANCE_SECONDS / 60;
// Pequeña pausa entre consultas para no lanzar todas de golpe.
const REQUEST_GAP_MS = 350;
// Espera mínima entre comprobaciones manuales para no saturar la API.
const MANUAL_CHECK_COOLDOWN_MS = 5000;
const REQUEST_TIMEOUT_MS = 8000;
const CLIENT_HEADER = "WFMarketSniper/0.8.0";
const APP_VERSION = CLIENT_HEADER.slice(CLIENT_HEADER.indexOf("/") + 1);
// Copia de seguridad: vigilancias y ajustes. El sonido propio puede ocupar
// hasta 2 MB, así que el límite del JSON es algo mayor.
const BACKUP_APP = "WFMarketSniper";
const BACKUP_FORMAT = 1;
const MAX_BACKUP_BYTES = 4 * 1024 * 1024;
const TEST_NOTIFICATION_PREFIX = "wfm-test-";
// Las reglas de Warframe Market piden un User-Agent que identifique la
// aplicación. fetch() no permite cambiarlo desde JavaScript, así que se
// modifica la cabecera de las llamadas a api.warframe.market con una regla
// declarativeNetRequest. X-Client se mantiene como identificación adicional.
const CLIENT_USER_AGENT = `${CLIENT_HEADER} (+https://github.com/ccorralm01/warframe-market-sniper)`;
const CLIENT_UA_RULE_ID = 1001;
// Versión del catálogo en caché. Al cambiarla se refresca una vez para
// incluir campos nuevos, como el nombre en inglés para el portapapeles.
const ITEMS_CACHE_VERSION = 2;
// Límites de memoria local para no crecer sin control.
const MAX_SEEN_ORDERS = 1000;
const MAX_ALERTS = 100;
// Sonido propio: como máximo 2 MB de archivo (el data URL ocupa algo más).
const MAX_CUSTOM_SOUND_DATA_URL = 3_000_000;
const MAX_CUSTOM_SOUND_NAME = 120;
const BADGE_COLOR = "#d7a93b";
const BADGE_TEXT_COLOR = "#171717";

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
  clipboardEnabled: false,
  customSound: "",
  customSoundName: ""
};

let activeWatches = [];
let hasWatches = false;
let checkInProgress = null;
let pollTimer = null;
let stateQueue = Promise.resolve();
// Pestañas de warframe.market con el WebSocket abierto: id -> último latido.
const socketTabs = new Map();
let socketLive = false;
let lastHttpCheckAt = 0;

// El navegador no deja fijar User-Agent desde fetch. Esta regla solo afecta a
// las peticiones HTTP a la API (no al handshake WebSocket, que Chrome no deja
// modificar con declarativeNetRequest).
async function ensureClientUserAgent() {
  if (!chrome.declarativeNetRequest?.updateDynamicRules) return;
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [CLIENT_UA_RULE_ID],
      addRules: [{
        id: CLIENT_UA_RULE_ID,
        priority: 1,
        action: {
          type: "modifyHeaders",
          requestHeaders: [
            { header: "user-agent", operation: "set", value: CLIENT_USER_AGENT }
          ]
        },
        condition: {
          requestDomains: ["api.warframe.market"],
          resourceTypes: ["xmlhttprequest"]
        }
      }]
    });
  } catch (error) {
    console.warn("WFMarket Sniper: no se pudo configurar el User-Agent", error);
  }
}

// Al pulsar una notificación se abre el objeto en Warframe Market. El ID es
// el de la alerta, así que no hace falta guardar una tabla de enlaces.
if (chrome.notifications?.onClicked) {
  chrome.notifications.onClicked.addListener(notificationId => {
    try { chrome.notifications.clear(notificationId); } catch (_) {}
    return (async () => {
      const id = String(notificationId || "");
      if (id.startsWith(TEST_NOTIFICATION_PREFIX)) {
        await chrome.tabs.create({ url: "https://warframe.market/" });
        return;
      }
      const { alerts = [] } = await chrome.storage.local.get("alerts");
      const alert = alerts.find(item => (item.id || alertKey(item.watchId, item.orderId)) === id);
      const url = alert?.slug ? marketItemUrl(alert.slug, CATALOG_LANG) : "https://warframe.market/";
      await chrome.tabs.create({ url });
    })().catch(error => console.warn("WFMarket Sniper: no se pudo abrir la notificación", error));
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  await i18nReady;
  await ensureOffscreen();
  await ensureClientUserAgent();
  // Limpia la alarma de la versión anterior, que escaneaba cada minuto.
  await chrome.alarms.clear("wfm-price-check");

  const stored = await chrome.storage.local.get(["watches", "alerts", "seenOrders", "logicVersion"]);
  let watches = stored.watches || [];

  // Migra las etiquetas antiguas al modelo de intención actual.
  if (stored.logicVersion !== 2) {
    watches = watches.map(w => ({
      ...w,
      intent: normalizeIntent(w.intent || w.mode) || "both",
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
    await enqueueState(() => pruneWatchData(watches));
  }

  await refreshRuntime();
});

chrome.runtime.onStartup.addListener(async () => {
  await i18nReady;
  await ensureOffscreen();
  await ensureClientUserAgent();
  await refreshRuntime();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM) return;
  try {
    await i18nReady;
    await runMaintenance();
  } catch (error) {
    await setLastError(error);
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
      // Mensajes del content script de warframe.market (content.js).
      if (message?.type === "WFM_SOCKET_STATUS") {
        recordSocketActivity(sender?.tab?.id, message.connected !== false);
        await refreshSocketStatus();
        sendResponse({ ok: true });
        return;
      }
      if (message?.type === "WFM_SOCKET_HEARTBEAT") {
        recordSocketActivity(sender?.tab?.id, true);
        await refreshSocketStatus();
        sendResponse({ ok: true });
        return;
      }
      if (message?.type === "WFM_SOCKET_EVENT") {
        recordSocketActivity(sender?.tab?.id, true);
        try {
          await handleSocketOrder(message.order);
          await refreshSocketStatus();
          sendResponse({ ok: true });
        } catch (error) {
          await setLastError(error);
          sendResponse({ ok: false, error: error.message || String(error) });
        }
        return;
      }
      if (message?.type === "SEARCH_ITEMS") {
        const items = await getItems();
        const q = String(message.query || "").trim().toLocaleLowerCase();
        const matches = !q ? [] : items.filter(item => item.name.toLocaleLowerCase().includes(q)).slice(0, 15);
        sendResponse({ ok: true, items: matches });
      } else if (message?.type === "ADD_WATCH") {
        const input = message.watch;
        const slug = String(input?.slug || "").trim();
        const name = String(input?.name || "").trim();
        const price = Number(input?.price);
        const intent = normalizeIntent(input?.intent || input?.mode);
        const itemId = String(input?.itemId || input?.id || "").trim();
        if (!input || typeof input !== "object" || !slug || !name || !itemId ||
            !Number.isInteger(price) || price < 1 || !intent) {
          sendResponse({ ok: false, error: t("errorInvalidWatch") });
          return;
        }

        const outcome = await enqueueState(async () => {
          const { watches = [] } = await chrome.storage.local.get("watches");
          if (watches.length >= MAX_WATCHES) return { kind: "max" };
          const duplicate = watches.some(w =>
            ((w.itemId && String(w.itemId) === itemId) || (!w.itemId && String(w.slug || "") === slug)) &&
            (normalizeIntent(w.intent || w.mode) || "both") === intent
          );
          if (duplicate) return { kind: "duplicate" };
          const saved = {
            itemId,
            slug,
            name,
            intent,
            price,
            id: crypto.randomUUID(),
            enabled: true,
            createdAt: Date.now()
          };
          await chrome.storage.local.set({ watches: [...watches, saved] });
          return { kind: "added", saved };
        });

        if (outcome.kind === "max") {
          sendResponse({ ok: false, error: t("errorMaxWatches", [String(MAX_WATCHES)]) });
          return;
        }
        if (outcome.kind === "duplicate") {
          sendResponse({ ok: true, warning: t("warningDuplicateWatch") });
          return;
        }

        const saved = outcome.saved;
        await loadActiveWatches();
        let warning = "";
        try {
          await syncAlarm(true);
        } catch (error) {
          warning = t("warningSchedule", [String(error.message || error)]);
        }
        startPolling();
        // Primera comprobación inmediata: las ofertas que ya existen también generan alerta.
        // La vigilancia ya está guardada; un fallo al consultar la API no debe
        // hacer que la interfaz informe erróneamente de que no se creó.
        try {
          await checkOneWatch(saved);
          await markCheckSuccess();
        } catch (error) {
          const checkWarning = t("warningInitialCheck", [String(error.message || error)]);
          warning = warning ? `${warning} ${checkWarning}` : checkWarning;
          await setLastError(error);
        }
        sendResponse({ ok: true, warning });
      } else if (message?.type === "REMOVE_WATCH") {
        await enqueueState(async () => {
          const { watches = [] } = await chrome.storage.local.get("watches");
          const next = watches.filter(w => w.id !== message.id);
          await chrome.storage.local.set({ watches: next });
          await pruneWatchData(next);
        });
        await loadActiveWatches();
        try {
          await syncAlarm(activeWatches.length > 0);
        } catch (error) {
          await setLastError(error);
        }
        if (activeWatches.length) {
          startPolling();
        } else {
          stopPolling();
          await setStatus(hasWatches ? "paused" : "idle");
          await setLastError(null);
        }
        sendResponse({ ok: true });
      } else if (message?.type === "CLEAR_ALERTS") {
        // Solo borra el historial; seenOrders se conserva para no volver a
        // notificar las mismas órdenes ya vistas.
        await enqueueState(() => chrome.storage.local.set({ alerts: [], unreadAlerts: 0 }));
        await updateBadge(0);
        sendResponse({ ok: true });
      } else if (message?.type === "MARK_ALERTS_READ") {
        await enqueueState(() => chrome.storage.local.set({ unreadAlerts: 0 }));
        await updateBadge(0);
        sendResponse({ ok: true });
      } else if (message?.type === "UPDATE_WATCH_PRICE") {
        const price = Number(message.price);
        if (!Number.isInteger(price) || price < 1) {
          sendResponse({ ok: false, error: t("errorPriceInteger") });
          return;
        }
        const updated = await enqueueState(async () => {
          const { watches = [] } = await chrome.storage.local.get("watches");
          const existing = watches.find(w => w.id === message.id);
          if (!existing) return null;
          const next = watches.map(w => w.id === message.id ? { ...w, price } : w);
          await chrome.storage.local.set({ watches: next });
          return { ...existing, price };
        });
        if (!updated) {
          sendResponse({ ok: false, error: t("errorWatchNotFound") });
          return;
        }
        await loadActiveWatches();
        let warning = "";
        const watch = activeWatches.find(w => w.id === message.id);
        if (watch) {
          // Aplica el nuevo precio de inmediato sobre las ofertas ya publicadas.
          try {
            await checkOneWatch(watch);
            await markCheckSuccess();
          } catch (error) {
            warning = t("errorPriceSavedCheck", [String(error.message || error)]);
            await setLastError(error);
          }
        }
        sendResponse({ ok: true, warning });
      } else if (message?.type === "REMOVE_ALERT") {
        // Borra una alerta concreta del historial. No toca seenOrders, así que
        // esa misma orden no volverá a notificarse.
        await enqueueState(async () => {
          const { alerts = [] } = await chrome.storage.local.get("alerts");
          const alertId = item => item.id || alertKey(item.watchId, item.orderId);
          await chrome.storage.local.set({
            alerts: alerts.filter(a => alertId(a) !== message.id)
          });
        });
        sendResponse({ ok: true });
      } else if (message?.type === "UPDATE_SETTINGS") {
        // También pasa por la cola: dos cambios rápidos de ajustes no deben
        // pisarse entre sí (por ejemplo, elegir sonido y marcar una casilla).
        const outcome = await enqueueState(async () => {
          const { settings = {} } = await chrome.storage.local.get("settings");
          const next = { ...DEFAULT_SETTINGS, ...settings };
          const incoming = message.settings || message;
          for (const key of ["soundEnabled", "notificationsEnabled", "clipboardEnabled"]) {
            if (typeof incoming[key] === "boolean") next[key] = incoming[key];
          }
          if (incoming.customSound !== undefined || incoming.customSoundName !== undefined) {
            const sound = incoming.customSound !== undefined ? incoming.customSound : next.customSound;
            if (typeof sound !== "string" || (sound && !/^data:audio\/[a-z0-9.+-]+;base64,/i.test(sound))) {
              return { ok: false, error: t("errorSoundType") };
            }
            if (sound.length > MAX_CUSTOM_SOUND_DATA_URL) {
              return { ok: false, error: t("errorSoundSize") };
            }
            next.customSound = sound;
            if (incoming.customSoundName !== undefined) {
              if (typeof incoming.customSoundName !== "string") {
                return { ok: false, error: t("errorInvalidRequest") };
              }
              next.customSoundName = incoming.customSoundName.slice(0, MAX_CUSTOM_SOUND_NAME);
            }
            if (!sound) next.customSoundName = "";
          }
          await chrome.storage.local.set({ settings: next });
          return { ok: true, settings: publicSettings(next) };
        });
        sendResponse(outcome);
      } else if (message?.type === "PREVIEW_SOUND") {
        try {
          const settings = await getSettings();
          if (!(await playAlertSound(settings.customSound))) {
            throw new Error(t("errorPreviewSound"));
          }
          sendResponse({ ok: true });
        } catch (error) {
          sendResponse({ ok: false, error: error.message || String(error) });
        }
      } else if (message?.type === "TEST_ALERT") {
        // Prueba real de los canales activos. Ignora el silencio temporal:
        // si el usuario pulsa «Probar alerta», espera ver y oír algo.
        try {
          const settings = await getSettings();
          const useSound = settings.soundEnabled;
          const useNotification = settings.notificationsEnabled;
          const useClipboard = settings.clipboardEnabled;
          if (!useSound && !useNotification && !useClipboard) {
            sendResponse({ ok: false, error: t("testNothingEnabled") });
            return;
          }
          if (useSound) await playAlertSound(settings.customSound);
          if (useClipboard) {
            await copyToClipboard(buildWhisper({
              type: "sell",
              seller: "SamplePlayer",
              itemName: "Mesa Prime Set",
              price: 100
            }));
          }
          if (useNotification) {
            await chrome.notifications.create(`${TEST_NOTIFICATION_PREFIX}${Date.now()}`, {
              type: "basic",
              iconUrl: "icon.png",
              title: t("testNotificationTitle"),
              message: t("testNotificationBody"),
              priority: 2
            });
          }
          sendResponse({ ok: true });
        } catch (error) {
          sendResponse({ ok: false, error: error.message || String(error) });
        }
      } else if (message?.type === "SET_MUTE") {
        const minutes = Number(message.minutes);
        if (!Number.isFinite(minutes) || minutes < 0 || minutes > 24 * 60) {
          sendResponse({ ok: false, error: t("errorInvalidRequest") });
          return;
        }
        const mutedUntil = minutes > 0 ? Date.now() + Math.round(minutes * 60000) : 0;
        await chrome.storage.local.set({ mutedUntil });
        sendResponse({ ok: true, mutedUntil });
      } else if (message?.type === "EXPORT_DATA") {
        const { watches = [], settings = {}, uiLanguage = "auto" } =
          await chrome.storage.local.get(["watches", "settings", "uiLanguage"]);
        sendResponse({ ok: true, data: buildBackup(watches, settings, uiLanguage) });
      } else if (message?.type === "IMPORT_DATA") {
        const parsed = parseBackup(message.data);
        if (!parsed.ok) {
          sendResponse(parsed);
          return;
        }
        await enqueueState(() => chrome.storage.local.set({
          watches: parsed.watches,
          settings: parsed.settings,
          uiLanguage: parsed.uiLanguage,
          alerts: [],
          seenOrders: {},
          unreadAlerts: 0,
          lastCheck: 0,
          lastManualCheckAt: 0,
          lastError: "",
          mutedUntil: 0,
          logicVersion: 2
        }));
        await loadI18n(parsed.uiLanguage);
        CATALOG_LANG = catalogLanguage(i18nLanguage);
        await refreshRuntime();
        await updateBadge(0);
        sendResponse({ ok: true, imported: parsed.watches.length, uiLanguage: parsed.uiLanguage });
      } else if (message?.type === "TOGGLE_WATCH") {
        await enqueueState(async () => {
          const { watches = [] } = await chrome.storage.local.get("watches");
          const next = watches.map(w => w.id === message.id ? { ...w, enabled: !w.enabled } : w);
          await chrome.storage.local.set({ watches: next });
        });
        await loadActiveWatches();
        if (activeWatches.length) {
          startPolling();
          try {
            await syncAlarm(true);
          } catch (error) {
            await setLastError(error);
          }
        } else {
          stopPolling();
          try {
            await syncAlarm(false);
          } catch (error) {
            await setLastError(error);
          }
          await setStatus(hasWatches ? "paused" : "idle");
        }
        sendResponse({ ok: true });
      } else if (message?.type === "CHECK_NOW") {
        const { lastManualCheckAt = 0 } = await chrome.storage.local.get("lastManualCheckAt");
        const remaining = MANUAL_CHECK_COOLDOWN_MS - (Date.now() - (Number(lastManualCheckAt) || 0));
        if (remaining > 0) {
          sendResponse({
            ok: false,
            error: t("errorCheckCooldown", [String(Math.ceil(remaining / 1000))]),
            retryInMs: remaining
          });
          return;
        }
        await chrome.storage.local.set({ lastManualCheckAt: Date.now() });
        try {
          await checkNow();
          sendResponse({ ok: true });
        } catch (error) {
          sendResponse({ ok: false, error: error.message || String(error) });
        } finally {
          // La espera empieza cuando termina la comprobación.
          await chrome.storage.local.set({ lastManualCheckAt: Date.now() });
        }
      } else if (message?.type === "SET_UI_LANGUAGE") {
        const language = message.language === "auto" ? "auto" : normalizeLanguage(message.language);
        await chrome.storage.local.set({ uiLanguage: language });
        await loadI18n(language);
        CATALOG_LANG = catalogLanguage(i18nLanguage);
        sendResponse({ ok: true, language });
      } else if (message?.type === "GET_STATE") {
        const state = await chrome.storage.local.get(["watches", "alerts", "unreadAlerts", "lastCheck", "status", "lastError", "settings", "uiLanguage", "lastManualCheckAt", "mutedUntil"]);
        sendResponse({
          ok: true,
          ...state,
          uiLanguage: state.uiLanguage || "auto",
          lastManualCheckAt: Number(state.lastManualCheckAt) || 0,
          mutedUntil: Number(state.mutedUntil) || 0,
          settings: publicSettings(state.settings),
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

async function markCheckSuccess() {
  await chrome.storage.local.set({ lastCheck: Date.now(), lastError: "" });
}

// Aviso sobre el icono de la barra: número de alertas nuevas sin leer.
async function updateBadge(count) {
  const action = chrome.action;
  if (!action?.setBadgeText) return;
  const value = Math.max(0, Number(count) || 0);
  const text = value > 99 ? "99+" : (value > 0 ? String(value) : "");
  try {
    await action.setBadgeText({ text });
    if (value > 0) {
      await action.setBadgeBackgroundColor({ color: BADGE_COLOR });
      if (action.setBadgeTextColor) await action.setBadgeTextColor({ color: BADGE_TEXT_COLOR });
    }
  } catch (error) {
    console.warn("WFMarket Sniper: no se pudo actualizar el aviso del icono", error);
  }
}

async function refreshBadge() {
  const { unreadAlerts = 0 } = await chrome.storage.local.get("unreadAlerts");
  await updateBadge(Number(unreadAlerts) || 0);
}

async function getSettings() {
  const { settings = {} } = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...settings };
}

// Los ajustes que viajan al popup no incluyen el data URL del sonido:
// puede ocupar varios MB y no hace falta para dibujar la interfaz.
function publicSettings(settings) {
  const merged = { ...DEFAULT_SETTINGS, ...settings };
  return {
    soundEnabled: merged.soundEnabled,
    notificationsEnabled: merged.notificationsEnabled,
    clipboardEnabled: merged.clipboardEnabled,
    customSoundName: merged.customSoundName || "",
    hasCustomSound: Boolean(merged.customSound)
  };
}

// Copia de seguridad legible: vigilancias y ajustes, sin IDs internos ni
// historial. Así se puede restaurar en otra instalación sin arrastrar datos
// de alertas antiguas.
function buildBackup(watches, settings, uiLanguage) {
  const merged = { ...DEFAULT_SETTINGS, ...settings };
  return {
    app: BACKUP_APP,
    format: BACKUP_FORMAT,
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    uiLanguage: ["auto", "es", "en"].includes(uiLanguage) ? uiLanguage : "auto",
    watches: (Array.isArray(watches) ? watches : []).map(watch => ({
      itemId: watch?.itemId ? String(watch.itemId) : "",
      slug: String(watch?.slug || ""),
      name: String(watch?.name || ""),
      intent: normalizeIntent(watch?.intent || watch?.mode) || "both",
      price: Number(watch?.price),
      enabled: watch?.enabled !== false,
      createdAt: Number(watch?.createdAt) || Date.now()
    })),
    settings: {
      soundEnabled: merged.soundEnabled !== false,
      notificationsEnabled: merged.notificationsEnabled !== false,
      clipboardEnabled: merged.clipboardEnabled === true,
      customSound: typeof merged.customSound === "string" ? merged.customSound : "",
      customSoundName: String(merged.customSoundName || "")
    }
  };
}

// Valida el JSON de importación antes de tocar nada. Si un solo elemento es
// inválido se rechaza el archivo completo para no restaurar datos a medias.
function parseBackup(data) {
  if (!data || typeof data !== "object" || data.app !== BACKUP_APP || !Array.isArray(data.watches)) {
    return { ok: false, error: t("errorInvalidBackup") };
  }
  let size = 0;
  try {
    size = JSON.stringify(data).length;
  } catch (_) {
    return { ok: false, error: t("errorInvalidBackup") };
  }
  if (size > MAX_BACKUP_BYTES) return { ok: false, error: t("errorBackupTooLarge") };

  const watches = [];
  const keys = new Set();
  for (const raw of data.watches) {
    if (watches.length >= MAX_WATCHES) break;
    if (!raw || typeof raw !== "object") return { ok: false, error: t("errorInvalidBackup") };
    const slug = String(raw.slug || "").trim();
    const name = String(raw.name || "").trim();
    const price = Number(raw.price);
    const intent = normalizeIntent(raw.intent || raw.mode);
    if (!slug || !name || !Number.isInteger(price) || price < 1 || !intent) {
      return { ok: false, error: t("errorInvalidBackup") };
    }
    const itemId = raw.itemId ? String(raw.itemId).trim() : "";
    const key = `${itemId || slug}|${intent}`;
    if (keys.has(key)) continue;
    keys.add(key);
    watches.push({
      itemId,
      slug,
      name,
      intent,
      price,
      id: crypto.randomUUID(),
      enabled: raw.enabled !== false,
      createdAt: Number(raw.createdAt) || Date.now()
    });
  }
  if (data.watches.length && !watches.length) return { ok: false, error: t("errorInvalidBackup") };

  const settings = { ...DEFAULT_SETTINGS };
  if (data.settings && typeof data.settings === "object") {
    for (const key of ["soundEnabled", "notificationsEnabled", "clipboardEnabled"]) {
      if (typeof data.settings[key] === "boolean") settings[key] = data.settings[key];
    }
    if (typeof data.settings.customSound === "string") {
      const sound = data.settings.customSound;
      if (sound && !/^data:audio\/[a-z0-9.+-]+;base64,/i.test(sound)) {
        return { ok: false, error: t("errorSoundType") };
      }
      if (sound.length > MAX_CUSTOM_SOUND_DATA_URL) {
        return { ok: false, error: t("errorSoundSize") };
      }
      settings.customSound = sound;
      settings.customSoundName = typeof data.settings.customSoundName === "string"
        ? data.settings.customSoundName.slice(0, MAX_CUSTOM_SOUND_NAME)
        : "";
      if (!sound) settings.customSoundName = "";
    }
  }

  const uiLanguage = ["auto", "es", "en"].includes(data.uiLanguage) ? data.uiLanguage : "auto";
  return { ok: true, watches, settings, uiLanguage };
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Todas las escrituras que dependen de una lectura previa (vigilancias,
// alertas y seenOrders) pasan por esta cola. Así dos eventos simultáneos no
// pueden pisarse y perder datos.
function enqueueState(task) {
  const run = stateQueue.then(task);
  stateQueue = run.catch(error => {
    console.error("WFMarket Sniper: operación de estado fallida", error);
  });
  return run;
}

function enqueueProcess(watch, orders) {
  return enqueueState(() => processOrders(watch, orders));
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
  await refreshBadge();
  if (activeWatches.length) {
    startPolling();
  } else {
    stopPolling();
    await setStatus(hasWatches ? "paused" : "idle");
  }
}

async function loadActiveWatches() {
  const { watches = [] } = await chrome.storage.local.get("watches");
  hasWatches = watches.length > 0;
  const resolved = [];
  for (const watch of watches.filter(w => w.enabled !== false)) {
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
// Debe llamarse dentro de enqueueState junto con la escritura de "watches".
async function pruneWatchData(watches) {
  const { seenOrders = {}, alerts = [] } = await chrome.storage.local.get(["seenOrders", "alerts"]);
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

// --- WebSocket reenviado por el content script -----------------------------

function recordSocketActivity(tabId, connected) {
  const id = Number(tabId);
  const key = Number.isFinite(id) ? id : 0;
  if (connected) socketTabs.set(key, Date.now());
  else socketTabs.delete(key);
}

// Hay conexión en tiempo real si al menos una pestaña ha dado señales dentro
// de la ventana de frescura (el content script late cada 20 s).
function socketFresh() {
  const now = Date.now();
  let fresh = false;
  for (const [id, seen] of socketTabs) {
    if (now - seen < SOCKET_STALE_MS) fresh = true;
    else socketTabs.delete(id);
  }
  return fresh;
}

async function refreshSocketStatus() {
  const fresh = socketFresh();
  if (fresh === socketLive) return;
  socketLive = fresh;
  if (fresh) {
    await setStatus("live");
  } else if (activeWatches.length) {
    await setStatus("backup");
  }
}

// El socket avisa de órdenes nuevas de todos los objetos. Se buscan las
// vigilancias cuyo itemId (o slug, en datos antiguos) coincide.
async function handleSocketOrder(order) {
  if (!order || typeof order !== "object") return;
  if (!activeWatches.length) await loadActiveWatches();
  const itemId = String(order.itemId || order.item?.id || "");
  const slug = order.item?.slug ? String(order.item.slug) : "";
  if (!itemId && !slug) return;
  const matches = activeWatches.filter(watch =>
    itemId ? String(watch.itemId || "") === itemId : String(watch.slug || "") === slug
  );
  for (const watch of matches) {
    // La cola de estado deduplica y evita carreras con la revisión HTTP.
    await enqueueProcess(watch, [order]);
  }
  if (matches.length) {
    await chrome.storage.local.set({ lastCheck: Date.now() });
  }
}

// Revisión periódica por HTTP. Es el respaldo cuando no hay WebSocket, y una
// reconciliación más lenta cuando sí lo hay (para cambios de precio/estado).
function startPolling() {
  if (!activeWatches.length) {
    stopPolling();
    return;
  }
  if (pollTimer) return;
  if (!socketFresh()) setStatus("backup");
  pollTimer = setInterval(() => {
    if (!activeWatches.length) {
      stopPolling();
      return;
    }
    // runMaintenance lee storage y consulta la API: esas llamadas también
    // mantienen despierto el service worker mientras Chrome esté abierto.
    runMaintenance().catch(error => setLastError(error));
  }, POLL_MS);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

// Serializa el procesado de órdenes para que dos revisiones HTTP no compitan
// al leer/escribir seenOrders y alerts.
// (La implementación vive junto a enqueueState, más arriba.)

async function checkNow() {
  await loadActiveWatches();
  if (!activeWatches.length) {
    await setStatus(hasWatches ? "paused" : "idle");
    return;
  }
  startPolling();
  try {
    await checkAllWatches();
  } catch (error) {
    await setLastError(error);
    throw error;
  }
  await setStatus(socketFresh() ? "live" : "backup");
}

async function runMaintenance() {
  await loadActiveWatches();
  if (!activeWatches.length) {
    stopPolling();
    await syncAlarm(false);
    await setStatus(hasWatches ? "paused" : "idle");
    return;
  }
  startPolling();
  // Con el WebSocket activo basta con una reconciliación cada 30 s.
  if (socketFresh() && Date.now() - lastHttpCheckAt < LIVE_RECONCILE_MS) {
    await setStatus("live");
    return;
  }
  try {
    await checkAllWatches();
    lastHttpCheckAt = Date.now();
    await setStatus(socketFresh() ? "live" : "backup");
  } catch (error) {
    await setLastError(error);
    if (!socketFresh()) await setStatus("error");
  }
}

// Evita que una revisión de mantenimiento y otra de reconexión se solapen.
function checkAllWatches() {
  if (checkInProgress) return checkInProgress;
  checkInProgress = doCheckAllWatches().finally(() => { checkInProgress = null; });
  return checkInProgress;
}

async function doCheckAllWatches() {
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
  await chrome.storage.local.set({ lastCheck: Date.now() });
  lastHttpCheckAt = Date.now();
  if (firstError) throw firstError;
  // Solo se limpia el error cuando toda la ronda ha ido bien.
  await setLastError(null);
}

async function ensureOffscreen() {
  if (!chrome.offscreen) return false;
  try {
    if (await chrome.offscreen.hasDocument?.()) return true;
  } catch (error) {
    console.warn("WFMarket Sniper: no se pudo comprobar el documento offscreen", error);
  }
  try {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["AUDIO_PLAYBACK", "CLIPBOARD"],
      justification: "Reproducir un aviso sonoro y copiar el mensaje de la oferta al portapapeles."
    });
    return true;
  } catch (error) {
    // Puede existir ya por una carrera de inicialización.
    try {
      if (await chrome.offscreen.hasDocument?.()) return true;
    } catch (checkError) {
      console.warn("WFMarket Sniper: no se pudo comprobar el documento offscreen", checkError);
    }
    console.warn("WFMarket Sniper: no se pudo crear el documento offscreen", error);
    return false;
  }
}

function sendToOffscreen(message) {
  try {
    const pending = chrome.runtime.sendMessage(message);
    if (pending && typeof pending.catch === "function") {
      pending.catch(error => console.warn("WFMarket Sniper: fallo al hablar con offscreen", error));
    }
  } catch (error) {
    console.warn("WFMarket Sniper: fallo al hablar con offscreen", error);
  }
}

async function playAlertSound(soundDataUrl) {
  if (!(await ensureOffscreen())) return false;
  const sound = typeof soundDataUrl === "string" && /^data:audio\/[a-z0-9.+-]+;base64,/i.test(soundDataUrl)
    ? soundDataUrl
    : "";
  sendToOffscreen({ target: "offscreen", type: "PLAY_SOUND", sound });
  return true;
}

async function copyToClipboard(text) {
  if (!text) return;
  if (!(await ensureOffscreen())) return;
  sendToOffscreen({ target: "offscreen", type: "COPY_TEXT", text });
}

// El mensaje para el chat y la elección de la mejor oferta viven en
// trade-rules.js, junto al resto de reglas de negocio.

async function getItems() {
  const cached = await chrome.storage.local.get(["itemsCache", "itemsCacheAt", "itemsCacheLang", "itemsCacheVersion"]);
  if (cached.itemsCache && cached.itemsCacheLang === CATALOG_LANG &&
      cached.itemsCacheVersion === ITEMS_CACHE_VERSION &&
      Date.now() - (cached.itemsCacheAt || 0) < 6 * 60 * 60 * 1000) {
    return cached.itemsCache;
  }
  const response = await fetch(`${API}/items`, {
    headers: { "Accept": "application/json", "Language": CATALOG_LANG, "X-Client": CLIENT_HEADER }
  });
  if (!response.ok) throw new Error(t("errorCatalogStatus", [String(response.status)]));
  const json = await response.json();
  const raw = Array.isArray(json?.data) ? json.data : (Array.isArray(json) ? json : null);
  if (!raw) throw new Error(t("errorUnexpectedResponse"));
  const items = raw.filter(x => x && typeof x === "object" && x.slug && x.id).map(x => {
    const name = String(x.i18n?.[CATALOG_LANG]?.name || x.i18n?.en?.name || x.i18n?.es?.name || String(x.slug).replaceAll("_", " "));
    return {
      id: String(x.id),
      slug: String(x.slug),
      name,
      // Nombre en inglés: el mensaje del chat debe ir siempre en inglés, también
      // el nombre del objeto, aunque la interfaz esté en español.
      nameEn: String(x.i18n?.en?.name || name),
      tradable: x.tradable !== false
    };
  }).filter(x => x.tradable);
  await chrome.storage.local.set({
    itemsCache: items,
    itemsCacheAt: Date.now(),
    itemsCacheLang: CATALOG_LANG,
    itemsCacheVersion: ITEMS_CACHE_VERSION
  });
  return items;
}

// Nombre del objeto en inglés para el mensaje del chat. Usa el catálogo
// cacheado; si no está disponible, cae al nombre localizado.
async function englishItemName(itemId, slug, fallback) {
  try {
    const items = await getItems();
    const item = items.find(entry =>
      itemId ? String(entry.id) === String(itemId) : entry.slug === slug
    );
    return item?.nameEn || item?.name || fallback;
  } catch (_) {
    return fallback;
  }
}

// Petición HTTP ligera: solo las mejores ofertas de compra y venta del objeto.
// Pedir todas las órdenes puede devolver más de 600 KB y 1.300 ofertas; /top
// responde en unos pocos KB y basta para saber si alguna oferta encaja.
async function checkOneWatch(watch) {
  const url = `${API}/orders/item/${encodeURIComponent(watch.slug)}/top`;
  let response;
  try {
    response = await fetch(url, {
      headers: {
        "Accept": "application/json",
        "Language": CATALOG_LANG,
        "Platform": "pc",
        "X-Client": CLIENT_HEADER
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch (error) {
    const reason = error?.name === "TimeoutError" ? t("reasonTimeout") : String(error.message || error);
    throw new Error(t("errorConnect", [reason]));
  }
  if (!response.ok) throw new Error(t("errorQueryItem", [watch.name, String(response.status)]));
  let json;
  try {
    json = await response.json();
  } catch (error) {
    throw new Error(t("errorUnexpectedResponse"));
  }
  const data = json?.data;
  // /top devuelve { sell: [], buy: [] }; se acepta también un array por si
  // el servidor o una prueba antigua usan el formato de /orders/item.
  const orders = Array.isArray(data)
    ? data
    : (data && (Array.isArray(data.sell) || Array.isArray(data.buy))
      ? [...(data.sell || []), ...(data.buy || [])]
      : null);
  if (!orders) throw new Error(t("errorUnexpectedResponse"));
  await enqueueProcess(watch, orders);
}

async function processOrders(watch, orders) {
  if (!Array.isArray(orders)) return;
  // Lee la vigilancia actual de storage: si se editó, pausó o eliminó mientras
  // las órdenes estaban en cola, se usa siempre la versión más reciente.
  const { watches = [], seenOrders = {}, alerts = [], unreadAlerts = 0, mutedUntil = 0 } = await chrome.storage.local.get(["watches", "seenOrders", "alerts", "unreadAlerts", "mutedUntil"]);
  const current = watches.find(w => w.id === watch.id && w.enabled !== false);
  if (!current) return;
  const intent = normalizeIntent(current.intent || current.mode) || "both";
  const ruleWatch = { ...current, intent };
  const seen = new Set(seenOrders[current.id] || []);
  const matches = [];

  for (const order of orders) {
    const match = matchesOrder(ruleWatch, order);
    if (!match || seen.has(match.orderId)) continue;
    seen.add(match.orderId);
    matches.push({ order, ...match });
  }

  seenOrders[current.id] = Array.from(seen).slice(-MAX_SEEN_ORDERS);
  if (!matches.length) {
    await chrome.storage.local.set({ seenOrders });
    return;
  }

  const freshAlerts = matches.map(({ order, orderId, type, price, limit }) => ({
    id: alertKey(current.id, orderId),
    watchId: current.id,
    itemName: current.name,
    intent,
    type,
    price,
    limit,
    orderId,
    slug: current.slug,
    seller: order.user?.ingameName || order.user?.slug || t("sellerFallback"),
    status: order.user?.status || "unknown",
    createdAt: typeof order.createdAt === "string" ? order.createdAt : new Date().toISOString(),
    alertedAt: Date.now(),
    url: marketItemUrl(current.slug, CATALOG_LANG)
  }));

  // Si por cualquier motivo seenOrders se perdió, no se duplica una alerta
  // que ya esté en el historial.
  const existingIds = new Set(alerts.map(a => a.id || alertKey(a.watchId, a.orderId)));
  const uniqueFresh = freshAlerts.filter(alert => !existingIds.has(alert.id));
  const merged = [...uniqueFresh.slice().reverse(), ...alerts].slice(0, MAX_ALERTS);
  const nextUnread = (Number(unreadAlerts) || 0) + uniqueFresh.length;
  await chrome.storage.local.set({ seenOrders, alerts: merged, unreadAlerts: nextUnread });
  if (uniqueFresh.length) await updateBadge(nextUnread);
  if (!uniqueFresh.length) return;

  // Silencio temporal: se sigue guardando el historial y el contador, pero no
  // se reproduce sonido, ni se copia el susurro, ni se crean notificaciones.
  if (Number(mutedUntil) > Date.now()) return;

  const best = pickBestAlert(uniqueFresh);
  const settings = await getSettings();
  // Sonido único: un solo aviso aunque coincidan varias órdenes.
  if (settings.soundEnabled) {
    try {
      await playAlertSound(settings.customSound);
    } catch (error) {
      await setLastError(error);
    }
  }
  if (settings.clipboardEnabled && best) {
    try {
      // El chat del juego usa siempre inglés, también en el nombre del objeto.
      const englishName = await englishItemName(current.itemId, current.slug, current.name);
      await copyToClipboard(buildWhisper({ ...best, itemName: englishName }));
    } catch (error) {
      await setLastError(error);
    }
  }
  if (settings.notificationsEnabled) {
    for (const alert of uniqueFresh) {
      try {
        const pending = chrome.notifications.create(alert.id, {
          type: "basic",
          iconUrl: "icon.png",
          title: t("notificationTitle", [alert.itemName, String(alert.price)]),
          message: alert.type === "sell"
            ? t("notificationSell", [String(alert.price), String(alert.limit), alert.seller])
            : t("notificationBuy", [String(alert.price), String(alert.limit), alert.seller]),
          priority: 2
        });
        if (pending && typeof pending.catch === "function") {
          pending.catch(error => console.warn("WFMarket Sniper: fallo al crear la notificación", error));
        }
      } catch (error) {
        console.warn("WFMarket Sniper: fallo al crear la notificación", error);
      }
    }
  }
}

// Al despertar el service worker, recarga las vigilancias y recrea la alarma.
(async () => {
  try {
    await i18nReady;
    await ensureOffscreen();
    await ensureClientUserAgent();
    await refreshRuntime();
  } catch (error) {
    // Sin conexión o sin almacenamiento todavía; la siguiente alarma reintenta.
    console.error("WFMarket Sniper: no se pudo inicializar el service worker", error);
  }
})();
