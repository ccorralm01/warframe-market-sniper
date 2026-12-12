WFMARKET SNIPER — versión 0.8.0

INSTALACIÓN Y ACTUALIZACIÓN
1. Abre la carpeta del proyecto warframe-market-sniper.
2. Abre Google Chrome y visita chrome://extensions
3. Activa "Modo de desarrollador".
4. Pulsa "Cargar descomprimida".
5. Selecciona la carpeta warframe-market-sniper.
6. Fija el icono de la extensión si quieres tenerlo siempre visible.

Para actualizar:
1. Sustituye los archivos de la carpeta por los de la nueva versión.
2. Ve a chrome://extensions y pulsa "Recargar" en WFMarket Sniper.
3. Los datos de chrome.storage.local (vigilancias, alertas y ajustes) se conservan.

Requisito: Chrome 120 o superior (service worker, alarmas, revisión periódica
y API de promesas de chrome.action/notifications).

PUBLICAR EN CHROME WEB STORE
- Empaqueta el contenido de la carpeta, no la carpeta en sí. Incluye manifest.json,
  background.js, content.js, i18n.js, trade-rules.js, popup.html/css/js,
  offscreen.html/js, _locales y los iconos. Excluye .git, tests y README.txt.
- El manifest declara iconos de 16, 32, 48 y 128 píxeles.
- Prepara capturas de 1280×800 y una descripción corta y otra larga.
- Justifica los permisos: `declarativeNetRequestWithHostAccess` solo modifica el
  User-Agent de `api.warframe.market`; el content script solo se ejecuta en
  `https://warframe.market/*`.
- En privacidad puedes indicar que vigilancias, alertas y ajustes se guardan
  solo en `chrome.storage.local` y que no se envía nada a servidores propios.
- Prueba una instalación limpia en un perfil nuevo antes de subir el paquete.

TIEMPO REAL: DEJA WARFRAME.MARKET ABIERTO
- Para que las órdenes nuevas lleguen al instante, tiene que haber al menos una
  pestaña de https://warframe.market abierta en Chrome.
- Si no hay ninguna pestaña abierta, la extensión sigue funcionando, pero revisa
  las ofertas por HTTP cada 30 segundos. Una oferta nueva puede tardar hasta
  30 s en detectarse.
- El popup muestra un aviso con un enlace «Abrir Market» cuando falta esa
  pestaña. No hace falta iniciar sesión ni interactuar con la web: basta con
  dejarla abierta.
- Cerrar la pestaña, cerrar Chrome o suspender el equipo desactiva el tiempo
  real hasta que vuelvas a abrir warframe.market.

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
12. La campana de la cabecera permite silenciar los avisos 30 minutos o 2 horas. Durante el silencio se sigue guardando el historial y el contador, pero no suena, no notifica y no copia mensajes.
13. Las notificaciones son clicables: al pulsarlas se abre el objeto en Warframe Market.
14. En Ajustes, «Probar alerta» comprueba el sonido, la notificación y el portapapeles con los canales que tengas activos.
15. En Ajustes, «Copia de seguridad» permite exportar vigilancias y ajustes a un JSON e importarlos después. Al importar se sustituyen los datos actuales y se borra el historial de alertas.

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
- Probar alerta: lanza una prueba de los canales activos.
- Copia de seguridad: exporta o importa vigilancias, ajustes, idioma y sonido propio en JSON.

El botón «← Volver» regresa a la vista principal.

El mensaje copiado tiene este formato:
   /w jugador Hi! I want to buy: "Objeto" for 149 platinum. (warframe.market)
