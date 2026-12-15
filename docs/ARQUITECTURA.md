# Music Atril — Arquitectura y plan

Plataforma para iglesias y equipos de alabanza: biblioteca musical, atril digital, ensayos, servicios, equipos, modo en vivo y producción.
Este documento cubre los 10 entregables de la primera tarea y el estado real de cada parte.

> **Estado:** Fases 1, 2 y 3 funcionando (cuentas, iglesias, roles, permisos, biblioteca, arreglos, archivos y atril con anotaciones). 48 pruebas automáticas pasando.
> Lo que todavía no existe está marcado como **pendiente**; no hay botones de adorno ni datos de ejemplo.

---

## 1. Arquitectura general

```mermaid
flowchart LR
  subgraph Dispositivo["Dispositivo (iPhone, iPad, Android, computadora)"]
    UI["Vistas<br/>js/views"] --> DOM["UI compartida<br/>js/ui"]
    UI --> DOMINIO["Dominio<br/>js/core · js/library"]
    DOMINIO --> IDB[("IndexedDB<br/>fuente de verdad local")]
    SW["Service worker<br/>app sin conexión"]
  end
  DOMINIO -. "sincronización (fase de conexión)" .-> API
  subgraph Supabase["Supabase (pendiente de conectar)"]
    API["PostgREST + Auth"] --> PG[("PostgreSQL<br/>RLS por iglesia")]
    ST[("Storage<br/>bucket library")]
    RT["Realtime<br/>modo en vivo"]
  end
```

**Decisión de plataforma.** El prompt propone Flutter + Supabase. Esta primera versión es una **aplicación web instalable (PWA)** sin paso de compilación, por tres razones:

1. Funciona hoy en iPhone, iPad, Android y computadora desde un enlace (GitHub Pages), igual que las otras apps del proyecto, sin pasar por App Store.
2. El entorno donde se construye no tiene el SDK de Flutter; una base Flutter sin poder compilarla ni probarla sería una maqueta.
3. Lo valioso está en el **modelo de datos, las reglas de permisos y el esquema SQL**, que son independientes del cliente. Si más adelante se quiere una app nativa en Flutter, usa el mismo Supabase y las mismas reglas.

**Capas**

| Capa | Carpeta | Responsabilidad |
|---|---|---|
| Datos locales | `js/core/db.js` | IndexedDB con transacciones atómicas; cada store es espejo de una tabla SQL |
| Cuentas | `js/core/auth.js` | Registro, sesión, PBKDF2-SHA256 (210 000 iteraciones), códigos de recuperación de un solo uso, bloqueo tras 5 intentos |
| Multi-iglesia | `js/core/tenancy.js` | Iglesias, membresías, invitaciones por código, cambio de iglesia activa |
| Permisos | `js/core/permissions.js` | 8 roles × 8 módulos × 4 niveles; matriz configurable por iglesia |
| Actividad | `js/core/activity.js` | Registro de actividad por iglesia y notificaciones internas |
| Biblioteca | `js/library/` | Canciones, arreglos, archivos (validados por firma binaria), buscador |
| Interfaz | `js/ui/`, `js/views/`, `css/` | Diseño, navegación y pantallas |
| Servidor | `supabase/` | Esquema PostgreSQL con Row Level Security, funciones y triggers |

**Reglas que se cumplen en las dos capas (cliente y SQL)**
- Toda consulta lleva la iglesia activa; una iglesia nunca ve datos de otra.
- Toda escritura revisa el nivel del rol en el módulo.
- Siempre queda al menos un administrador; solo un administrador da o quita ese rol.
- Control de versiones optimista en canciones y arreglos: si otra persona guardó antes, se avisa en vez de sobrescribir.

**Integraciones nativas previstas (no se resuelven con código "puro")**

| Necesidad | Solución web | Límite conocido |
|---|---|---|
| Pedales Bluetooth (AirTurn, PageFlip) | Se presentan como teclado: `keydown` de flechas/PageUp/PageDown | Ninguno relevante |
| Apple Pencil / lápiz Android | Pointer Events con `pressure` y `pointerType = 'pen'` | Sin acceso a doble toque del Pencil |
| Pantallas externas | Ventana de presentación (`window.open` + `BroadcastChannel`) o Presentation API | En iPad depende de duplicación de pantalla |
| Audio de baja latencia y multitrack | Web Audio API, `AudioWorklet` | iOS pausa el audio en segundo plano si la app no está al frente |
| Cambio de tempo sin cambiar tono | Time-stretch en AudioWorklet (WSOLA / phase vocoder) | Costo de CPU en teléfonos antiguos |
| Archivos grandes sin conexión | IndexedDB / OPFS + `navigator.storage.persist()` | Safari puede pedir permiso de almacenamiento |

