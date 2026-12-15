# Music Atril

Plataforma para iglesias y equipos de alabanza: biblioteca musical, arreglos, atril digital, ensayos, servicios y modo en vivo. Funciona en iPhone, iPad, Android y computadora como app web instalable, también sin internet.

![Inicio](docs/capturas/inicio.jpg)

## Qué funciona hoy (fases 1 y 2)

- **Cuentas:** registro, inicio de sesión, contraseñas con PBKDF2, códigos de recuperación, cambio de contraseña, perfil con foto, instrumentos y preferencias.
- **Varias iglesias:** cada iglesia tiene su propio espacio; un usuario puede pertenecer a varias y cambiar entre ellas.
- **Roles y permisos:** Administrador, Director musical, Líder de alabanza, Músico, Vocalista, Audio, Proyección e Invitado, con matriz de permisos editable por iglesia.
- **Equipo:** invitaciones por código con rol, usos y vencimiento; asignar roles e instrumentos; quitar integrantes.
- **Biblioteca:** canciones con todos sus datos, varios arreglos por canción (tono, BPM, compás, estructura y notas propios), letra, notas del director, archivos PDF/MIDI/MusicXML/audio/video/imagen validados por su contenido real.
- **Buscador:** por nombre, autor, tonalidad, BPM, categoría y etiquetas.
- **Actividad y notificaciones** cuando cambia una canción o su tonalidad.
- **Modo oscuro y claro**, diseño para teléfono, tableta y computadora.

Lo que viene (atril con PDF y anotaciones, editor de acordes y transposición, reproductor de ensayo, servicios, modo en vivo, producción, IA) está en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md).

## Abrirla

Es estática, sin compilación. En GitHub: **Settings → Pages → Branch `main` / root**. Queda en `https://18-afk.github.io/Music_Atril/`.

Local: `npx http-server -c-1 .` y abrir `http://localhost:8080`.

## Datos

Por ahora los datos se guardan en el dispositivo (IndexedDB). Para compartir entre dispositivos se conecta Supabase con `supabase/schema.sql` (ver documentación).

## Pruebas

```
npm install
npm test
```

Al cambiar archivos de la app, sube `CACHE` en `sw.js` para que los dispositivos reciban la versión nueva.
