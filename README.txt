WFMARKET SNIPER — versión 0.5.0

INSTALACIÓN Y ACTUALIZACIÓN
1. Descomprime warframe-market-sniper.zip en una carpeta.
2. Abre Google Chrome y visita chrome://extensions
3. Activa "Modo de desarrollador".
4. Pulsa "Cargar descomprimida".
5. Selecciona la carpeta warframe-market-sniper.
6. Fija el icono de la extensión si quieres tenerlo siempre visible.

Para actualizar:
1. Sustituye los archivos de la carpeta por los de la nueva versión.
2. Ve a chrome://extensions y pulsa "Recargar" en WFMarket Sniper.
3. Los datos de chrome.storage.local (vigilancias, alertas y ajustes) se conservan.

Requisito: Chrome 120 o superior (WebSocket en el service worker, alarmas de 30 s
y API de promesas de chrome.action/notifications).

USO
1. Abre el icono de WFMarket Sniper.
2. Busca un objeto en el catálogo y selecciónalo.
3. Elige:
   - Comprar: avisa si alguien vende el objeto a tu precio o menos.
   - Vender: avisa si alguien compra el objeto a tu precio o más.
4. Introduce el precio en platino y pulsa "Añadir y comprobar ofertas existentes".
5. Chrome mostrará notificaciones y reproducirá un sonido cuando encuentre órdenes que cumplan la regla.
6. Cada alerta del historial muestra la fecha y hora en que se detectó. El botón «Limpiar historial» vacía la lista.
7. Cada alerta se puede borrar individualmente con la «×» de su esquina.
8. El historial se puede filtrar por objeto y por modo («Quiero comprar» o «Quiero vender»).
9. En cada vigilancia, «Editar precio» permite cambiar el límite sin crearla de nuevo. El nuevo precio se aplica al momento.
10. «Comprobar ahora» hace una consulta por vigilancia activa. Tras usarlo hay que esperar 5 segundos antes de volver a comprobarlo, para no saturar la API.
11. El icono de la barra muestra un número con las alertas nuevas sin leer. Se pone a cero al abrir el popup y al limpiar el historial.

AJUSTES
Pulsa el engranaje de la cabecera para entrar en «Ajustes». Allí puedes:
- Idioma de la interfaz: Automático, Español o English.
- Alerta acústica: pitido al detectar una oferta.
- Tu sonido: elegir un archivo de audio propio (MP3, WAV, OGG, M4A, FLAC…), probarlo y quitarlo.
  - Tamaño máximo: 2 MB.
  - Se guarda en chrome.storage.local y se reproduce desde el documento offscreen.
  - El popup no recibe el audio completo; solo el nombre y si existe.
- Notificaciones de Chrome: aviso visual en el escritorio.
- Copiar mensaje al portapapeles: guarda automáticamente el mensaje para el chat del juego.

El botón «← Volver» regresa a la vista principal.

El mensaje copiado tiene este formato:
   /w jugador Hi! I want to buy: "Objeto" for 149 platinum. (warframe.market)
- Si la vigilancia es «Comprar», dice "I want to buy".
- Si es «Vender», dice "I want to sell".
- Si varias ofertas coinciden a la vez, se copia la mejor: la más barata al comprar y la más cara al vender.
- Este ajuste viene desactivado por defecto y necesita el permiso `clipboardWrite`.
- El mensaje se mantiene siempre en inglés, aunque la interfaz esté en otro idioma, porque es el formato que entienden los jugadores en el chat.

IDIOMAS
- La interfaz está en español e inglés.
- Por defecto está en «Automático»: si Chrome está en español, la extensión se ve en español; en cualquier otro idioma, se ve en inglés.
- En «Ajustes» puedes cambiarlo a mano a Español o English. La elección se guarda y se aplica al momento.
- El catálogo, las fechas y los enlaces a Warframe Market usan el idioma elegido cuando está disponible.
- Para añadir otro idioma, crea una carpeta en `_locales` con su código (por ejemplo `fr`).
- Copia dentro un `messages.json` con las mismas claves que `_locales/en/messages.json` y traduce solo los textos.
- Para que aparezca en el selector manual, añade una línea `<option value="fr">Français</option>` en `popup.html`.
- No hace falta tocar la lógica: si el idioma de Chrome coincide con una carpeta existente, «Automático» la usará; si no, usará inglés.
- El mensaje del portapapeles se deja en inglés a propósito y no debe traducirse.

