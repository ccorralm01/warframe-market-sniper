// Content script de WFMarket Sniper en páginas reales de warframe.market.
//
// El servidor solo acepta el WebSocket si el Origin es https://warframe.market
// (rechaza con 403 chrome-extension:// y null). Por eso la conexión se abre
// desde la propia web y los eventos se reenvían al service worker. Si no hay
// ninguna pestaña de warframe.market abierta, el service worker usa revisión
// HTTP cada 10 s como respaldo.
(() => {
  // Evita registrar dos veces el script si se inyecta de nuevo.
  if (globalThis.__wfmSniperContent) return;
  globalThis.__wfmSniperContent = true;

  const WS_URL = "wss://ws.warframe.market/socket";
  const WS_PROTOCOL = "wfm";
  const SUBSCRIBE_ROUTE = "@wfm|cmd/subscribe/newOrders";
  const NEW_ORDER_ROUTE = "@wfm|event/subscriptions/newOrder";
  // Latido: mantiene despierto al service worker y confirma que el socket sigue vivo.
  const HEARTBEAT_MS = 20000;
  // Si el servidor no confirma la suscripción, se cierra y se reintenta.
  const ACK_TIMEOUT_MS = 10000;
  const RETRY_BASE_MS = 3000;
  const RETRY_MAX_MS = 60000;

  let socket = null;
  let retryTimer = null;
  let heartbeatTimer = null;
  let ackTimer = null;
  let attempts = 0;
  // Solo se conecta si hay alguna vigilancia activa.
  let wanted = false;

  function post(payload) {
    try {
      const pending = chrome.runtime.sendMessage(payload);
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    } catch (_) {
      // El service worker puede estar arrancando; el siguiente latido reintenta.
    }
  }

  function report(connected, reason) {
    post({ type: "WFM_SOCKET_STATUS", connected, reason: reason || "" });
  }

  function startHeartbeat() {
    if (heartbeatTimer) return;
    heartbeatTimer = setInterval(() => {
      post({ type: "WFM_SOCKET_HEARTBEAT" });
    }, HEARTBEAT_MS);
  }

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function clearAckTimer() {
    if (ackTimer) {
      clearTimeout(ackTimer);
      ackTimer = null;
    }
  }

  // El servidor confirma la suscripción con "@wfm|cmd/subscribe/newOrders:ok".
  // Solo entonces se avisa al service worker de que hay tiempo real.
  function markSubscribed(ws) {
    if (socket !== ws) return;
    clearAckTimer();
    attempts = 0;
    report(true);
    startHeartbeat();
  }

  function failSubscription(ws, reason) {
    if (socket !== ws) return;
    clearAckTimer();
    report(false, reason);
    try { ws.close(); } catch (_) {}
  }

  function scheduleRetry() {
    if (!wanted || retryTimer) return;
    const wait = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * Math.pow(2, attempts));
    attempts += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      connect();
    }, wait);
  }

  function connect() {
    if (!wanted) return;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;

    let ws;
    try {
      ws = new WebSocket(WS_URL, WS_PROTOCOL);
    } catch (_) {
      scheduleRetry();
      return;
    }
    socket = ws;

    ws.addEventListener("open", () => {
      if (socket !== ws) return;
      attempts = 0;
      try {
        ws.send(JSON.stringify({
          route: SUBSCRIBE_ROUTE,
          id: crypto.randomUUID(),
          payload: { platform: "pc", crossplay: false }
        }));
      } catch (_) {
        // Si el envío falla, el evento "close" reconecta.
        try { ws.close(); } catch (__) {}
        return;
      }
      // No se marca "en vivo" hasta recibir el :ok. Si no llega, se reintenta.
      ackTimer = setTimeout(() => failSubscription(ws, "subscribe-timeout"), ACK_TIMEOUT_MS);
    });

    ws.addEventListener("message", event => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      if (!message || typeof message.route !== "string") return;

      if (message.route === `${SUBSCRIBE_ROUTE}:ok` ||
          (message.route === `${SUBSCRIBE_ROUTE}:error` && message.payload === "app.errors.alreadySubscribed")) {
        markSubscribed(ws);
        return;
      }

      if (message.route === `${SUBSCRIBE_ROUTE}:error`) {
        failSubscription(ws, `subscribe:${String(message.payload || "error")}`);
        return;
      }

      if (message.route !== NEW_ORDER_ROUTE || !message.payload) return;
      // Recibir una orden también confirma que la suscripción está activa.
      markSubscribed(ws);
      post({ type: "WFM_SOCKET_EVENT", order: message.payload });
    });

    ws.addEventListener("close", () => {
      if (socket !== ws) return;
      socket = null;
      clearAckTimer();
      stopHeartbeat();
      report(false, "close");
      scheduleRetry();
    });

    ws.addEventListener("error", () => {
      // El evento "close" que viene después se encarga de reconectar.
    });
  }

  function disconnect(reason) {
    wanted = false;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    clearAckTimer();
    stopHeartbeat();
    const old = socket;
    socket = null;
    if (old) {
      try { old.close(); } catch (_) {}
    }
    report(false, reason || "stop");
  }

  async function hasActiveWatches() {
    try {
      const { watches = [] } = await chrome.storage.local.get("watches");
      return watches.some(watch => watch.enabled !== false);
    } catch (_) {
      return false;
    }
  }

  async function sync() {
    if (await hasActiveWatches()) {
      wanted = true;
      connect();
    } else {
      disconnect("no-watches");
    }
  }

  // Al crear, pausar o eliminar vigilancias, el popup escribe en storage y
  // este listener conecta o desconecta el socket al momento.
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.watches) sync();
    });
  } catch (_) {
    // Sin acceso a storage.onChanged se mantiene el estado inicial.
  }

  sync();
})();
