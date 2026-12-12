const $ = id => document.getElementById(id);
const MAX_SOUND_FILE_BYTES = 2 * 1024 * 1024;
const AUDIO_MIME_BY_EXTENSION = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  webm: "audio/webm"
};

// Aplica los textos estáticos del HTML usando las traducciones de _locales.
function applyStaticTranslations() {
  document.documentElement.lang = i18nLanguage;
  document.title = t("appTitle");
  document.querySelectorAll("[data-i18n]").forEach(el => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(el => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
  document.querySelectorAll("[data-i18n-title]").forEach(el => {
    el.title = t(el.dataset.i18nTitle);
  });
  document.querySelectorAll("[data-i18n-aria-label]").forEach(el => {
    el.setAttribute("aria-label", t(el.dataset.i18nAriaLabel));
  });
}
// Las traducciones se aplican al final, después de cargar el idioma guardado.

let selectedItem = null;
let searchTimer = null;
let lastCheckAt = 0;
let mutedUntil = 0;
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
let checkBusy = false;
let checkCooldownUntil = 0;
let checkCooldownTimer = null;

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
function safeMarketUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol === "https:" && (url.hostname === "warframe.market" || url.hostname.endsWith(".warframe.market"))) {
      return url.href;
    }
  } catch (_) {
    // URL antigua o manipulada: se omite el enlace.
  }
  return "";
}
function modeLabel(intent) {
  if (intent === "i_sell") return t("modeSell");
  if (intent === "i_buy") return t("modeBuy");
  return t("modeBoth");
}
function priceRule(intent, price) {
  if (!price) return t(intent === "i_sell" ? "ruleSellNoPrice" : "ruleBuyNoPrice");
  return t(intent === "i_sell" ? "ruleSell" : "ruleBuy", [price]);
}
$("mode").addEventListener("change", updateRule);
$("price").addEventListener("input", updateRule);
function updateRule() { $("rule").textContent = priceRule($("mode").value, $("price").value); }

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
          $("selected").textContent = t("selectedItem", [selectedItem.name]);
          $("selected").classList.remove("hidden");
          $("results").innerHTML = "";
          $("add").disabled = false;
        });
      });
      if (!(result.items || []).length) $("results").innerHTML = `<p class="empty">${escapeHtml(t("noResults"))}</p>`;
    } catch (error) { showError(error.message); }
  }, 250);
});

$("add").addEventListener("click", async () => {
  const price = Number($("price").value);
  if (!selectedItem || !Number.isInteger(price) || price < 1) { showError(t("errorSelectItem")); return; }
  if (watchCount >= maxWatches) { showError(t("errorMaxWatches", [String(maxWatches)])); return; }
  $("add").disabled = true;
  try {
    const result = await send({ type: "ADD_WATCH", watch: { ...selectedItem, intent: $("mode").value, price } });
    if (!result.ok) throw new Error(result.error || t("errorAdd"));
    selectedItem = null; $("search").value = ""; $("price").value = ""; $("selected").classList.add("hidden"); $("results").innerHTML = "";
    await refresh();
    showError(result.warning || "");
  } catch (error) { showError(error.message); }
  finally { $("add").disabled = !selectedItem || watchCount >= maxWatches; }
});
function showError(message) {
  // La misma franja de error sirve para la vista principal y para Ajustes:
  // solo se ve la vista activa, así que el mensaje nunca queda oculto.
  const text = message || "";
  $("error").textContent = text;
  const settingsError = $("settings-error");
  if (settingsError) settingsError.textContent = text;
}
function showConnError(message) {
  const el = $("conn-error");
  if (!message) { el.textContent = ""; el.classList.add("hidden"); return; }
  el.textContent = message;
  el.classList.remove("hidden");
}

function updateCheckButton() {
  if (checkBusy) {
    $("check").disabled = true;
    $("check").textContent = t("checkingNow");
    return;
  }
  const remaining = checkCooldownUntil - Date.now();
  if (remaining > 0) {
    $("check").disabled = true;
    $("check").textContent = t("checkWait", [String(Math.ceil(remaining / 1000))]);
    return;
  }
  if (checkCooldownTimer) {
    clearInterval(checkCooldownTimer);
    checkCooldownTimer = null;
  }
  $("check").disabled = !hasWatch;
  $("check").textContent = t("checkNow");
}