VIGILANCIAS (MÁXIMO 10)
- Puedes vigilar hasta 10 objetos a la vez.
- Cada vigilancia es independiente: su propio objeto, modo (comprar o vender), precio, alertas e historial.
- No se puede crear dos veces la misma vigilancia (mismo objeto y mismo modo). Si se intenta, se avisa sin duplicarla.
- Puedes pausar una vigilancia sin eliminarla, o eliminarla para liberar un hueco.
- El límite de 10 mantiene el uso muy por debajo del límite del servidor: 10 vigilancias hacen unas 1.200 consultas/hora como máximo.

CÓMO FUNCIONA
1. Al crear una vigilancia se hace una consulta HTTP (`GET /v2/orders/item/{slug}`) para revisar las ofertas que ya existían.
2. Después se abre una conexión WebSocket a `wss://ws.warframe.market/socket` con el subprotocolo `wfm` y se envía:
   { "route": "@wfm|cmd/subscribe/newOrders", "payload": { "platform": "pc", "crossplay": false } }
3. Las órdenes nuevas llegan empujadas por el servidor y se avisan al instante.
4. La suscripción WebSocket es global: llegan órdenes de todos los objetos y la extensión filtra en local por el `itemId` de cada vigilancia.
5. Cada 30 s se hace una revisión de respaldo por HTTP de todas las vigilancias. Sirve para:
   - detectar cambios de precio de órdenes ya publicadas,
   - detectar cambios de estado de usuario (por ejemplo, de `online` a `ingame`),
   - recuperar órdenes perdidas si el WebSocket estuvo desconectado.
6. Mientras hay alguna vigilancia activa se envía un latido cada 20 s. Chrome suspende el service worker tras 30 s sin actividad; el latido mantiene viva la conexión WebSocket. Por eso Chrome debe permanecer abierto.
7. Todas las escrituras que dependen de una lectura previa pasan por una cola interna. Así una revisión HTTP, un evento WebSocket, un borrado de alerta o una edición de precio no se pisan ni pierden datos.
8. Si Chrome suspende o reinicia el service worker, al despertar se recargan las vigilancias, se reabre el WebSocket, se recrea la alarma y se recupera el aviso del icono. La espera de 5 s de «Comprobar ahora» también se guarda.

NOTIFICACIONES, SONIDO Y BADGE
- Notificaciones de Chrome: una por cada oferta nueva que coincida. Se pueden desactivar sin afectar al historial.
- Sonido: se reproduce una sola vez por lote de alertas, aunque coincidan varias ofertas. Usa el pitido por defecto o tu archivo personalizado.
- Portapapeles: si hay varias ofertas en el mismo lote, se copia la mejor (la más barata al comprar, la más cara al vender).
- Badge del icono: cuenta las alertas nuevas sin leer. Se limpia al abrir el popup. Si hay más de 99, muestra `99+`.
- Las notificaciones nativas y el badge son independientes de los ajustes de sonido y portapapeles.

REGLAS DE NEGOCIO
- Comprar: solo órdenes WTS (`type: "sell"`) con precio menor o igual al límite.
- Vender: solo órdenes WTB (`type: "buy"`) con precio mayor o igual al límite.
- Solo se aceptan usuarios con estado `ingame`. Se rechazan `online`, `offline` y estados ausentes o desconocidos.
- Se deduplican las alertas por ID de orden. `seenOrders` evita repetir una orden aunque se cierre y se reabra Chrome.
- Si una orden cambia de precio, la siguiente revisión puede generar una alerta nueva con el precio actualizado.
- Las órdenes malformadas o las respuestas inesperadas de la API se rechazan sin romper el resto de la revisión.

ESTRUCTURA DEL PROYECTO
- `manifest.json`: Manifest V3, nombre/descripción localizados, permisos y service worker.
- `background.js`: orquestación del service worker. Carga vigilancias, gestiona la cola de estado, alarmas, WebSocket, HTTP, error/estado, badge, notificaciones y documento offscreen.
- `trade-rules.js`: reglas de negocio puras (`matchesOrder`, `pickBestAlert`, `buildWhisper`, `marketItemUrl`, normalización de intenciones). No toca chrome.* ni el DOM, por lo que se prueba de forma aislada.
- `i18n.js`: carga `_locales/<idioma>/messages.json`, resuelve «auto», formatea sustituciones y expone `t()`.
- `popup.html` / `popup.js` / `popup.css`: interfaz del popup, búsqueda de catálogo, vigilancias, historial, ajustes, idioma, sonido propio y badge leído.
- `offscreen.html` / `offscreen.js`: reproducción del pitido o del audio personalizado y copia al portapapeles.
- `_locales/es/messages.json` y `_locales/en/messages.json`: textos de la interfaz.
- `tests/run-tests.js`: pruebas automatizadas sin dependencias externas.
- `icon.png`: icono de la extensión.