---

## 2. Estructura de carpetas

```
index.html               Punto de entrada (PWA)
manifest.webmanifest     Instalación en pantalla de inicio
sw.js                    Service worker: app completa sin conexión (subir CACHE en cada cambio)
css/app.css              Sistema visual (oscuro/claro, dorado, responsive)
icons/                   Ícono SVG + PNG 192/512 + apple-touch-icon
js/
  main.js                Sesión, iglesia activa, enrutador por hash y estructura
  core/
    db.js                IndexedDB (stores = tablas)
    auth.js              Cuentas y sesiones
    tenancy.js           Iglesias, membresías, invitaciones
    permissions.js       Roles, módulos, matriz de permisos
    activity.js          Actividad y notificaciones
    events.js            Bus de eventos
  library/
    songs.js             Canciones, arreglos, archivos, buscador
    files.js             Validación de archivos por firma binaria
  stand/
    docs.js              Documentos del atril: páginas, organizar, duplicar
    annotations.js       Anotaciones personales y compartidas
    ink.js               Tinta vectorial: trazos, borrador, selección, historial
    render.js            PDF.js, imágenes, páginas pautadas, caché de páginas
vendor/pdfjs/            PDF.js 6.5 legacy (Apache-2.0) con cmaps, fuentes y wasm
  ui/                    dom.js (plantillas seguras, diálogos), icons.js (Lucide), brand.js
  views/                 auth, welcome, home, library, song, team, settings, stand
supabase/
  schema.sql             Tablas, RLS, funciones, triggers (idempotente)
  storage.sql            Bucket privado "library" y sus políticas
tests/                   node --test: cuentas, iglesias/permisos, biblioteca, esquema SQL (PGlite)
docs/                    Este documento y capturas
```

Módulos futuros entran como carpetas hermanas de `library/` y `stand/`: `chords/`, `rehearsal/`, `planning/`, `live/`, `production/`, `projection/`.

---

## 3. Modelo de base de datos

```mermaid
erDiagram
  profiles ||--o{ memberships : "pertenece"
  churches ||--o{ memberships : "tiene"
  churches ||--o{ invites : "emite"
  churches ||--o{ songs : "biblioteca"
  songs ||--o{ arrangements : "versiones"
  songs ||--o{ files : "adjuntos"
  arrangements ||--o{ files : "adjuntos del arreglo"
  churches ||--o{ activity : "registro"
  profiles ||--o{ notifications : "recibe"

  profiles {
    uuid id PK
    text email
    text name
    text photo_url
    text_array instruments
    jsonb prefs
  }
  churches {
    uuid id PK
    text name
    text city
    jsonb permissions
    text_array categories
    uuid created_by
  }
  memberships {
    uuid id PK
    uuid church_id FK
    uuid user_id FK
    text_array roles
    text_array instruments
    text status
  }
  invites {
    text code PK
    uuid church_id FK
    text role
    int uses_left
    timestamptz expires_at
  }
  songs {
    uuid id PK
    uuid church_id FK
    text title
    text author
    text composer
    text artist
    text album
    int duration_sec
    text original_key
    numeric bpm
    text time_sig
    text category
    text_array tags
    text lyrics
    text director_notes
    int version
  }
  arrangements {
    uuid id PK
    uuid song_id FK
    uuid church_id FK
    text name
    text key
    numeric bpm
    text time_sig
    text_array structure
    text notes
    int version
  }
  files {
    uuid id PK
    uuid song_id FK
    uuid arrangement_id FK
    text kind
    text name
    bigint size
    text storage_path
  }
  activity {
    uuid id PK
    uuid church_id FK
    uuid user_id
    text action
    text entity
    text label
    timestamptz at
  }
  notifications {
    uuid id PK
    uuid user_id FK
    uuid church_id FK
    text text
    bool read
  }
```

