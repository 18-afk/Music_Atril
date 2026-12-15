# Music Atril — Arquitectura y plan

Plataforma para iglesias y equipos de alabanza: biblioteca musical, atril digital, ensayos, servicios, equipos, modo en vivo y producción.
Este documento cubre los 10 entregables de la primera tarea y el estado real de cada parte.

> **Estado:** Fases 1 y 2 funcionando (cuentas, iglesias, roles, permisos, biblioteca, arreglos, archivos). 34 pruebas automáticas pasando.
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
  ui/                    dom.js (plantillas seguras, diálogos), icons.js (Lucide), brand.js
  views/                 auth, welcome, home, library, song, team, settings
supabase/
  schema.sql             Tablas, RLS, funciones, triggers (idempotente)
  storage.sql            Bucket privado "library" y sus políticas
tests/                   node --test: cuentas, iglesias/permisos, biblioteca, esquema SQL (PGlite)
docs/                    Este documento y capturas
```

Módulos futuros entran como carpetas hermanas de `library/`: `stand/`, `chords/`, `rehearsal/`, `planning/`, `live/`, `production/`, `projection/`.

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
- **Tablas planeadas** (fases 3–9): `annotations` (por usuario, por página, trazos vectoriales), `chord_charts` (estructura musical: secciones → líneas → acordes con posición), `services`, `service_items`, `assignments`, `availability`, `rehearsals`, `recordings`, `markers`, `mixes` (mezcla por usuario y canción), `live_sessions`, `transitions`.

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

**7. Music Stand (fase 3, pendiente)** — pantalla completa sin barras; página actual a todo lo alto; en horizontal, dos páginas. Toques en tercios izquierdo/derecho para pasar página, pedal Bluetooth y teclado. Barra inferior que aparece al tocar el centro: lista del repertorio, tono, BPM, herramientas de anotación (lápiz, resaltador, texto, borrador, selección, deshacer/rehacer, color, grosor) y capa "personal / compartida". Render de PDF con PDF.js en canvas; anotaciones como trazos vectoriales en una capa SVG por página (no se modifica el PDF).

**8. Editor de canciones (fase 4, pendiente)** — formato tipo ChordPro como estructura real: secciones (Intro, Verso, Coro, Puente…) → líneas → acordes anclados a una posición del texto. Acordes analizados (raíz, calidad, extensiones, bajo) para transponer (D–A–Bm–G → E–B–C♯m–A), elegir sostenidos o bemoles y mostrar cifrado americano, latino o numérico. Vista de edición a la izquierda y vista previa a la derecha; en teléfono, pestañas.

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
| 3 | Lector PDF, anotaciones, Music Stand, pedales | Siguiente |
| 4 | Editor de letras y acordes, transposición, cifrados | Pendiente |
| 5 | Reproductor, metrónomo, afinador, multitrack, mezclas | Pendiente |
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
- `tests/schema.test.mjs` — ejecuta `supabase/schema.sql` en PostgreSQL (PGlite) y verifica RLS entre iglesias, códigos, roles, versiones y validaciones.