DATOS GUARDADOS EN chrome.storage.local
- `watches`: vigilancias (objeto, modo, precio, estado, fechas).
- `alerts`: historial (máximo 100).
- `seenOrders`: IDs de órdenes ya vistas por vigilancia (máximo 1.000 por vigilancia).
- `settings`: sonido, notificaciones, portapapeles, audio personalizado y su nombre.
- `uiLanguage`: `auto`, `es` o `en`.
- `unreadAlerts`: contador del badge.
- `lastManualCheckAt`: última comprobación manual, para mantener la espera de 5 s.
- `itemsCache`, `itemsCacheAt`, `itemsCacheLang`: catálogo cacheado 6 horas.
- `status`, `lastCheck`, `lastError`, `logicVersion`: estado interno y migraciones.

PRUEBAS
Ejecuta:
   node tests/run-tests.js

La batería comprueba, entre otras cosas:
- Manifest V3 válido, archivos referenciados, permisos mínimos y traducciones completas.
- Comprar/vender con ofertas por debajo, exactamente en el límite y por encima.
- Rechazo del tipo de orden contrario y de usuarios que no estén `ingame`.
- Órdenes malformadas, respuestas inesperadas y errores de red.
- Creación, duplicados, límite de 10, pausa, eliminación y migración de datos antiguos.
- Detección de órdenes nuevas, deduplicación y recuperación tras reiniciar el service worker.
- Persistencia del cooldown, del badge y de `seenOrders`.
- Sonido personalizado, vista previa, límites de tamaño y vuelta al pitido.
- Portapapeles, notificaciones y formato exacto del mensaje en inglés.
- Idioma automático (español/inglés), selector manual y enlaces por idioma.
- Serialización de escrituras para que borrar el historial no resucite alertas.

Las pruebas simulan chrome.*, fetch, WebSocket, notificaciones y el reloj. No sustituyen a una prueba manual en Chrome real.

SEGURIDAD Y PERMISOS
- No se usa `eval()` ni ejecución dinámica de código.
- Todo dato externo se valida antes de usarlo: órdenes, catálogo, precios, estados y ajustes.
- El popup escapa el HTML dinámico y solo genera enlaces `https://warframe.market` verificados.
- Los mensajes entre componentes se validan por tipo y estructura.
- Permisos: `storage`, `alarms`, `notifications`, `offscreen` y `clipboardWrite`.
- Host permission: solo `https://api.warframe.market/*`. No se piden permisos para toda la web.
- No hay credenciales, tokens ni secretos.

LIMITACIONES CONOCIDAS
- Chrome debe estar abierto; si se cierra o se suspende el equipo no hay avisos.
- La revisión de respaldo puede tardar hasta 30 s en detectar un cambio de precio o de estado.
- La API pública de Warframe Market puede cambiar, limitar o rechazar solicitudes. Si ocurre, se muestra un error.
- El sonido personalizado depende de que Chrome pueda decodificar el formato elegido. Si falla, se usa el pitido.
- Las notificaciones nativas, el audio y el portapapeles se han probado con mocks; falta confirmarlos en una sesión real de Chrome.
- No se incluye exportación/importación de datos. Al desinstalar la extensión se borra chrome.storage.local.
- No se automatizan mensajes ni intercambios; solo se informa de oportunidades.

PRIVACIDAD
- No se envía ningún dato personal. Solo se consultan catálogo, órdenes y el flujo público de nuevas órdenes.
- La configuración, el audio personalizado y las alertas se guardan en chrome.storage.local.

DOCUMENTACIÓN
API: https://docs.warframe.market/docs/api/orders/
Reglas: https://docs.warframe.market/docs/rules/overview/
WebSockets: https://docs.warframe.market/docs/websockets/subscriptions/

