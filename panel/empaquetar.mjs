import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const carpetaPanel = import.meta.dirname;
const origen = join(carpetaPanel, '..', 'reset', 'web');
const destino = join(carpetaPanel, 'web');
const manifest = JSON.parse(readFileSync(join(carpetaPanel, 'panel.json'), 'utf8'));
const apiBase = `https://${manifest.network[0]}`;

function reemplazar(texto, original, reemplazo, nombre) {
  if (!texto.includes(original)) {
    throw new Error(`Cambió reset/web/${nombre}. Revisa la adaptación del panel antes de empaquetar.`);
  }
  return texto.replace(original, () => reemplazo);
}

// El iframe de Deska requiere un clic para abrir la página pública de resultados.
const index = reemplazar(
  readFileSync(join(origen, 'index.html'), 'utf8'),
  '<p id="mensaje-estado">Iniciando...</p>',
  `<p id="mensaje-estado">Iniciando...</p>
        <button id="abrir-resultados" class="btn btn-primary" type="button" hidden>Ver resultados</button>`,
  'index.html',
);
const app = reemplazar(
  readFileSync(join(origen, 'app.js'), 'utf8'),
  'window.location.href = `${API_BASE}/resultados/${trabajoId}/`;',
  `const mensajes = {
      listo: 'Tu campaña está lista.',
      error: 'No se pudo completar la campaña.',
      cancelado: 'La campaña fue cancelada.',
    };
    $('progreso').querySelector('h2').textContent = 'Tu campaña';
    $('estado-general').querySelector('.spinner').hidden = true;
    $('mensaje-estado').textContent = data.error?.mensaje || data.resultado?.resumen || mensajes[data.estado];

    const boton = $('abrir-resultados');
    if (data.resultado?.url) {
      boton.onclick = () => abrirEnlace(\`\${API_BASE}/resultados/\${trabajoId}/\`);
      boton.hidden = false;
    }`,
  'app.js',
);

cpSync(origen, destino, {
  recursive: true,
  filter: ruta => ruta !== join(origen, 'dev'),
});
cpSync(join(origen, '..', 'recursos-demo'), join(destino, 'recursos'), { recursive: true });
writeFileSync(join(destino, 'index.html'), index);
writeFileSync(join(destino, 'app.js'), `window.RESET_API_BASE = ${JSON.stringify(apiBase)};\n\n${app}\nwindow.deska?.ready?.();\n`);

console.log(`Panel preparado en ${carpetaPanel}`);