- Si la vigilancia es «Comprar», dice "I want to buy".
- Si es «Vender», dice "I want to sell".
- Si varias ofertas coinciden a la vez, se copia la mejor: la más barata al comprar y la más cara al vender.
- Este ajuste viene desactivado por defecto y necesita el permiso `clipboardWrite`.
- El mensaje se mantiene siempre en inglés, aunque la interfaz esté en otro idioma, porque es el formato que entienden los jugadores en el chat.
- El nombre del objeto también se copia en inglés: por ejemplo, «Kullervo Prime Set» aunque en la interfaz se vea «Set de Kullervo Prime».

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
- El límite de 10 mantiene el uso por debajo del límite del servidor: 10 vigilancias revisadas cada 30 s son unas 1.200 consultas/hora, es decir, 0,33 consultas por segundo de media (el límite público es 3/s).
- Cada consulta pide solo las 5 mejores ofertas de compra y las 5 mejores de venta (`/top`), unos pocos KB. Pedir todas las ofertas de un objeto popular puede suponer más de 600 KB por consulta, así que se evita.
- Si tienes una pestaña de warframe.market abierta, las ofertas nuevas llegan al instante por WebSocket; el sondeo HTTP pasa a ser una reconciliación cada 30 s.

CÓMO FUNCIONA
1. Al crear una vigilancia se hace una consulta HTTP (`GET /v2/orders/item/{slug}/top`) para revisar las mejores ofertas que ya existían.
2. Si hay una pestaña de warframe.market abierta, un content script abre el WebSocket desde la propia web (con `Origin: https://warframe.market`, que el servidor sí acepta) y reenvía cada orden nueva al service worker. Así la alerta llega al instante.
3. El content script espera la confirmación `@wfm|cmd/subscribe/newOrders:ok` antes de marcar el tiempo real como activo. Si el servidor rechaza la suscripción o no contesta en 10 s, cierra y reintenta.
4. El WebSocket solo avisa de órdenes nuevas. Para detectar cambios de precio o de estado se sigue haciendo una revisión HTTP, espaciada cada 30 s mientras el WebSocket está conectado.
5. Sin ninguna pestaña de warframe.market abierta, todas las vigilancias se revisan por HTTP cada 30 segundos. La primera consulta es inmediata y las siguientes se espacian 350 ms entre sí para no lanzarlas todas de golpe.
6. Una orden nueva o un cambio de precio puede tardar hasta 30 segundos en detectarse si no hay WebSocket. Con la web abierta, la orden nueva es instantánea.
7. La revisión detecta órdenes nuevas y ofertas que pasan a encajar con el límite (por ejemplo, tras un cambio de precio o de estado del usuario). Una oferta que ya generó una alerta no vuelve a avisar aunque cambie de precio.
8. La alarma de 30 s es solo una red de seguridad: si Chrome suspende el service worker y se pierde el intervalo, la alarma lo despierta y reanuda las revisiones. El content script también envía un latido cada 20 s mientras la pestaña está abierta.
9. Todas las escrituras que dependen de una lectura previa pasan por una cola interna. Así un evento WebSocket, una revisión HTTP, un borrado de alerta o una edición de precio no se pisan ni pierden datos.
10. Si Chrome suspende o reinicia el service worker, al despertar se recargan las vigilancias, se recrea la alarma, se reanuda la revisión y se recupera el aviso del icono. La espera de 5 s de «Comprobar ahora» también se guarda.

NOTIFICACIONES, SONIDO Y BADGE
- Notificaciones de Chrome: una por cada oferta nueva que coincida. Se pueden desactivar sin afectar al historial.
- Al pulsar una notificación se abre el objeto en Warframe Market. La notificación de prueba abre la portada.
- Silencio temporal: la campana de la cabecera silencia sonido, notificaciones y portapapeles durante 30 minutos o 2 horas. El historial y el badge se siguen actualizando; al reactivar, se vuelve a avisar con normalidad.
- Sonido: se reproduce una sola vez por lote de alertas, aunque coincidan varias ofertas. Usa el pitido por defecto o tu archivo personalizado.
- Portapapeles: si hay varias ofertas en el mismo lote, se copia la mejor (la más barata al comprar, la más cara al vender).
- Badge del icono: cuenta las alertas nuevas sin leer. Se limpia al abrir el popup. Si hay más de 99, muestra `99+`.
- Las notificaciones nativas y el badge son independientes de los ajustes de sonido y portapapeles.

