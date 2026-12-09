WFMARKET SNIPER — versión 0.4.2

INSTALACIÓN
1. Descomprime warframe-market-sniper.zip en una carpeta.
2. Abre Google Chrome y visita chrome://extensions
3. Activa "Modo de desarrollador".
4. Pulsa "Cargar descomprimida".
5. Selecciona la carpeta warframe-market-sniper.
6. Fija el icono de la extensión si quieres tenerlo siempre visible.

Requisito: Chrome 120 o superior (WebSocket en el service worker y alarmas de 30 s).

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

AJUSTES
Pulsa el engranaje de la cabecera para entrar en «Ajustes». Allí puedes cambiar el idioma y activar o desactivar por separado:
- Idioma de la interfaz: Automático, Español o English.
- Alerta acústica: pitido al detectar una oferta.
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
- El catálogo y los enlaces a Warframe Market usan el idioma elegido cuando está disponible.
- Para añadir otro idioma, crea una carpeta en `_locales` con su código (por ejemplo `fr`).
- Copia dentro un `messages.json` con las mismas claves que `_locales/en/messages.json` y traduce solo los textos.
- Para que aparezca en el selector manual, añade una línea `<option value="fr">Français</option>` en `popup.html`.
- No hace falta tocar la lógica: si el idioma de Chrome coincide con una carpeta existente, «Automático» la usará; si no, usará inglés.
- El mensaje del portapapeles se deja en inglés a propósito y no debe traducirse.

VIGILANCIAS (MÁXIMO 10)
- Puedes vigilar hasta 10 objetos a la vez.
- Cada vigilancia es independiente: su propio objeto, modo (comprar o vender), precio, alertas e historial.
- Puedes pausar una vigilancia sin eliminarla, o eliminarla para liberar un hueco.
- El límite de 10 mantiene el uso muy por debajo del límite del servidor: 10 vigilancias hacen unas 1.200 consultas/hora como máximo.

CÓMO FUNCIONA (Y POR QUÉ HAY UNA PEQUEÑA ESPERA)
1. Al crear una vigilancia se hace una consulta HTTP (`GET /v2/orders/item/{slug}`) para revisar las ofertas que ya existían.
2. Después se abre una conexión WebSocket a `wss://ws.warframe.market/socket` con el subprotocolo `wfm` y se envía:
   { "route": "@wfm|cmd/subscribe/newOrders", "payload": { "platform": "pc", "crossplay": false } }
3. Las órdenes nuevas llegan empujadas por el servidor y se avisan al instante. No hay que esperar a un escaneo.
4. La suscripción WebSocket es global: llegan órdenes de todos los objetos y la extensión filtra en local por el `itemId` de cada vigilancia.
5. Cada 30 s se hace una revisión de respaldo por HTTP de todas las vigilancias. Sirve para:
   - detectar cambios de precio de órdenes ya publicadas,
   - detectar cambios de estado de usuario (por ejemplo, de `online` a `ingame`),
   - recuperar órdenes perdidas si el WebSocket estuvo desconectado.
6. Mientras hay alguna vigilancia activa se envía un latido cada 20 s. Chrome suspende el service worker tras 30 s sin actividad; el latido mantiene viva la conexión WebSocket. Por eso Chrome debe permanecer abierto.

QUÉ CAMBIA EN SOLICITUDES RESPECTO AL SONDEO
- Sondeo cada 2 s: 30 solicitudes/minuto = 1.800/hora = 43.200/día.
- WebSocket híbrido: 1 solicitud al crear cada vigilancia, 1 al reconectar y unas 120/hora por vigilancia.
- Con el máximo de 10 vigilancias: unas 1.200/hora, muy por debajo del límite de 3 solicitudes/segundo.
- Cloudflare puede devolver 429 si se supera el ritmo de peticiones, o 509 si se abren demasiadas conexiones desde una IP. Con una sola conexión no debería ocurrir.

MOTIVOS POR LOS QUE PUEDE HABER ESPERA
- Las ofertas nuevas llegan al momento.
- La revisión cada 30 s puede tardar hasta 30 s en detectar un cambio de precio o de vendedor de una oferta ya publicada. Esa es la espera normal.
- Si Chrome está cerrado, el equipo suspendido o la conexión caída, no hay avisos hasta que vuelva.
- Si la conexión se pierde, la extensión reintenta sola (1 s, 2 s, 4 s… hasta 30 s) y se pone al día al volver.

FUNCIONAMIENTO Y LIMITACIONES
- Filtro obligatorio de estado: solo acepta usuarios cuyo estado API sea `ingame`, que corresponde a «Online in game». Se descartan `online`, `offline` y estados ausentes.
- Se deduplican las alertas por ID de orden.
- Las órdenes devueltas por la API pueden incluir usuarios no conectados; revisa el estado del jugador en Warframe Market antes de intentar comerciar.
- Crossplay: se usa `crossplay: false` tanto en HTTP como en WebSocket para mantener el mismo comportamiento que la versión anterior. Cámbialo en `background.js` si quieres incluir órdenes crossplay.
- La API pública de Warframe Market puede cambiar, limitar o rechazar solicitudes. Si eso ocurre, la extensión mostrará un estado de error.
- No automatiza mensajes ni intercambios; solo informa de oportunidades.

PRIVACIDAD
- No se envía ningún dato personal. Solo se consultan catálogo, órdenes y el flujo público de nuevas órdenes.
- La configuración y las alertas se guardan en `chrome.storage.local`.

DOCUMENTACIÓN
API: https://docs.warframe.market/docs/api/orders/
Reglas: https://docs.warframe.market/docs/rules/overview/
WebSockets: https://docs.warframe.market/docs/websockets/subscriptions/

PROTOTIPO Y CRÉDITOS
WFMarket Sniper es una extensión no asociada con Digital Extremes.
Los datos de ofertas los proporciona Warframe Market (https://warframe.market).
Esta es una versión corregida del prototipo, no una publicación oficial.

CAMBIOS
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