function startCheckCooldown(ms) {
  const wait = Number(ms) > 0 ? Number(ms) : 5000;
  checkCooldownUntil = Math.max(checkCooldownUntil, Date.now() + wait);
  if (checkCooldownTimer) clearInterval(checkCooldownTimer);
  updateCheckButton();
  checkCooldownTimer = setInterval(updateCheckButton, 250);
}

$("check").addEventListener("click", async () => {
  if (checkBusy || Date.now() < checkCooldownUntil) return;
  checkBusy = true;
  updateCheckButton();
  try {
    const result = await send({ type: "CHECK_NOW" });
    if (!result.ok) {
      if (Number(result.retryInMs) > 0) startCheckCooldown(result.retryInMs);
      throw new Error(result.error || t("errorCheckNow"));
    }
    await refresh();
    startCheckCooldown(5000);
  } catch (error) { showError(error.message); }
  finally {
    checkBusy = false;
    updateCheckButton();
  }
});

const STATUS_KEYS = {
  live: "statusLive",
  connecting: "statusBackup",
  connected: "statusBackup",
  reconnecting: "statusBackup",
  backup: "statusBackup",
  paused: "statusPaused",
  idle: "statusIdle",
  error: "statusError"
};
function statusLabel(status) {
  const key = STATUS_KEYS[String(status || "").toLowerCase()];
  return key ? t(key) : (status || t("statusLoading"));
}
function statusClass(status) {
  const text = String(status || "").toLowerCase();
  if (text.startsWith("error")) return "status bad";
  // "live" = WebSocket de warframe.market abierto; "backup" = revisión HTTP.
  if (text === "live") return "status live";
  if (text === "backup" || text === "connected") return "status";
  if (text === "connecting" || text === "reconnecting") return "status warn";
  return "status off";
}

// Aviso visible: el tiempo real necesita una pestaña de warframe.market.
// Solo se muestra si hay alguna vigilancia activa y el socket no está vivo.
function renderLiveHint(status, watches) {
  const el = $("live-hint");
  if (!el) return;
  const text = String(status || "").toLowerCase();
  const hasActive = (watches || []).some(w => w.enabled !== false);
  const waiting = ["backup", "connecting", "reconnecting", "connected", "error"].includes(text);
  el.classList.toggle("hidden", !(hasActive && waiting));
}

function muteTimeLabel() {
  return new Date(mutedUntil).toLocaleTimeString(i18nLanguage, { hour: "2-digit", minute: "2-digit" });
}

// Estado del silencio temporal. El historial se sigue guardando; solo se
// omiten sonido, notificaciones y portapapeles.
function renderMute() {
  const toggle = $("mute-toggle");
  if (!toggle) return;
  const active = mutedUntil > Date.now();
  if (!active) mutedUntil = 0;
  toggle.textContent = active ? "🔕" : "🔔";
  toggle.classList.toggle("muted", active);
  toggle.title = active ? t("muteActiveTitle", [muteTimeLabel()]) : t("muteTitle");
  toggle.setAttribute("aria-label", toggle.title);
  $("mute-hint").classList.toggle("hidden", !active);
  if (active) $("mute-hint-text").textContent = t("muteActive", [muteTimeLabel()]);
  $("mute-resume-item").disabled = !active;
}

function closeMuteMenu() {
  $("mute-menu").classList.add("hidden");
  $("mute-toggle").setAttribute("aria-expanded", "false");
}

function updateLastCheck() {
  const el = $("last-check");
  if (!lastCheckAt) { el.textContent = t("footerNoChecks"); return; }
  const seconds = Math.max(0, Math.round((Date.now() - lastCheckAt) / 1000));
  el.textContent = seconds <= 1 ? t("lastCheckNow") : t("lastCheckAgo", [String(seconds)]);
}

function formatAlertDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "?";
  return date.toLocaleString(i18nLanguage, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function renderSound(settings) {
  const hasCustom = Boolean(settings?.hasCustomSound);
  const name = settings?.customSoundName || t("settingsSoundCustom");
  $("sound-name").textContent = hasCustom ? t("soundUsing", [name]) : t("soundDefault");
  $("reset-sound").disabled = !hasCustom;
  $("sound-card").classList.toggle("has-sound", hasCustom);
}

function renderSettings(settings) {
  $("sound-enabled").checked = settings.soundEnabled !== false;
  $("notifications-enabled").checked = settings.notificationsEnabled !== false;
  $("clipboard-enabled").checked = settings.clipboardEnabled === true;
  renderSound(settings);
}

async function saveSettings() {
  const next = {
    soundEnabled: $("sound-enabled").checked,
    notificationsEnabled: $("notifications-enabled").checked,
    clipboardEnabled: $("clipboard-enabled").checked
  };
  try {
    const result = await send({ type: "UPDATE_SETTINGS", settings: next });
    if (!result.ok) throw new Error(result.error || t("errorSaveSettings"));
  } catch (error) { showError(error.message); }
}

for (const id of ["sound-enabled", "notifications-enabled", "clipboard-enabled"]) {
  $(id).addEventListener("change", saveSettings);
}

function audioMimeFor(file) {
  if (file.type && /^audio\//i.test(file.type)) return file.type;
  const extension = String(file.name || "").split(".").pop().toLowerCase();
  return AUDIO_MIME_BY_EXTENSION[extension] || "";
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error(t("errorSoundType")));
    reader.readAsDataURL(file);
  });
}

$("sound-file").addEventListener("change", async () => {
  const input = $("sound-file");
  const file = input.files && input.files[0];
  input.value = "";
  if (!file) return;
  const mime = audioMimeFor(file);
  if (!mime) { showError(t("errorSoundType")); return; }
  if (file.size > MAX_SOUND_FILE_BYTES) { showError(t("errorSoundSize")); return; }
  try {
    let dataUrl = await readFileAsDataUrl(file);
    if (!/^data:audio\//i.test(dataUrl)) {
      const base64 = dataUrl.split(",")[1] || "";
      dataUrl = `data:${mime};base64,${base64}`;
    }
    const result = await send({
      type: "UPDATE_SETTINGS",
      settings: { customSound: dataUrl, customSoundName: file.name }
    });
    if (!result.ok) throw new Error(result.error || t("errorSaveSettings"));
    renderSound(result.settings);
    showError("");
  } catch (error) { showError(error.message); }
});

$("preview-sound").addEventListener("click", async () => {
  try {
    const result = await send({ type: "PREVIEW_SOUND" });
    if (!result.ok) throw new Error(result.error || t("errorPreviewSound"));
  } catch (error) { showError(error.message); }
});

$("reset-sound").addEventListener("click", async () => {
  try {
    const result = await send({
      type: "UPDATE_SETTINGS",
      settings: { customSound: "", customSoundName: "" }
    });
    if (!result.ok) throw new Error(result.error || t("errorSaveSettings"));
    renderSound(result.settings);
    showError("");
  } catch (error) { showError(error.message); }
});

// Silencio temporal: el popup sigue recibiendo historial y contador.
$("mute-toggle").addEventListener("click", event => {
  event.stopPropagation();
  const menu = $("mute-menu");
  menu.classList.toggle("hidden");
  $("mute-toggle").setAttribute("aria-expanded", menu.classList.contains("hidden") ? "false" : "true");
});

$("mute-menu").querySelectorAll("[data-mute]").forEach(button => {
  button.addEventListener("click", async () => {
    try {
      const result = await send({ type: "SET_MUTE", minutes: Number(button.dataset.mute) });
      if (!result.ok) throw new Error(result.error || t("errorSaveSettings"));
      mutedUntil = Number(result.mutedUntil) || 0;
      renderMute();
      closeMuteMenu();
      showError("");
    } catch (error) { showError(error.message); }
  });
});

$("mute-hint-resume").addEventListener("click", async () => {
  try {
    const result = await send({ type: "SET_MUTE", minutes: 0 });
    if (!result.ok) throw new Error(result.error || t("errorSaveSettings"));
    mutedUntil = 0;
    renderMute();
    showError("");
  } catch (error) { showError(error.message); }
});

document.addEventListener("click", event => {
  if ($("mute-menu").classList.contains("hidden")) return;
  if (!event.target.closest("#mute-menu") && !event.target.closest("#mute-toggle")) closeMuteMenu();
});

$("test-alert").addEventListener("click", async () => {
  try {
    const result = await send({ type: "TEST_ALERT" });
    if (!result.ok) throw new Error(result.error || t("testNothingEnabled"));
    $("test-status").textContent = t("testDone");
    showError("");
  } catch (error) { showError(error.message); }
});