REGLAS DE NEGOCIO
- Comprar: solo órdenes WTS (`type: "sell"`) con precio menor o igual al límite.
- Vender: solo órdenes WTB (`type: "buy"`) con precio mayor o igual al límite.
- Solo se aceptan usuarios con estado `ingame`. Se rechazan `online`, `offline` y estados ausentes o desconocidos.
- Se deduplican las alertas por ID de orden. `seenOrders` evita repetir una orden aunque se cierre y se reabra Chrome.
- Si una oferta que aún no había encajado cambia hasta el límite, la siguiente revisión puede generar una alerta con el precio actual. Las ofertas que ya avisaron no se repiten.
- Las órdenes malformadas o las respuestas inesperadas de la API se rechazan sin romper el resto de la revisión.

ESTRUCTURA DEL PROYECTO
- `manifest.json`: Manifest V3, nombre/descripción localizados, permisos, service worker y content script.
- `background.js`: orquestación del service worker. Carga vigilancias, gestiona la cola de estado, alarmas, eventos WebSocket reenviados, revisión HTTP periódica, error/estado, badge, notificaciones y documento offscreen.
- `content.js`: content script que se inyecta en warframe.market, abre el WebSocket con el `Origin` correcto, se suscribe a las órdenes nuevas y las reenvía al service worker. Solo se conecta si hay alguna vigilancia activa.
- `trade-rules.js`: reglas de negocio puras (`matchesOrder`, `pickBestAlert`, `buildWhisper`, `marketItemUrl`, normalización de intenciones). No toca chrome.* ni el DOM, por lo que se prueba de forma aislada.
- `i18n.js`: carga `_locales/<idioma>/messages.json`, resuelve «auto», formatea sustituciones y expone `t()`.
- `popup.html` / `popup.js` / `popup.css`: interfaz del popup, búsqueda de catálogo, vigilancias, historial, ajustes, idioma, sonido propio y badge leído.
- `offscreen.html` / `offscreen.js`: reproducción del pitido o del audio personalizado y copia al portapapeles.
- `_locales/es/messages.json` y `_locales/en/messages.json`: textos de la interfaz.
- `tests/run-tests.js`: pruebas automatizadas sin dependencias externas.
- `icon.png`: icono de la extensión (128 px).
- `icon16.png`, `icon32.png`, `icon48.png`: versiones reducidas para la barra, el menú y la tienda.

DATOS GUARDADOS EN chrome.storage.local
- `watches`: vigilancias (objeto, modo, precio, estado, fechas).
- `alerts`: historial (máximo 100).
- `seenOrders`: IDs de órdenes ya vistas por vigilancia (máximo 1.000 por vigilancia).
- `settings`: sonido, notificaciones, portapapeles, audio personalizado y su nombre.
- `uiLanguage`: `auto`, `es` o `en`.
- `mutedUntil`: fin del silencio temporal (0 o ausente = avisos activos).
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
- Detección de órdenes nuevas mediante revisión HTTP, deduplicación y recuperación tras reiniciar el service worker.
- Eventos del WebSocket reenviados por el content script: coincidencia por objeto, filtro `ingame` y aviso instantáneo.
- Espera de la confirmación `:ok` antes de marcar el tiempo real, timeout de suscripción, revisión de respaldo cada 30 s y regla de `User-Agent` para la API.
- Aviso del popup para abrir Market y textos de tiempo real en español e inglés.
- Silencio temporal que conserva historial y badge, prueba de alerta y apertura del objeto al pulsar una notificación.
- Exportación e importación de vigilancias y ajustes, con rechazo de copias inválidas o demasiado grandes.
- Iconos de 16, 32, 48 y 128 píxeles.
- Persistencia del cooldown, del badge y de `seenOrders`.
- Sonido personalizado, vista previa, límites de tamaño y vuelta al pitido.
- Portapapeles, notificaciones y formato exacto del mensaje en inglés.
- Idioma automático (español/inglés), selector manual y enlaces por idioma.
- Serialización de escrituras para que borrar el historial no resucite alertas.