- **Sin duplicar canciones:** un arreglo guarda solo lo que cambia (tono, BPM, compás, estructura, notas, archivos).
- **Permisos:** `level(church, module)` en SQL y `levelFor()` en JS calculan el máximo entre los roles del usuario, con la matriz de la iglesia encima de la de fábrica.
- **Atril (fase 3):** `stand_docs` (lista de páginas en JSON; id `file:<file_id>` para el documento predeterminado de cada archivo) y `annotations` (una fila por documento + página + capa + dueño; RLS: las personales solo las ve su dueño).
- **Tablas planeadas** (fases 4–9): `chord_charts` (estructura musical: secciones → líneas → acordes con posición), `services`, `service_items`, `assignments`, `availability`, `rehearsals`, `recordings`, `markers`, `mixes` (mezcla por usuario y canción), `live_sessions`, `transitions`.

---

## 4. Diagrama de navegación

```mermaid
flowchart TD
  A[Iniciar sesión] -->|sin cuenta| R[Crear cuenta] --> RC[Códigos de recuperación]
  A -->|olvidé| RP[Recuperar con código]
  RC --> W{¿Tiene iglesia?}
  A --> W
  W -->|no| W1[Crear iglesia / Unirse con código]
  W -->|sí| H[Inicio]
  W1 --> H
  H --> L[Biblioteca] --> S[Canción] --> SE[Editar canción]
  S --> AR[Arreglos] & LY[Letra] & FI[Archivos] & NO[Notas]
  L --> SN[Nueva canción]
  H --> MS[Music Stand] --> V[Lector a pantalla completa] --> ORG[Organizar] & DUP[Duplicar] & ESP[Otra pantalla]
  FI --> V
  H --> T[Equipo] --> INV[Invitaciones] & MEM[Roles e instrumentos]
  H --> C[Configuración] --> P1[Perfil] & P2[Apariencia] & P3[Seguridad] & P4[Iglesia] & P5[Permisos] & P6[Mis iglesias] & P7[Hoja de ruta]
```

El menú muestra solo los módulos que el rol puede ver. Menú completo previsto: Inicio, Biblioteca, Servicios, Ensayos, Music Stand, Equipo, Producción, Configuración (los tres faltantes aparecen al construir su fase).

---

## 5–9. Diseño de pantallas

Sistema visual: fondo negro/grafito (`#0b0b0c`, `#16161a`), acento dorado discreto (`#c9a961`), tipografía del sistema (SF Pro en Apple), números en monoespaciada para tonos y BPM, íconos Lucide de trazo fino, animaciones de 150–220 ms. Modo claro con los mismos tokens.

**5. Dashboard (Inicio)** — saludo y rol, 4 indicadores reales (canciones, arreglos, integrantes, almacenamiento), canciones recientes, actividad del equipo. Cuando existan servicios y ensayos (fase 6) se agregan arriba "Próximo servicio" y "Próximo ensayo".

![Inicio](capturas/inicio.jpg)

**6. Biblioteca** — buscador sin acentos (nombre, autor, artista, álbum, etiquetas), filtros por tonalidad (incluye tonos de arreglos), categoría, rango de BPM, etiquetas y orden.

![Biblioteca](capturas/biblioteca.jpg)

Ficha de canción con datos, arreglos con estructura, letra, archivos y notas:

![Canción](capturas/cancion.jpg)

**7. Music Stand (fase 3, listo)** — `js/stand/` y `js/views/stand.js`.