PROTOTIPO Y CRÉDITOS
WFMarket Sniper es una extensión no asociada con Digital Extremes.
Los datos de ofertas los proporciona Warframe Market (https://warframe.market).
Esta es una versión corregida del prototipo, no una publicación oficial.

CAMBIOS
Versión 0.5.0 (auditoría y nuevas opciones):
- Reglas de negocio extraídas a `trade-rules.js` y cubiertas con pruebas puras.
- Cola de estado para evitar carreras entre HTTP, WebSocket, alertas y ajustes.
- Validación reforzada de órdenes, catálogo, vigilancias y ajustes.
- Migración idempotente y conservación de datos tras reiniciar el service worker.
- Espera de «Comprobar ahora» persistente.
- Badge en el icono con alertas nuevas sin leer.
- Sonido personalizado con archivo local, vista previa y límite de 2 MB.
- Enlaces de Market y fechas según el idioma elegido.
- Corregido que un error de una vigilancia se borrara con el éxito de otra.
- El popup ya no recibe el audio completo en cada actualización de estado.
- Documentación de estructura, pruebas, permisos y limitaciones.

Versión 0.4.2:
- «Comprobar ahora» espera 5 segundos entre comprobaciones manuales.
- El botón muestra la cuenta atrás y se desactiva mientras espera.
- La espera también se aplica en segundo plano, aunque se reabra el popup.

Versión 0.4.1:
- Nuevo selector de idioma en «Ajustes»: Automático, Español o English.
- «Automático» usa español si Chrome está en español; en cualquier otro caso, inglés.
- El cambio manual se guarda y se aplica al momento, también en avisos y errores.
- El catálogo y los enlaces usan el idioma elegido cuando Warframe Market lo admite.

Versión 0.4.0:
- Nuevo nombre: WFMarket Sniper.
- Interfaz traducida al inglés y al español; Chrome elige el idioma del navegador.
- Los textos viven en `_locales/<idioma>/messages.json`, así que añadir un idioma es copiar una carpeta.
- Aviso visible de que la extensión no está asociada con Digital Extremes.
- Créditos a Warframe Market por los datos de ofertas.
- El mensaje que se copia al portapapeles se mantiene en inglés.

Versión 0.3.3:
- Se puede editar el precio de una vigilancia sin eliminarla ni crearla de nuevo.
- Al guardar el precio se revisan al momento las ofertas publicadas.
- Las casillas de sonido, notificaciones y portapapeles se agrupan en el apartado «Ajustes».

Versión 0.3.2:
- Se puede borrar cada alerta del historial individualmente con la «×».
- El historial se puede filtrar por objeto y por «Quiero comprar» / «Quiero vender».
- Borrar una alerta no reinicia la deduplicación: esa orden no vuelve a notificarse.

Versión 0.3.1:
- Ajustes separados para la alerta acústica y las notificaciones de Chrome.
- Nueva opción «Copiar mensaje al portapapeles»: guarda el mensaje listo para el chat del juego.
- El mensaje usa «I want to buy» o «I want to sell» según el modo de la vigilancia.
- Si coinciden varias ofertas, se copia la mejor para el portapapeles.

Versión 0.3.0:
- Se pueden tener hasta 10 vigilancias a la vez, cada una con su objeto, modo, precio e historial.
- El selector se simplifica a «Comprar» y «Vender»; se elimina la opción de ambos sentidos.
- La explicación de la espera del popup se redacta en lenguaje sencillo.
- La revisión de respaldo consulta todas las vigilancias activas, espaciando las peticiones.
- Se muestra el límite y el número de vigilancias usadas en el popup.

Versión 0.2.1:
- Cada alerta guarda y muestra la fecha y hora en que se detectó.
- Botón «Limpiar historial» para vaciar las alertas guardadas.
- Limpiar el historial no reinicia la deduplicación: las órdenes ya vistas no vuelven a notificarse.

Versión 0.2.0:
- Solo se permite una vigilancia; añadir otra reemplaza la anterior.
- Alertas en tiempo real mediante WebSocket para órdenes nuevas.
- Foto inicial por HTTP al crear la vigilancia.
- Revisión de respaldo cada 30 s para cambios y reconexiones.
- Latido cada 20 s para mantener viva la conexión en Chrome.
- Explicación de la espera visible en el popup.
- Estado de conexión y último error visibles en la interfaz.
- El catálogo solicita nombres en español (`Language: es`).

Versión 0.1.4:
- Corregido un error al generar alertas existentes (variable `limit`) que podía mostrar un error aunque la vigilancia ya estuviera guardada.
- Los fallos de la comprobación inicial ya no se presentan como un fallo al crear la vigilancia.