Las pruebas simulan chrome.*, fetch, alarmas, notificaciones, eventos del content script y el reloj. No sustituyen a una prueba manual en Chrome real.

SEGURIDAD Y PERMISOS
- No se usa `eval()` ni ejecución dinámica de código.
- Todo dato externo se valida antes de usarlo: órdenes, catálogo, precios, estados y ajustes.
- El popup escapa el HTML dinámico y solo genera enlaces `https://warframe.market` verificados.
- Los mensajes entre componentes se validan por tipo y estructura.
- Permisos: `storage`, `alarms`, `notifications`, `offscreen`, `clipboardWrite` y `declarativeNetRequestWithHostAccess`.
- `declarativeNetRequestWithHostAccess` se usa solo para enviar un `User-Agent` identificativo (`WFMarketSniper/0.8.0`) en las llamadas HTTP a `api.warframe.market`, como piden las reglas del servicio. No se usa para bloquear ni modificar otras webs.
- Host permissions: `https://api.warframe.market/*` para la API y `https://warframe.market/*` para que el content script pueda abrir el WebSocket de la propia web. No se piden permisos para toda la web.
- El content script solo se inyecta en `https://warframe.market/*` y solo abre el socket si hay alguna vigilancia activa.
- No hay credenciales, tokens ni secretos.

LIMITACIONES CONOCIDAS
- Chrome debe estar abierto; si se cierra o se suspende el equipo no hay avisos.
- El tiempo real necesita al menos una pestaña de warframe.market abierta. Sin ella, la revisión automática puede tardar hasta 30 s en detectar una oferta nueva o un cambio de precio o de estado.
- Con warframe.market abierto, las órdenes nuevas son instantáneas, pero los cambios de precio o de estado de una oferta ya publicada pueden tardar hasta 30 s (reconciliación HTTP).
- El WebSocket de Warframe Market puede cambiar de protocolo o de permisos. Si deja de funcionar, la extensión sigue avisando por HTTP cada 30 s.
- La API pública de Warframe Market puede cambiar, limitar o rechazar solicitudes. Si ocurre, se muestra un error.
- El sonido personalizado depende de que Chrome pueda decodificar el formato elegido. Si falla, se usa el pitido.
- Las notificaciones nativas y el audio se han probado con mocks; el portapapeles y el WebSocket se han validado en Edge real.
- No se incluye exportación/importación de alertas ni de `seenOrders`; la copia guarda vigilancias y ajustes. Al desinstalar la extensión se borra chrome.storage.local, así que conviene exportar antes.
- El silencio temporal no detiene las consultas HTTP: solo omite sonido, notificaciones y portapapeles.
- No se automatizan mensajes ni intercambios; solo se informa de oportunidades.

PRIVACIDAD
- No se envía ningún dato personal. Solo se consultan el catálogo y las órdenes públicas.
- La configuración, el audio personalizado y las alertas se guardan en chrome.storage.local.

DOCUMENTACIÓN
API: https://docs.warframe.market/docs/api/orders/
WebSockets: https://docs.warframe.market/docs/websockets/subscriptions/
Reglas: https://docs.warframe.market/docs/rules/overview/