- **Lector:** PDF.js 6.5 (versión *legacy*, para iPads antiguos) incluido en `vendor/pdfjs/`, sin depender de internet. También abre imágenes (fotos de partituras). Las páginas se renderizan a mapas de bits y se guardan en una caché (≈220 MB máx.) para pasar de página sin espera; se preparan la siguiente y la anterior.
- **Vistas:** una página, dos páginas, automática (dos en horizontal ≥ 900 px) y desplazamiento continuo. Zoom con botones, ⌘/Ctrl + rueda, pellizco o teclas +/−.
- **Navegación:** tercio izquierdo/derecho de la pantalla, deslizar, barra inferior, teclado y **pedales Bluetooth** (envían flechas, Av Pág/Re Pág o espacio). Al pasar de la última página se abre el siguiente documento. Recuerda la última página por documento. Pantalla completa donde el navegador lo permite (en iPhone, instalada en la pantalla de inicio ya es pantalla completa).
- **Color de página:** normal, oscuro (invierte sin cambiar los colores), invertido y sepia. La tinta negra se vuelve clara en páginas oscuras.
- **Anotaciones vectoriales** guardadas aparte del PDF (el archivo nunca se modifica): lápiz con presión (Apple Pencil y lápices Android vía Pointer Events), resaltador, texto, borrador de trazo, selección para mover, recolorear o borrar, deshacer/rehacer (⌘Z / ⇧⌘Z), 6 colores y 3 grosores. Coordenadas relativas al ancho de la página, así caen en el mismo lugar en cualquier pantalla.
- **Rechazo de palma:** cuando se detecta un lápiz, el dedo deja de dibujar y solo desplaza.
- **Capas:** *Mías* (privadas, por usuario) y *Compartidas* (las ve todo el equipo; las edita quien tenga permiso de Editar en Music Stand). Cada capa se puede ocultar. Cada fila queda marcada `dirty` para subirla cuando se conecte el servidor.
- **Organizar:** reordenar (flechas o arrastrar), insertar páginas en blanco o **pautadas** (12 pentagramas), quitar páginas, renombrar, restablecer el original. **Duplicar** crea otra lista de páginas sobre el mismo archivo (no ocupa más espacio) y copia tus anotaciones y las compartidas.
- **Otra pantalla:** abre una ventana espejo sin controles que sigue la página y las anotaciones del atril principal (BroadcastChannel). Se arrastra al monitor o proyector externo; en iPad se usa la duplicación de pantalla.

![Atril con anotaciones](capturas/atril-anotaciones.jpg)

![Atril en modo oscuro](capturas/atril-oscuro.jpg)

![Organizar páginas](capturas/atril-organizar.jpg)

![iPad horizontal, dos páginas](capturas/atril-ipad.jpg)

