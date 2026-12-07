# Magnificat

App web instalable (PWA) para preparar los cantos de cada Misa con *Liturgia y Canción*,
*Flor y Canto, 4ª edición* y *Responde y Aclama*.

Con Firebase configurado, tus selecciones se sincronizan entre tus dispositivos al entrar con la misma cuenta (Biblioteca → Cuenta y sincronización). Sin Firebase, todo se guarda solo en el dispositivo. Los PDF de los libros no se suben a
ningún lado: cada quien carga su propia copia en su teléfono o tableta.

## Publicar en GitHub Pages

1. Crea un repositorio nuevo en GitHub (por ejemplo `magnificat`).
2. Sube **todos** los archivos de esta carpeta a la raíz del repositorio
   (`index.html`, `shim.js`, `sw.js`, `manifest.json` y los íconos `.png`).
3. En el repositorio: **Settings → Pages → Build and deployment**:
   - Source: **Deploy from a branch**
   - Branch: **main** y carpeta **/ (root)** → **Save**
4. En uno o dos minutos la app queda en
   `https://TU-USUARIO.github.io/magnificat/`

## Instalar en el teléfono o la tableta

- **Android (Chrome):** abre el enlace → menú ⋮ → **Instalar app**.
- **iPhone / iPad (Safari):** abre el enlace → Compartir → **Agregar a pantalla de inicio**.

Se abre como app, a pantalla completa, con su propio ícono.

## Primer uso en cada dispositivo

1. **Libros y partituras** → sube *Liturgia y Canción* (separa todas las celebraciones del año).
2. Carga *Flor y Canto* y *Responde y Aclama* para ver las partituras.
3. Para pasar tus selecciones a otro dispositivo usa **Respaldo → Descargar / Importar**.

## Actualizar

Reemplaza los archivos en el repositorio. Si cambias `sw.js`, sube también el número de
`CACHE` (por ejemplo `magnificat-v2`) para que los dispositivos tomen la versión nueva.

## Sincronización con Firebase

1. Pega los datos de tu proyecto en `firebase-config.js`.
2. Firestore → Reglas: agrega el bloque de `reglas-firestore.txt`.
3. Authentication → Método de acceso: activa Correo/contraseña (y Google si quieres).
4. Authentication → Configuración → Dominios autorizados: agrega `josejohan1.github.io`.
5. Si tu clave de API tiene restricciones de sitios web, agrega `https://josejohan1.github.io/*`.