PROTOTIPO Y CRÉDITOS
WFMarket Sniper es una extensión no asociada con Digital Extremes.
Los datos de ofertas los proporciona Warframe Market (https://warframe.market).
Esta es una versión corregida del prototipo, no una publicación oficial.

CAMBIOS
Versión 0.8.0 (copias de seguridad, silencio y notificaciones útiles):
- El popup permite silenciar los avisos 30 minutos o 2 horas desde la campana de la cabecera. Durante el silencio se siguen guardando alertas, historial y badge, pero no se reproduce sonido, ni se crean notificaciones, ni se copia el mensaje.
- Las notificaciones son clicables y abren el objeto correspondiente en Warframe Market.
- Nuevo botón «Probar alerta» en Ajustes para comprobar sonido, notificación y portapapeles con los canales activos.
- Exportación e importación de vigilancias y ajustes en JSON. La importación valida el archivo, sustituye los datos actuales, limpia el historial y restaura idioma y sonido propio.
- Iconos de 16, 32, 48 y 128 píxeles.
- Textos ES/EN, README y pruebas actualizados.

Versión 0.7.0 (aviso de tiempo real y cumplimiento de la API):
- El popup muestra un aviso visible cuando hay vigilancias activas pero falta una pestaña de warframe.market, con un enlace directo «Abrir Market». Así queda claro que sin esa pestaña las alertas no son instantáneas.
- El tiempo real solo se marca como activo cuando el servidor confirma la suscripción con `@wfm|cmd/subscribe/newOrders:ok`. Si hay error o no llega la confirmación en 10 s, se cierra y se reintenta.
- La revisión HTTP de respaldo pasa de 10 s a 30 s, para reducir consultas y acercarse a la recomendación de la API de preferir WebSocket.
- Las llamadas HTTP a la API envían ahora un `User-Agent` identificativo (`WFMarketSniper/0.7.0 (+repositorio)`) mediante `declarativeNetRequestWithHostAccess`, además de `X-Client`. Es la cabecera que piden las reglas de Warframe Market y que `fetch()` no permite fijar directamente.
- Textos de ayuda, estados y documentación actualizados para explicar el requisito de tener Market abierto.

Versión 0.6.1 (nombre del objeto en inglés en el portapapeles):
- El mensaje que se copia al portapapeles usa siempre el nombre del objeto en inglés (`i18n.en`), aunque la interfaz esté en español. La alerta mostrada en el popup sigue usando el idioma elegido.
- Se añade el nombre inglés al catálogo cacheado y se refresca una vez la caché anterior.

Versión 0.6.0 (tiempo real con content script):
- Se recupera el WebSocket para las órdenes nuevas. Warframe Market solo acepta el socket si el `Origin` es `https://warframe.market`, así que lo abre un content script en la propia web.
- El content script se suscribe a las órdenes nuevas, las reenvía al service worker y mantiene viva la conexión con un latido cada 20 s.
- Si no hay ninguna pestaña de warframe.market abierta, se mantiene la revisión HTTP cada 10 s como respaldo.
- Con el WebSocket conectado, la revisión HTTP se espacia a 30 s para detectar cambios de precio o de estado.
- Nuevo estado «Tiempo real (warframe.market abierto)» y textos de ayuda actualizados.
- El content script solo se conecta si hay vigilancias activas y solo se inyecta en warframe.market.

Versión 0.5.1 (revisión sin WebSocket y mejoras visuales):
- Corregido el estado «Reconectando en tiempo real…» permanente: Warframe Market responde 403 al WebSocket cuando el Origin es `chrome-extension://`. Ahora se usa revisión HTTP cada 10 s.
- Se eliminaron los reintentos de WebSocket y los estados de conexión que ya no aplican.
- Las consultas usan el endpoint ligero `/top`: 5 ofertas de compra y 5 de venta, unos pocos KB por objeto en lugar de más de 600 KB.
- El límite de consultas sigue por debajo del permitido: 10 vigilancias suponen 1 consulta/s de media.
- Textos de estado, ayuda y descripción actualizados para reflejar la revisión automática.
- Selector de sonido rediseñado como tarjeta con botones claros, nombre del archivo, prueba y borrado.
- Desplegables con flecha dorada, fondo oscuro y estados hover/foco coherentes.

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
