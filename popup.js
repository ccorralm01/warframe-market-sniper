const $ = id => document.getElementById(id);
let selectedItem = null;
let searchTimer = null;
let lastCheckAt = 0;
let hasWatch = false;
let alertCount = 0;
let watchCount = 0;
let maxWatches = 10;
let settingsLoaded = false;
let lastAlerts = [];
let alertItemFilter = "";
let alertIntentFilter = "";
let lastWatches = [];
let editingWatchId = null;
let editDraft = "";

function send(message) {
  return new Promise((resolve, reject) => chrome.runtime.sendMessage(message, response => {
    const err = chrome.runtime.lastError;
    if (err) reject(new Error(err.message));
    else resolve(response || {});
  }));
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}
function modeLabel(intent) {
  if (intent === "i_sell") return "Vender";
  if (intent === "i_buy") return "Comprar";
  return "Comprar y vender";
}
function priceRule(intent, price) {
  if (intent === "i_sell") return `Vender: avisa si alguien compra a ${price}p o más.`;
  return `Comprar: avisa si alguien vende a ${price}p o menos.`;
}
$("mode").addEventListener("change", updateRule);
$("price").addEventListener("input", updateRule);
function updateRule() { $("rule").textContent = priceRule($("mode").value, $("price").value || "tu límite"); }

$("search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  const query = $("search").value.trim();
  selectedItem = null; $("selected").classList.add("hidden"); $("add").disabled = true;
  if (query.length < 2) { $("results").innerHTML = ""; return; }
  searchTimer = setTimeout(async () => {
    try {
      const result = await send({ type: "SEARCH_ITEMS", query });
      $("results").innerHTML = (result.items || []).map((item, index) =>
        `<button class="result" data-index="${index}">${escapeHtml(item.name)}</button>`).join("");
      [...$("results").querySelectorAll(".result")].forEach((button, index) => {
        button.addEventListener("click", () => {
          selectedItem = result.items[index];
          $("selected").textContent = `Seleccionado: ${selectedItem.name}`;
          $("selected").classList.remove("hidden");
          $("results").innerHTML = "";
          $("add").disabled = false;
        });
      });
      if (!(result.items || []).length) $("results").innerHTML = '<p class="empty">No se encontraron objetos.</p>';
    } catch (error) { showError(error.message); }
  }, 250);
});

$("add").addEventListener("click", async () => {
  const price = Number($("price").value);
  if (!selectedItem || !Number.isInteger(price) || price < 1) { showError("Selecciona un objeto e introduce un precio entero mayor que cero."); return; }
  if (watchCount >= maxWatches) { showError(`Máximo ${maxWatches} vigilancias. Elimina una para añadir otra.`); return; }
  $("add").disabled = true;
  try {
    const result = await send({ type: "ADD_WATCH", watch: { ...selectedItem, intent: $("mode").value, price } });
    if (!result.ok) throw new Error(result.error || "No se pudo añadir.");
    selectedItem = null; $("search").value = ""; $("price").value = ""; $("selected").classList.add("hidden"); $("results").innerHTML = "";
    await refresh();
    showError(result.warning || "");
  } catch (error) { showError(error.message); }
  finally { $("add").disabled = !selectedItem || watchCount >= maxWatches; }
});
function showError(message) { $("error").textContent = message || ""; }
function showConnError(message) {
  const el = $("conn-error");
  if (!message) { el.textContent = ""; el.classList.add("hidden"); return; }
  el.textContent = message;
  el.classList.remove("hidden");
}

$("check").addEventListener("click", async () => {
  $("check").textContent = "Comprobando…";
  $("check").disabled = true;
  try {
    const result = await send({ type: "CHECK_NOW" });
    if (!result.ok) throw new Error(result.error || "No se pudo comprobar.");
    await refresh();
  } catch (error) { showError(error.message); }
  finally { $("check").textContent = "Comprobar ahora"; $("check").disabled = !hasWatch; }
});

function statusClass(status) {
  const text = String(status || "").toLowerCase();
  if (text.startsWith("error") || text.includes("no se pudo")) return "status bad";
  if (text.includes("tiempo real conectado")) return "status good";
  if (text.includes("conectando") || text.includes("reconectando") || text.includes("revisión")) return "status warn";
  return "status off";
}

function updateLastCheck() {
  const el = $("last-check");
  if (!lastCheckAt) { el.textContent = "Sin comprobaciones todavía"; return; }
  const seconds = Math.max(0, Math.round((Date.now() - lastCheckAt) / 1000));
  el.textContent = seconds <= 1 ? "Última comprobación: ahora mismo" : `Última comprobación: hace ${seconds} s`;
}

function formatAlertDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "fecha desconocida";
  return date.toLocaleString("es-ES", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function renderSettings(settings) {
  $("sound-enabled").checked = settings.soundEnabled !== false;
  $("notifications-enabled").checked = settings.notificationsEnabled !== false;
  $("clipboard-enabled").checked = settings.clipboardEnabled === true;
}

async function saveSettings() {
  const next = {
    soundEnabled: $("sound-enabled").checked,
    notificationsEnabled: $("notifications-enabled").checked,
    clipboardEnabled: $("clipboard-enabled").checked
  };
  try {
    const result = await send({ type: "UPDATE_SETTINGS", settings: next });
    if (!result.ok) throw new Error(result.error || "No se pudieron guardar los avisos.");
  } catch (error) { showError(error.message); }
}

for (const id of ["sound-enabled", "notifications-enabled", "clipboard-enabled"]) {
  $(id).addEventListener("change", saveSettings);
}

$("open-settings").addEventListener("click", () => {
  $("main-view").classList.add("hidden");
  $("settings-view").classList.remove("hidden");
});
$("close-settings").addEventListener("click", () => {
  $("settings-view").classList.add("hidden");
  $("main-view").classList.remove("hidden");
});

// Una oferta de venta (type "sell") significa que nosotros queríamos comprar.
function alertIntent(alert) {
  return alert.type === "sell" ? "i_buy" : "i_sell";
}

function renderAlerts() {
  const itemSelect = $("alert-item-filter");
  const names = [...new Set(lastAlerts.map(a => a.itemName).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "es"));
  const signature = names.join("|");
  if (itemSelect.dataset.signature !== signature) {
    itemSelect.innerHTML = '<option value="">Todos los objetos</option>' +
      names.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
    itemSelect.dataset.signature = signature;
  }
  if (names.includes(alertItemFilter)) itemSelect.value = alertItemFilter;
  else { alertItemFilter = ""; itemSelect.value = ""; }

  const filtered = lastAlerts.filter(a =>
    (!alertItemFilter || a.itemName === alertItemFilter) &&
    (!alertIntentFilter || alertIntent(a) === alertIntentFilter)
  );
  $("alert-count").textContent = alertCount;
  $("clear-alerts").disabled = alertCount === 0;
  $("alerts").innerHTML = filtered.length ? filtered.slice(0, 12).map(a => `
    <div class="alert">
      <div class="alert-top">
        <span class="watch-name">${escapeHtml(a.itemName)}</span>
        <div class="alert-top-right">
          <strong>${a.price}p</strong>
          <button class="alert-remove" data-alert-id="${escapeHtml(a.id || `${a.watchId}:${a.orderId}`)}" title="Quitar del historial">×</button>
        </div>
      </div>
      <div class="alert-meta">${a.type === "sell" ? "Alguien lo vende · puedes comprar" : "Alguien lo compra · puedes vender"} · ${escapeHtml(a.seller)}</div>
      <div class="alert-meta">Detectada: ${escapeHtml(formatAlertDate(a.alertedAt || a.createdAt))}</div>
      <div class="alert-meta">Oferta: ${a.price}p · Tu límite: ${a.limit}p</div>
      <div class="alert-meta"><a href="${escapeHtml(a.url)}" target="_blank">Ver objeto y contactar ↗</a></div>
    </div>`).join("")
    : (lastAlerts.length
      ? '<p class="empty">No hay alertas con ese filtro.</p>'
      : '<p class="empty">Aún no hay alertas.</p>');

  $("alerts").querySelectorAll("[data-alert-id]").forEach(button => {
    button.addEventListener("click", async () => {
      try {
        const result = await send({ type: "REMOVE_ALERT", id: button.dataset.alertId });
        if (!result.ok) throw new Error(result.error || "No se pudo borrar la alerta.");
        await refresh();
      } catch (error) { showError(error.message); }
    });
  });
}

$("alert-item-filter").addEventListener("change", () => {
  alertItemFilter = $("alert-item-filter").value;
  renderAlerts();
});
$("alert-intent-filter").addEventListener("change", () => {
  alertIntentFilter = $("alert-intent-filter").value;
  renderAlerts();
});

$("clear-alerts").addEventListener("click", async () => {
  if (!alertCount) return;
  if (!confirm("¿Vaciar todo el historial de alertas?")) return;
  $("clear-alerts").disabled = true;
  try {
    const result = await send({ type: "CLEAR_ALERTS" });
    if (!result.ok) throw new Error(result.error || "No se pudo limpiar el historial.");
    await refresh();
  } catch (error) { showError(error.message); }
  finally { $("clear-alerts").disabled = alertCount === 0; }
});

function renderWatches() {
  $("watches").innerHTML = lastWatches.length ? lastWatches.map(w => {
    const editing = w.id === editingWatchId;
    return `
    <div class="watch">
      <div class="watch-top"><span class="watch-name">${escapeHtml(w.name)}</span><span class="pill ${w.enabled ? "pill-on" : "pill-off"}">${w.enabled ? "Activa" : "Pausada"}</span></div>
      <div class="watch-meta">${modeLabel(w.intent || (w.mode === "buy" ? "i_buy" : w.mode === "sell" ? "i_sell" : "both"))} · límite: ${w.price}p</div>
      ${editing ? `
      <div class="edit-row">
        <input type="number" min="1" step="1" data-edit-input="${escapeHtml(w.id)}" value="${escapeHtml(editDraft)}" aria-label="Nuevo precio">
        <button class="text-button" data-save-edit="${escapeHtml(w.id)}">Guardar</button>
        <button class="text-button" data-cancel-edit="${escapeHtml(w.id)}">Cancelar</button>
      </div>` : `
      <div class="watch-actions">
        <button data-toggle="${w.id}">${w.enabled ? "Pausar" : "Reanudar"}</button>
        <button data-edit="${w.id}">Editar precio</button>
        <button data-remove="${w.id}">Eliminar</button>
        <a href="https://warframe.market/es/items/${encodeURIComponent(w.slug)}" target="_blank">Abrir en Market ↗</a>
      </div>`}
    </div>`;
  }).join("") : '<p class="empty">Todavía no vigilas ningún objeto.</p>';

  $("watches").querySelectorAll("[data-toggle]").forEach(b => b.addEventListener("click", async () => { await send({ type:"TOGGLE_WATCH", id:b.dataset.toggle }); refresh(); }));
  $("watches").querySelectorAll("[data-remove]").forEach(b => b.addEventListener("click", async () => { await send({ type:"REMOVE_WATCH", id:b.dataset.remove }); refresh(); }));
  $("watches").querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => {
    const watch = lastWatches.find(w => w.id === b.dataset.edit);
    editingWatchId = b.dataset.edit;
    editDraft = String(watch ? watch.price : "");
    renderWatches();
  }));
  $("watches").querySelectorAll("[data-cancel-edit]").forEach(b => b.addEventListener("click", () => {
    editingWatchId = null;
    editDraft = "";
    renderWatches();
  }));
  $("watches").querySelectorAll("[data-edit-input]").forEach(input => {
    input.addEventListener("input", () => { editDraft = input.value; });
    input.addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); saveEditPrice(); }
      if (event.key === "Escape") { editingWatchId = null; editDraft = ""; renderWatches(); }
    });
  });
  $("watches").querySelectorAll("[data-save-edit]").forEach(b => b.addEventListener("click", saveEditPrice));
}

