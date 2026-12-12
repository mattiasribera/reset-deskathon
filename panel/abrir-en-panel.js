// Panel-only helper: pages from the Reset host (window.RESET_API_BASE) open
// embedded inside the panel with deska.embed.attach (manifest "embeds").
// Any other host, or a refused embed, opens in the browser with deska.openUrl.
// app.js and flujo.js call window.RESET_ABRIR_ENLACE when it exists.
(function () {
  let vista = null;
  let urlActual = '';

  const $ = (id) => document.getElementById(id);

  function hostReset() {
    try {
      return new URL(window.RESET_API_BASE).hostname;
    } catch {
      return '';
    }
  }

  function abrirFuera(url) {
    if (window.deska && typeof window.deska.openUrl === 'function') window.deska.openUrl(url);
    else window.open(url, '_blank', 'noopener');
  }

  function cerrar() {
    if (vista) {
      try { vista.remove(); } catch { /* the embed is already gone */ }
      vista = null;
    }
    urlActual = '';
    const seccion = $('resultado-panel');
    if (seccion) seccion.hidden = true;
  }

  async function abrir(url) {
    let destino;
    try {
      destino = new URL(url);
    } catch {
      return;
    }
    const marco = $('resultado-embebido');
    const seccion = $('resultado-panel');
    const embed = window.deska && window.deska.embed;
    if (destino.hostname !== hostReset() || !marco || !seccion || !embed || typeof embed.attach !== 'function') {
      abrirFuera(destino.href);
      return;
    }
    cerrar();
    seccion.hidden = false;
    try {
      vista = await embed.attach(marco, destino.href);
      urlActual = destino.href;
      if (typeof seccion.scrollIntoView === 'function') seccion.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch {
      seccion.hidden = true;
      abrirFuera(destino.href);
    }
  }

  function conectarBotones() {
    $('resultado-cerrar')?.addEventListener('click', cerrar);
    $('resultado-navegador')?.addEventListener('click', () => {
      if (urlActual) abrirFuera(urlActual);
    });
  }

  window.RESET_ABRIR_ENLACE = abrir;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', conectarBotones);
  else conectarBotones();
})();
