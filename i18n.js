// Traducciones de la extensión. Los textos viven en _locales/<idioma>/messages.json.
// Para añadir un idioma, crea una carpeta nueva junto a "es" y "en" y copia las mismas claves.
// El selector de Ajustes usa "auto" (idioma de Chrome) o un código como "es" o "en".

let i18nMessages = null;
let i18nLanguage = "en";
let i18nLoadId = 0;

function normalizeLanguage(code) {
  return String(code || "en").toLowerCase().replace("_", "-").split("-")[0].replace(/[^a-z]/g, "") || "en";
}

// Códigos de idioma que entiende el catálogo de Warframe Market.
const CATALOG_LANGUAGES = ["en", "es", "fr", "de", "it", "pt", "ru", "pl", "uk", "zh", "ko", "ja", "tr"];
function catalogLanguage(code) {
  const base = normalizeLanguage(code);
  return CATALOG_LANGUAGES.includes(base) ? base : "en";
}

// Carga el idioma indicado. "auto" usa el idioma de Chrome y, si no hay
// traducción para ese idioma, cae en inglés.
async function loadI18n(language) {
  const loadId = ++i18nLoadId;
  const preferred = language && language !== "auto"
    ? normalizeLanguage(language)
    : normalizeLanguage(chrome.i18n.getUILanguage());
  let target = preferred;
  let messages = null;
  try {
    messages = await fetchMessages(target);
  } catch (_) {
    target = "en";
    try {
      messages = await fetchMessages(target);
    } catch (_) {
      // Sin archivos locales se usa chrome.i18n como respaldo.
      messages = null;
    }
  }
  // Si mientras se cargaba se pidió otro idioma, gana la petición más reciente.
  if (loadId !== i18nLoadId) return i18nLanguage;
  i18nMessages = messages;
  i18nLanguage = target;
  if (typeof document !== "undefined") document.documentElement.lang = target;
  return target;
}

async function fetchMessages(language) {
  const response = await fetch(chrome.runtime.getURL(`_locales/${language}/messages.json`));
  if (!response.ok) throw new Error("missing locale");
  return response.json();
}

function formatI18nMessage(entry, substitutions) {
  let text = String(entry?.message || "");
  const values = Array.isArray(substitutions)
    ? substitutions
    : (substitutions === undefined ? [] : [substitutions]);
  for (const [name, placeholder] of Object.entries(entry?.placeholders || {})) {
    const content = String(placeholder?.content || "");
    const index = Number(content.replace("$", "")) - 1;
    const value = index >= 0 && values[index] !== undefined ? values[index] : content;
    text = text.split(`$${name}$`).join(value);
  }
  return text;
}

function t(key, substitutions) {
  const entry = i18nMessages?.[key];
  if (entry) return formatI18nMessage(entry, substitutions);
  return chrome.i18n.getMessage(key, substitutions) || key;
}

// Ajusta el idioma del documento al de Chrome (solo en páginas, no en el service worker).
if (typeof document !== "undefined" && chrome.i18n?.getUILanguage) {
  document.documentElement.lang = chrome.i18n.getUILanguage();
}