async function saveEditPrice() {
  if (!editingWatchId) return;
  const input = $("watches").querySelector("[data-edit-input]");
  const price = Number(input?.value);
  if (!Number.isInteger(price) || price < 1) {
    showError("Introduce un precio entero mayor que cero.");
    return;
  }
  try {
    const result = await send({ type: "UPDATE_WATCH_PRICE", id: editingWatchId, price });
    if (!result.ok) throw new Error(result.error || "No se pudo cambiar el precio.");
    editingWatchId = null;
    editDraft = "";
    await refresh();
    showError(result.warning || "");
  } catch (error) { showError(error.message); }
}

async function refresh() {
  const state = await send({ type: "GET_STATE" });
  $("status").textContent = state.status || "Preparado";
  $("status").className = statusClass(state.status);
  showConnError(state.lastError);
  lastCheckAt = Number(state.lastCheck) || 0;
  updateLastCheck();
  if (!settingsLoaded) {
    renderSettings(state.settings || {});
    settingsLoaded = true;
  }

  const watches = state.watches || [];
  if (Number(state.maxWatches) > 0) maxWatches = Number(state.maxWatches);
  watchCount = watches.length;
  hasWatch = watchCount > 0;
  const atMax = watchCount >= maxWatches;
  $("check").disabled = !hasWatch;
  $("add").disabled = !selectedItem || atMax;
  $("watch-count").textContent = `(${watchCount}/${maxWatches})`;
  lastWatches = watches;
  if (!editingWatchId) renderWatches();
  lastAlerts = state.alerts || [];
  alertCount = lastAlerts.length;
  renderAlerts();
}

refresh().catch(error => showError(error.message));
setInterval(updateLastCheck, 1000);
setInterval(() => refresh().catch(error => showConnError(error.message)), 5000);
