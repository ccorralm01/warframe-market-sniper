// Traducciones de la extensión. Los textos viven en _locales/<idioma>/messages.json.
// Para añadir un idioma, crea una carpeta nueva junto a "es" y "en" y copia las mismas claves.
function t(key, substitutions) {
  const message = chrome.i18n.getMessage(key, substitutions);
  return message || key;
}

// Ajusta el idioma del documento al de Chrome (solo en páginas, no en el service worker).
if (typeof document !== "undefined" && chrome.i18n?.getUILanguage) {
  document.documentElement.lang = chrome.i18n.getUILanguage();
}
