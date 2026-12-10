// Reglas de negocio puras de WFMarket Sniper.
// No tocan chrome.* ni el DOM: así se pueden probar de forma aislada.

const TRADE_INTENTS = ["i_buy", "i_sell", "both"];

// Acepta el formato actual (i_buy/i_sell/both) y el antiguo (buy/sell).
function normalizeIntent(value) {
  const text = String(value || "").toLowerCase();
  if (text === "i_buy" || text === "buy") return "i_buy";
  if (text === "i_sell" || text === "sell") return "i_sell";
  if (text === "both") return "both";
  return null;
}

function isIngame(order) {
  return String(order?.user?.status || "").toLowerCase() === "ingame";
}

// Devuelve los datos de coincidencia o null si la orden no encaja.
// Regla desde el punto de vista del usuario:
// - i_buy: busca órdenes WTS (type "sell") a un precio <= su límite.
// - i_sell: busca órdenes WTB (type "buy") a un precio >= su límite.
// - both: cualquiera de las dos reglas anteriores.
function matchesOrder(watch, order) {
  if (!order || typeof order !== "object") return null;
  const intent = normalizeIntent(watch?.intent || watch?.mode);
  const type = String(order.type || "").toLowerCase();
  const price = Number(order.platinum);
  const limit = Number(watch?.price);
  if (!intent || !order.id || !Number.isFinite(price) || !Number.isFinite(limit)) return null;
  if (!isIngame(order)) return null;

  let matched = false;
  if (intent === "i_buy") {
    matched = type === "sell" && price <= limit;
  } else if (intent === "i_sell") {
    matched = type === "buy" && price >= limit;
  } else {
    matched = (type === "sell" && price <= limit) || (type === "buy" && price >= limit);
  }
  if (!matched) return null;
  return { orderId: order.id, type, price, limit, intent };
}

// Si varias ofertas coinciden a la vez, se elige la mejor:
// la más barata si compramos y la más cara si vendemos.
function pickBestAlert(alerts) {
  if (!Array.isArray(alerts)) return null;
  return alerts.reduce((best, alert) => {
    if (!best) return alert;
    if (best.type !== alert.type) return best;
    if (alert.type === "sell") return alert.price < best.price ? alert : best;
    return alert.price > best.price ? alert : best;
  }, null);
}

// Mensaje para el chat del juego. Se mantiene siempre en inglés.
function buildWhisper(alert) {
  const action = alert?.type === "sell" ? "buy" : "sell";
  return `/w ${alert?.seller || ""} Hi! I want to ${action}: "${alert?.itemName || ""}" for ${alert?.price} platinum. (warframe.market)`;
}

function marketItemUrl(slug, language) {
  const lang = String(language || "en").toLowerCase().replace(/[^a-z-]/g, "") || "en";
  return `https://warframe.market/${encodeURIComponent(lang)}/items/${encodeURIComponent(String(slug || ""))}`;
}

function alertKey(watchId, orderId) {
  return `${watchId}:${orderId}`;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    TRADE_INTENTS,
    normalizeIntent,
    isIngame,
    matchesOrder,
    pickBestAlert,
    buildWhisper,
    marketItemUrl,
    alertKey
  };
}