$("export-data").addEventListener("click", async () => {
  try {
    const result = await send({ type: "EXPORT_DATA" });
    if (!result.ok) throw new Error(result.error || t("errorSaveSettings"));
    const blob = new Blob([JSON.stringify(result.data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `wfmarket-sniper-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    $("backup-status").textContent = t("exportDone", [String(result.data.watches.length)]);
    showError("");
  } catch (error) { showError(error.message); }
});

$("import-file").addEventListener("change", async () => {
  const file = $("import-file").files?.[0];
  if (!file) return;
  try {
    if (file.size > 4 * 1024 * 1024) throw new Error(t("errorBackupTooLarge"));
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch (_) {
      throw new Error(t("errorInvalidBackup"));
    }
    const count = Array.isArray(data?.watches) ? data.watches.length : 0;
    if (!confirm(t("importConfirm", [String(count)]))) return;
    const result = await send({ type: "IMPORT_DATA", data });
    if (!result.ok) throw new Error(result.error || t("errorInvalidBackup"));
    settingsLoaded = false;
    await loadI18n(result.uiLanguage || "auto");
    applyStaticTranslations();
    updateRule();
    await refresh();
    $("backup-status").textContent = t("importDone", [String(result.imported)]);
    showError("");
  } catch (error) { showError(error.message); }
  finally {
    $("import-file").value = "";
  }
});

$("ui-language").addEventListener("change", async () => {
  const language = $("ui-language").value;
  try {
    const result = await send({ type: "SET_UI_LANGUAGE", language });
    if (!result.ok) throw new Error(result.error || t("errorSaveSettings"));
    await loadI18n(language);
    applyStaticTranslations();
    updateRule();
    showError("");
    await refresh();
  } catch (error) {
    $("ui-language").value = i18nLanguage;
    showError(error.message);
  }
});

$("open-settings").addEventListener("click", () => {
  showError("");
  $("main-view").classList.add("hidden");
  $("settings-view").classList.remove("hidden");
});
$("close-settings").addEventListener("click", () => {
  showError("");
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
    .sort((a, b) => a.localeCompare(b, i18nLanguage));
  const signature = i18nLanguage + "|" + names.join("|");
  if (itemSelect.dataset.signature !== signature) {
    itemSelect.innerHTML = `<option value="">${escapeHtml(t("filterAllItems"))}</option>` +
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
  $("alerts").innerHTML = filtered.length ? filtered.slice(0, 12).map(a => {
    const url = safeMarketUrl(a.url);
    const marketLink = url
      ? `<div class="alert-meta"><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("alertOpen"))}</a></div>`
      : "";
    return `
    <div class="alert">
      <div class="alert-top">
        <span class="watch-name">${escapeHtml(a.itemName)}</span>
        <div class="alert-top-right">
          <strong>${escapeHtml(String(a.price))}p</strong>
          <button class="alert-remove" data-alert-id="${escapeHtml(a.id || `${a.watchId}:${a.orderId}`)}" title="${escapeHtml(t("alertRemove"))}">×</button>
        </div>
      </div>
      <div class="alert-meta">${a.type === "sell" ? t("alertSell") : t("alertBuy")} · ${escapeHtml(a.seller)}</div>
      <div class="alert-meta">${t("alertDetected", [escapeHtml(formatAlertDate(a.alertedAt || a.createdAt))])}</div>
      <div class="alert-meta">${t("alertOffer", [escapeHtml(String(a.price)), escapeHtml(String(a.limit))])}</div>
      ${marketLink}
    </div>`;
  }).join("")
    : (lastAlerts.length
      ? `<p class="empty">${escapeHtml(t("alertsFilteredEmpty"))}</p>`
      : `<p class="empty">${escapeHtml(t("alertsEmpty"))}</p>`);

  $("alerts").querySelectorAll("[data-alert-id]").forEach(button => {
    button.addEventListener("click", async () => {
      try {
        const result = await send({ type: "REMOVE_ALERT", id: button.dataset.alertId });
        if (!result.ok) throw new Error(result.error || t("errorDeleteAlert"));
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
  if (!confirm(t("confirmClearAlerts"))) return;
  $("clear-alerts").disabled = true;
  try {
    const result = await send({ type: "CLEAR_ALERTS" });
    if (!result.ok) throw new Error(result.error || t("errorClearHistory"));
    await refresh();
  } catch (error) { showError(error.message); }
  finally { $("clear-alerts").disabled = alertCount === 0; }
});

function renderWatches() {
  $("watches").innerHTML = lastWatches.length ? lastWatches.map(w => {
    const editing = w.id === editingWatchId;
    return `
    <div class="watch">
      <div class="watch-top"><span class="watch-name">${escapeHtml(w.name)}</span><span class="pill ${w.enabled ? "pill-on" : "pill-off"}">${w.enabled ? t("pillActive") : t("pillPaused")}</span></div>
      <div class="watch-meta">${modeLabel(w.intent || (w.mode === "buy" ? "i_buy" : w.mode === "sell" ? "i_sell" : "both"))} · ${t("watchLimit", [String(w.price)])}</div>
      ${editing ? `
      <div class="edit-row">
        <input type="number" min="1" step="1" data-edit-input="${escapeHtml(w.id)}" value="${escapeHtml(editDraft)}" aria-label="${escapeHtml(t("newPrice"))}">
        <button class="text-button" data-save-edit="${escapeHtml(w.id)}">${escapeHtml(t("save"))}</button>
        <button class="text-button" data-cancel-edit="${escapeHtml(w.id)}">${escapeHtml(t("cancel"))}</button>
      </div>` : `
      <div class="watch-actions">
        <button data-toggle="${escapeHtml(w.id)}">${w.enabled ? escapeHtml(t("actionPause")) : escapeHtml(t("actionResume"))}</button>
        <button data-edit="${escapeHtml(w.id)}">${escapeHtml(t("actionEditPrice"))}</button>
        <button data-remove="${escapeHtml(w.id)}">${escapeHtml(t("actionRemove"))}</button>
        <a href="https://warframe.market/${encodeURIComponent(catalogLanguage(i18nLanguage))}/items/${encodeURIComponent(w.slug)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("actionOpenMarket"))}</a>
      </div>`}
    </div>`;
  }).join("") : `<p class="empty">${escapeHtml(t("watchesEmpty"))}</p>`;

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
    showError(t("errorPriceInteger"));
    return;
  }
  try {
    const result = await send({ type: "UPDATE_WATCH_PRICE", id: editingWatchId, price });
    if (!result.ok) throw new Error(result.error || t("errorUpdatePrice"));
    editingWatchId = null;
    editDraft = "";
    await refresh();
    showError(result.warning || "");
  } catch (error) { showError(error.message); }
}

async function refresh() {
  const state = await send({ type: "GET_STATE" });
  $("status").textContent = statusLabel(state.status);
  $("status").className = statusClass(state.status);
  showConnError(state.lastError);
  lastCheckAt = Number(state.lastCheck) || 0;
  mutedUntil = Number(state.mutedUntil) || 0;
  renderMute();
  updateLastCheck();
  if (!settingsLoaded) {
    renderSettings(state.settings || {});
    settingsLoaded = true;
  } else {
    renderSound(state.settings || {});
  }

  const watches = state.watches || [];
  if (Number(state.maxWatches) > 0) maxWatches = Number(state.maxWatches);
  watchCount = watches.length;
  hasWatch = watchCount > 0;
  renderLiveHint(state.status, watches);
  const atMax = watchCount >= maxWatches;
  updateCheckButton();
  // Recupera la espera de «Comprobar ahora» aunque se haya reabierto el popup
  // o se haya reiniciado el service worker.
  const cooldownEnd = (Number(state.lastManualCheckAt) || 0) + 5000;
  if (!checkBusy && cooldownEnd > Date.now() && cooldownEnd > checkCooldownUntil) {
    startCheckCooldown(cooldownEnd - Date.now());
  }
  $("add").disabled = !selectedItem || atMax;
  $("watch-count").textContent = `(${watchCount}/${maxWatches})`;
  $("ui-language").value = state.uiLanguage || "auto";
  lastWatches = watches;
  if (!editingWatchId) renderWatches();
  lastAlerts = state.alerts || [];
  alertCount = lastAlerts.length;
  renderAlerts();
  // Mientras el popup está abierto, las alertas se consideran vistas. Solo se
  // escribe en storage si queda algo pendiente, para no escribir cada 5 s.
  if ((Number(state.unreadAlerts) || 0) > 0) {
    try {
      await send({ type: "MARK_ALERTS_READ" });
    } catch (error) {
      console.warn("WFMarket Sniper: no se pudo marcar las alertas como leídas", error);
    }
  }
}

(async () => {
  try {
    const { uiLanguage = "auto" } = await chrome.storage.local.get("uiLanguage");
    await loadI18n(uiLanguage);
    applyStaticTranslations();
    updateRule();
    await refresh();
  } catch (error) {
    showError(error.message);
  }
  setInterval(() => {
    updateLastCheck();
    if (mutedUntil) renderMute();
  }, 1000);
  setInterval(() => refresh().catch(error => showConnError(error.message)), 5000);
})();