**8. Cifrados y editor de canciones (fase 4, listo)** — el cifrado se guarda en formato ChordPro (`[Coro]`, `[D]Señor mi [A]Dios`, `| D A |`, `{c: indicación}`) y se analiza a una estructura real: secciones → líneas → acordes anclados a una posición del texto (`js/chords/chordpro.js`). Cada acorde se lee como raíz, calidad, extensiones y bajo (`js/chords/theory.js`), en cifrado americano o latino («Sol7», «Fa#m»; «Do» siempre es C).

- **Un cifrado por arreglo e instrumento** (General, Guitarra, Piano, Bajo…), tabla `charts`.
- **Ver:** cambiar tono sin tocar el original (− / + o elegir tono), capo con formas, cifrado americano, latino o numérico (Nashville; en menor se numera desde la relativa mayor), sostenidos o bemoles automáticos según la tonalidad, mostrar u ocultar acordes, tamaño de letra, diagramas de guitarra (chords-db) y teclado.
- **Editor:** texto y vista previa lado a lado; tocar una letra pone un acorde en esa sílaba, tocar un acorde lo cambia o quita; botones de secciones, indicaciones y compases; paleta con los acordes usados y los del tono; transponer el texto guardado; pegar cifrados con acordes arriba de la letra; tipografía, colores y dos columnas.
- **Atril de cifrado** a pantalla completa con pedales, y en la lista del Music Stand.
- **Exportar:** imprimir / PDF, ChordPro (.cho), texto con acordes arriba, solo letra.
- **Líneas de ritmo** (`/ . . / . .`, `↓ ↑`) se guardan como su propio tipo y los acordes de la línea de al lado quedan alineados columna por columna (también al transponer). Acordes entre paréntesis, `//`, `2x` cuentan como línea de acordes.
- **Capo del documento** (`{capo: 4}` o un comentario «Capo 4»): botón «Capo 4: como se toca» / «Como suena» en el panel y en el atril.
- **Líneas largas** se achican solo lo necesario para caber en la pantalla del teléfono, sin cortarse.

![Cifrado con diagramas](capturas/cifrado.jpg)

![Editor de cifrado](capturas/cifrado-editor.jpg)

**8c. Ensayo (fase 5, listo)** — botón «Ensayar» en cada canción → `#/ensayo/<canción>/<arreglo>`.

- **Un solo motor de audio** (`js/rehearsal/worklet.js`, un AudioWorklet): todas las pistas del arreglo suenan desde el mismo proceso, sincronizadas a la muestra. El audio se guarda en memoria como Int16 (la mitad que Float32).
- **Onda** con las secciones de colores; tocarla o arrastrar mueve la canción. La onda refleja el volumen, el silencio y el solo de cada pista. Los picos se guardan en el dispositivo (store `waveforms`).
- **Secciones**: «Marcar sección aquí» en el punto donde va la canción (con los nombres de la estructura del arreglo), editar nombre y tiempo, saltar con un toque, ⏮ / ⏭ por sección, ±5 s, espacio y flechas en teclado. Nadie las inventa: si no se marcan, no hay.
- **Repetir**: tramo A‑B o la sección actual completa.
- **Velocidad 50–120 % sin cambiar el tono**: WSOLA sobre la mezcla (un solo cálculo sin importar cuántas pistas). Al 100 % el audio pasa tal cual. Calidad buena para ensayar; a velocidades muy bajas se oyen artefactos leves.
- **Metrónomo**: clic generado en el mismo motor (acento en el 1), BPM del arreglo o escrito o «Tocar el tempo» (3+ toques parejos; si son disparejos no adivina), «Primer tiempo» para alinear el clic con el compás 1, cuenta inicial de 1 o 2 compases que sigue la velocidad elegida. Sin BPM no hay clic ni cuenta. Funciona también sin audio.
- **Multipista**: cada archivo de audio de la canción o del arreglo es una pista con volumen, silencio (M) y solo (S), más el volumen del clic. «Agregar pistas» sube varias a la vez.
- Lo compartido con el equipo (tabla `rehearsal_setups`, permiso de Ensayos ≥ Editar): secciones, BPM, primer tiempo y cuenta inicial. Lo de cada dispositivo: volúmenes, silencio, solo, velocidad y si el clic está prendido.

**8b. Importador inteligente de canciones (fase 4, listo)** — `#/importar`, botón «Importar» en Inicio y Biblioteca, y «Reconstruir cifrado» en cada PDF, imagen o documento de una canción.

| Formato | Cómo se lee |
|---|---|
| PDF con texto | PDF.js: cada fragmento con su posición; se arman las líneas, se detectan páginas a dos columnas y se guarda la x de cada letra |
| PDF escaneado | Página sin texto → se dibuja y se pasa por OCR |
| PNG / JPG / foto | OCR (Tesseract 7, español + inglés, dentro del dispositivo, sin servidor); se guarda la caja y la confianza de cada palabra |
| Word .docx | ZIP → `word/document.xml` (párrafos, tabulaciones, saltos); se detecta si la letra es monoespaciada |
| Word .doc (97–2003) | Lector propio de archivo compuesto OLE + tabla de piezas (`js/importer/formats.js`) |
| TXT / ChordPro | UTF-8, ANSI de Windows o UTF-16; ChordPro se respeta tal cual |

Reconstrucción (`js/importer/analyze.js`): título (rotulado o primera línea, marcado para confirmar), autor, secciones en español, inglés o abreviadas (`VERSO 1`, `Pre Coro:`, `CORO (x2)`, `V2:`, `Bridge`), líneas de acordes (americano, latino, barras, `G-D-Em`), y cada acorde se inserta en la sílaba que queda debajo usando la posición real (x) cuando el documento es PDF u OCR, o la columna cuando es texto monoespaciado. Indicaciones `(Repetir coro)` y créditos (©, CCLI) se separan.

**Dos caminos para PDF y fotos:** «Ver tal cual en el atril» (se guarda en la canción y se abre como hoja, con anotaciones) o «Convertir en canción editable». En la revisión, la pestaña **Por línea** muestra el tipo de cada línea (título, sección, acordes, ritmo, letra, indicación, ignorar) y se corrige con un toque; el cifrado se vuelve a armar con esa corrección.

**No se inventa nada:** tono, BPM y compás solo se llenan si el documento los dice («Tono: Sol», «Key: Bm», «Tempo: 68», «♩ = 72», «Compás: 6/8»). Si no, quedan «Sin indicar» y, a lo sumo, se ofrece una sugerencia de tono por los acordes que el usuario debe aceptar. Lo dudoso se marca: título deducido, tono o BPM ilegibles, palabras que parecen acordes pero no lo son (se conservan como nota), lecturas corregidas del OCR («Arn» → Am, «Bh» → Bb), texto poco legible, dos acordes en la misma sílaba, tabulaciones, letra proporcional.

**Revisión antes de guardar:** el original a un lado (páginas del PDF, la foto, o el texto del Word) y el cifrado reconstruido al otro. Se corrigen palabras (texto), se cambian, quitan o **mueven** acordes tocándolos, se renombran o quitan secciones, se añaden secciones e indicaciones, y se completan tono, BPM, compás y categoría. Cada punto dudoso tiene «Ver» y «Listo». Al guardar se elige canción nueva o existente, arreglo (o uno nuevo) e instrumento; el archivo original queda en la canción y el cifrado guarda de dónde salió (`origin`).

Límites honestos: el OCR funciona bien con fotos nítidas y de frente; letra manuscrita o fotos torcidas dan más puntos a revisar. Los .rtf no se leen todavía. Un .docx con letra proporcional alineada con espacios da posiciones aproximadas (se avisa).

![Revisión de importación (PDF)](capturas/importar-pdf.jpg)

![Revisión de importación (foto con OCR)](capturas/importar-foto.jpg)

Pendiente de esta fase: editor de partituras en pentagrama («crear partituras»). Las partituras se usan hoy como PDF o imagen en el atril.

**9. Reproductor de ensayos (fase 5, pendiente)** — línea de tiempo con forma de onda y secciones de colores; transporte (reproducir, pausa, ±5 s, loop A-B, repetir sección); velocidad 50–120 % sin cambiar tono; metrónomo y cuenta regresiva; afinador. Multitrack: una tira por pista con volumen, silencio, solo y paneo; "Mi mezcla" guardada por usuario.

Teléfono (inicio, biblioteca, canción):

![Teléfono](capturas/telefono.jpg)

---

## 10. Plan de desarrollo por etapas

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Diseño visual, arquitectura, cuentas, iglesias, usuarios, roles y permisos | **Listo** |
| 2 | Biblioteca, canciones, arreglos, archivos, buscador | **Listo** (almacenamiento local) |
| — | Conexión a Supabase: Auth por correo, sincronización, Storage | Esquema SQL listo y probado; falta crear el proyecto Supabase |
| 3 | Lector PDF, anotaciones, Music Stand, pedales | **Listo** |
| 4 | Editor de letras y acordes, transposición, cifrados, importador inteligente | **Listo** (falta editor de partituras en pentagrama) |
| 5 | Reproductor de ensayo, secciones, loop, velocidad, metrónomo, multipista | **Listo** (afinador, paneo y «Mi mezcla» sincronizada quedan para después, por decisión del usuario) |
| 6 | Calendario, servicios, repertorios, equipos, disponibilidad | Pendiente |
| 7 | Sincronización en vivo (Supabase Realtime), modo escenario, señales | Pendiente |
| 8 | Producción, multitracks, pantallas de proyección | Pendiente |
| 9 | IA (análisis de tono/BPM/estructura), estadísticas, transiciones | Pendiente |

Cada fase sigue: arquitectura → pantallas → tablas → implementación → pruebas → corrección → documentación.

---

## Qué falta para usarlo entre varios dispositivos

Hoy los datos viven en el dispositivo (IndexedDB). Las cuentas, invitaciones y permisos funcionan de verdad, pero entre personas que usan el **mismo** dispositivo (por ejemplo, un iPad del equipo). Para que cada músico entre desde su teléfono:

1. Crear un proyecto gratuito en [supabase.com](https://supabase.com).
2. En el SQL Editor, ejecutar `supabase/schema.sql` y luego `supabase/storage.sql`.
3. Pasar la URL del proyecto y la clave `anon` (es pública por diseño; la seguridad la dan las políticas RLS).
4. Se agrega el adaptador de sincronización (cola local de cambios → Supabase, con el mismo control de versiones).

La recuperación de contraseña por correo también llega con este paso (Supabase Auth). Mientras tanto se usan códigos de recuperación.

## Pruebas

```
npm install
npm test
```

- `tests/auth.test.mjs` — hash de contraseñas, sesiones, bloqueo, recuperación, perfil.
- `tests/tenancy.test.mjs` — iglesias, invitaciones, roles, último administrador, permisos configurables, multi-iglesia.
- `tests/library.test.mjs` — canciones, validaciones, arreglos, buscador, conflictos de versión, permisos, aislamiento, notificaciones, archivos.
- `tests/stand.test.mjs` — tinta (trazos, borrador, selección, historial), documentos (organizar, duplicar, imágenes), permisos y privacidad de anotaciones, aislamiento entre iglesias, borrado en cascada.
- `tests/schema.test.mjs` — ejecuta `supabase/schema.sql` en PostgreSQL (PGlite) y verifica RLS entre iglesias, códigos, roles, versiones y validaciones.
