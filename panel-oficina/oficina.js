(function () {
  'use strict';

  const OFICINA = 'https://deska.stupdsscz.com/';
  const estado = document.getElementById('estado');
  const marco = document.getElementById('oficina');
  const deska = globalThis.deska;
  let vista = null;

  function avisar(texto) {
    estado.textContent = texto;
    estado.hidden = !texto;
  }

  function explicar(error) {
    const motivo = String((error && (error.code || error.message)) || '');
    if (motivo.includes('permission_denied')) {
      return 'Deska no permite mostrar la oficina. Revisa que el panel tenga los sitios de "embeds" aprobados.';
    }
    return 'No se pudo mostrar la oficina. Usa "Recargar" o ábrela en el navegador.';
  }

  async function mostrar() {
    if (!deska || !deska.embed) {
      avisar('Este panel funciona dentro de Deska. Fuera de Deska, abre ' + OFICINA);
      return;
    }
    avisar('Conectando con la oficina…');
    try {
      vista = await deska.embed.attach(marco, OFICINA);
      avisar('');
    } catch (error) {
      vista = null;
      avisar(explicar(error));
    }
  }

  async function recargar() {
    if (vista) {
      await Promise.resolve(vista.remove()).catch(() => {});
      vista = null;
    }
    await mostrar();
  }

  document.getElementById('recargar').addEventListener('click', () => { recargar(); });
  document.getElementById('abrir').addEventListener('click', () => {
    if (deska && typeof deska.openUrl === 'function') deska.openUrl(OFICINA);
  });

  if (deska) deska.ready();
  mostrar();
})();
