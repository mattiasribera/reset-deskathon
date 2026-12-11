import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const carpetaPanel = import.meta.dirname;
const origen = join(carpetaPanel, '..', 'reset', 'web');
const destino = join(carpetaPanel, 'web');
const manifest = JSON.parse(readFileSync(join(carpetaPanel, 'panel.json'), 'utf8'));
const apiBase = `https://${manifest.network[0]}`;
// The org chart (reset/web/flujo.js) is built from the 23 identities. The panel
// never loads them over the network: the file goes into the package and its
// content is injected as window.RESET_ORGANIZACION.
const rutaOrganizacion = join(carpetaPanel, '..', 'reset', 'agentes', 'organizacion.json');
const organizacion = JSON.parse(readFileSync(rutaOrganizacion, 'utf8'));

function reemplazar(texto, original, reemplazo, nombre) {
  if (!texto.includes(original)) {
    throw new Error(`Cambió reset/web/${nombre}. Revisa la adaptación del panel antes de empaquetar.`);
  }
  return texto.replace(original, () => reemplazo);
}

// Deska sirve su SDK en /__deska/sdk.js; sin él no existe window.deska.
// Va como script clásico, antes de flujo.js y app.js.
const indexConSdk = reemplazar(
  readFileSync(join(origen, 'index.html'), 'utf8'),
  '</title>',
  '</title>\n  <script src="/__deska/sdk.js"></script>',
  'index.html',
);

// El iframe de Deska requiere un clic para abrir la página pública de resultados.
const index = reemplazar(
  indexConSdk,
  '<p id="mensaje-estado" aria-live="polite">Pedido recibido; asignando el equipo</p>',
  `<p id="mensaje-estado" aria-live="polite">Pedido recibido; asignando el equipo</p>
          <button id="abrir-resultados" class="btn btn-primary" type="button" hidden>Ver resultados</button>`,
  'index.html',
);
const app = reemplazar(
  readFileSync(join(origen, 'app.js'), 'utf8'),
  'window.location.assign(urlPaqueteActual());',
  `const mensajes = {
      listo: 'Tu campaña está lista.',
      error: 'No se pudo completar la campaña.',
      cancelado: 'La campaña fue cancelada.',
    };
    $('progreso').querySelector('h2').textContent = 'Tu campaña';
    $('estado-general').querySelector('.spinner').hidden = true;
    $('mensaje-estado').textContent = detalle.error?.mensaje || detalle.resultado?.resumen || mensajes[detalle.estado];

    const boton = $('abrir-resultados');
    if (detalle.resultado?.url) {
      boton.onclick = () => abrirEnlace(urlPaqueteActual());
      boton.hidden = false;
    }`,
  'app.js',
);

cpSync(origen, destino, {
  recursive: true,
  filter: ruta => ruta !== join(origen, 'dev'),
});
cpSync(join(origen, '..', 'recursos-demo'), join(destino, 'recursos'), { recursive: true });
cpSync(rutaOrganizacion, join(destino, 'organizacion.json'));
writeFileSync(join(destino, 'index.html'), index);
writeFileSync(
  join(destino, 'app.js'),
  `window.RESET_API_BASE = ${JSON.stringify(apiBase)};\nwindow.RESET_ORGANIZACION = ${JSON.stringify(organizacion)};\n\n${app}\nwindow.deska?.ready?.();\n`,
);

console.log(`Panel preparado en ${carpetaPanel}`);
