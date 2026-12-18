# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.0.0/).
Versionado semántico ([SemVer](https://semver.org/lang/es/)): `MAJOR.MINOR.PATCH`.

## [1.3.0] — 2026-12-18

Enfocada en la experiencia de escucha y en que la PWA funcione de verdad
(offline, pantalla de bloqueo, instalación) en iOS y Android.

### Añadido
- **Estado de reproducción en la pantalla de bloqueo** (Media Session
  `setPositionState`): la barra de progreso de iOS/Android y los controles
  Bluetooth ya muestran el tiempo actual y la duración real de la canción.
- **Seek ±10 s desde la pantalla de bloqueo** (handlers `seekbackward`,
  `seekforward` y `stop` de Media Session).
- **Carátula multi-tamaño** en la pantalla de bloqueo: se ofrecen las variantes
  de la miniatura de YouTube (320/480/640/1280) y el sistema escoge la ideal.
- **Indicador de buffering**: spinner sobre el botón de play (mini y pantalla
  completa) mientras el stream carga o se corta, en vez de nada.
- **Precarga de la siguiente canción**: cuando quedan <25 s, el service worker
  descarga en segundo plano la siguiente de la cola, así el cambio suena al
  instante sin esperar al stream.
- **PWA usable offline**: el service worker cachea el app shell (HTML de "/")
  con red-primero y las carátulas de YouTube; sin conexión, la app instalada
  abre y puede reproducir las canciones ya escuchadas.
- **Tope LRU de 150 canciones** en la caché de audio del service worker
  (`X-Cached-At`): sin límite, la cuota por origen de iOS Safari se agota y la
  PWA deja de almacenar silenciosamente.
- **Botón "Instalar app"** en el menú lateral para Android/Chromium vía
  `beforeinstallprompt` (en iOS se oculta; ahí se instala con "Añadir a
  pantalla de inicio").
- **Screenshots en el manifest** (`form_factor: narrow`): el diálogo de
  instalación de Android ahora muestra capturas de la app.
- Aviso visual cuando no se puede cargar una canción (toast de error).

### Cambiado
- El endpoint `/api/stream/{id}` sirve el MP3 **por trozos de 64 KB**
  (`StreamingResponse`) en vez de leer el fichero completo en memoria: con
  varios usuarios escuchando música a la vez, el consumo de RAM por petición
  pasa de los MB del fichero a 64 KB.
- Iconos del manifest con `purpose` separados (`any` y `maskable` en entradas
  distintas, práctica recomendada por Android) y añadidos
  `display_override`, `orientation` y `categories`.
- El reproductor a pantalla completa respeta las cuatro zonas seguras
  (`safe-area-inset-*`): notch, Dynamic Island y home indicator también en la
  vista de reproducción.

## [1.2.1] — 2026-10-03

Pequeñas incongruencias que quedaron tras mover el panel de administración
a la SPA en 1.2.0.

### Arreglado
- Los chips rápidos ("Toda la música/Favoritas/Más escuchadas") y la barra
  de búsqueda seguían visibles en Artistas/Álbumes/Administración, donde no
  pintan nada — y escribir en el buscador ahí sacaba a la fuerza de esa
  vista. Ahora se ocultan junto con el resto de controles de biblioteca.
- Añadir una canción con el botón "+" mientras se veía Artistas/Álbumes/
  Administración sustituía silenciosamente esa vista por la lista de
  canciones. Ahora solo refresca la vista si se está viendo la biblioteca.

## [1.2.0] — 2026-10-03

### Arreglado
- **La música ya no se corta al entrar en "Administración"**: el panel de
  administración era una página aparte (`<a href>` con recarga completa, que
  destruía el reproductor de audio). Ahora es una vista más dentro de la SPA,
  igual que Artistas/Álbumes — navegar por el menú nunca recarga la página.
- **PWA en iOS**: faltaban las meta tags de Apple (`apple-mobile-web-app-capable`
  y similares); sin ellas, la app instalada desde "Añadir a pantalla de inicio"
  se abría dentro de Safari con barra de URL en vez de a pantalla completa.
- **Notch / Dynamic Island**: la barra superior, el menú lateral y el botón de
  cerrar del reproductor a pantalla completa ahora respetan las zonas seguras
  (`safe-area-inset`) en iPhones con notch.
- **Seek de audio offline roto tras cachear**: el service worker guardaba la
  respuesta parcial (`206`) de la primera petición de `Range` tal cual; al
  buscar otro punto de la canción servía el tramo equivocado porque
  `Cache.match()` no distingue por cabecera `Range`, solo por URL. Ahora el
  service worker cachea siempre el fichero completo y recorta el rango
  correcto él mismo.
- `theme-color` ya se actualiza al cambiar de tema claro/oscuro (antes se
  quedaba fijo en oscuro, desentonando con la barra de Chrome en Android).
- Lista de precaché del service worker desincronizada de la versión real de
  los assets (`?v=4` cuando ya íbamos por `v=11`); ahora solo precachea
  archivos sin versión en la URL y el resto se cachea solo al primer uso.

### Añadido
- `id` y `description` en `manifest.json`.

## [1.1.0] — 2026-10-03

### Añadido
- Gráfico de historial de estrellas de GitHub en el README.
- Enlace al repositorio de GitHub al pie del menú lateral.

### Cambiado
- El menú de usuario (avatar, rol, cerrar sesión) se movió del desplegable de la
  esquina superior derecha a la parte inferior del menú lateral, junto con el
  enlace de administración y el de GitHub, dejando la barra superior más limpia.

## [1.0.0] — 2026-10-03

Primera versión versionada de Sonara.

### Cambiado
- Migración completa del backend de Django a **FastAPI** + SQLAlchemy 2.0, manteniendo
  toda la funcionalidad (login, panel de administración, biblioteca, descarga vía
  yt-dlp, streaming con `Range` HTTP, favoritos, contador de reproducciones).
- Sesiones firmadas (`itsdangerous`) y CSRF por token de sesión en vez del middleware
  de Django. Hash de contraseñas PBKDF2-SHA256 compatible con el formato de Django
  (los usuarios existentes no necesitan resetear su contraseña).

### Añadido
- Menú lateral desplegable (botón hamburguesa) en móvil y escritorio, con opción de
  colapsarlo en escritorio (se recuerda la preferencia).
- Vistas nuevas de **Artistas** y **Álbumes**, con navegación en profundidad hacia la
  lista de canciones de cada uno.
- Número de versión visible al pie del menú lateral.

### Arreglado
- Botón de reproducir con un color plano (mate) consistente en tema claro y oscuro,
  en vez de blanco fijo.
- Barra de progreso del reproductor (`mini-seek`) ya no muestra el track nativo
  blanco del navegador por encima del degradado personalizado.
