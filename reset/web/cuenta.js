// Optional login and the Google Sheets connection on reset web.
// Talks to /api/auth/* and /api/mis-trabajos (src/main/reset/auth.ts). When the
// server has login off, every control stays hidden and the page works as before.
// The views are pure functions (tested in cuenta.test.mjs); styling lives in
// estilos.css under .cuenta and .conexion-google.
(function () {
  'use strict';

  var VOLVER = '/app/';
  var RE_HOJA = /^https:\/\/docs\.google\.com\/spreadsheets\//;
  var RE_RESULTADO = /^\/resultados\/[a-z0-9_]+\/$/;

  function esc(texto) {
    return String(texto == null ? '' : texto).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function urlIniciar(proveedor, params) {
    var q = new URLSearchParams(params);
    q.set('volver', VOLVER);
    return '/api/auth/' + proveedor + '/iniciar?' + q.toString();
  }

  function vistaCuenta(estado, trabajos) {
    if (!estado || (!estado.google && !estado.github)) return '';
    if (!estado.usuario) {
      var botones = '';
      if (estado.google) botones += '<a class="cuenta-entrar" href="' + esc(urlIniciar('google', { proposito: 'login' })) + '">Entrar con Google</a>';
      if (estado.github) botones += '<a class="cuenta-entrar" href="' + esc(urlIniciar('github', { proposito: 'login' })) + '">Entrar con GitHub</a>';
      return '<div class="cuenta-anonima">' + botones + '</div>';
    }
    var lista = (trabajos || []).filter(function (t) { return t && RE_RESULTADO.test(t.url); }).map(function (t) {
      return '<li><a href="' + esc(t.url) + '">' + esc(t.id) + '</a></li>';
    }).join('');
    return '<div class="cuenta-usuario">' +
      '<span class="cuenta-nombre">' + esc(estado.usuario.nombre || estado.usuario.email) + '</span>' +
      '<button type="button" data-accion="salir">Salir</button>' +
      '<details class="cuenta-trabajos"><summary>Mis campañas</summary>' +
      (lista ? '<ul>' + lista + '</ul>' : '<p>Todavía no tienes campañas.</p>') +
      '</details></div>';
  }

  function vistaConexion(estado, negocio, empresa) {
    if (!estado || !estado.google) return '';
    var nombre = String(negocio || '').trim();
    if (!nombre) return '';
    if (estado.usuario && estado.conectado && estado.hoja) {
      var enlace = RE_HOJA.test(estado.hoja)
        ? '<a href="' + esc(estado.hoja) + '" target="_blank" rel="noopener">Ver hoja de pedidos</a>'
        : '';
      return '<div class="conexion-activa"><span>Los pedidos de tu landing llegan a tu Google Sheets.</span>' + enlace +
        '<button type="button" data-accion="desconectar">Desconectar</button></div>';
    }
    var params = { proposito: 'sheets', negocio: nombre };
    if (empresa) params.empresa = empresa;
    return '<div class="conexion-pendiente"><p>Recibe los pedidos de tu landing en una hoja de Google Sheets de tu cuenta.</p>' +
      '<a class="conexion-boton" href="' + esc(urlIniciar('google', params)) + '">Conectar con Google</a></div>';
  }

  // ── Wiring (browser only) ────────────────────────────────────────────────
  function iniciar(document, fetch) {
    var cuenta = document.getElementById('cuenta');
    var conexion = document.getElementById('conexion-google');
    var nombre = document.getElementById('nombre');
    var empresa = document.getElementById('empresa_id');
    if (!cuenta && !conexion) return;
    var espera = null;

    function pedirJson(url, opciones) {
      return fetch(url, Object.assign({ credentials: 'same-origin' }, opciones || {})).then(function (r) {
        return r.ok ? r.json() : null;
      }).catch(function () { return null; });
    }

    function refrescar() {
      var negocio = nombre ? nombre.value : '';
      var emp = empresa ? empresa.value.trim() : '';
      var q = new URLSearchParams({ negocio: negocio.trim() });
      if (emp) q.set('empresa', emp);
      pedirJson('/api/auth/estado?' + q.toString()).then(function (estado) {
        if (!estado) return;
        var trabajos = estado.usuario ? pedirJson('/api/mis-trabajos') : Promise.resolve(null);
        trabajos.then(function (t) {
          if (cuenta) cuenta.innerHTML = vistaCuenta(estado, t && t.trabajos);
          if (conexion) conexion.innerHTML = vistaConexion(estado, negocio, emp);
        });
      });
    }

    function alClic(evento) {
      var boton = evento.target && evento.target.closest ? evento.target.closest('[data-accion]') : null;
      if (!boton) return;
      var ruta = boton.getAttribute('data-accion') === 'salir' ? '/api/auth/salir' : '/api/auth/google/desconectar';
      boton.disabled = true;
      pedirJson(ruta, { method: 'POST' }).then(refrescar);
    }

    if (cuenta) cuenta.addEventListener('click', alClic);
    if (conexion) conexion.addEventListener('click', alClic);
    [nombre, empresa].forEach(function (campo) {
      if (!campo) return;
      campo.addEventListener('input', function () {
        clearTimeout(espera);
        espera = setTimeout(refrescar, 400);
      });
    });
    refrescar();
  }

  window.ResetCuenta = { vistaCuenta: vistaCuenta, vistaConexion: vistaConexion, iniciar: iniciar };
  if (typeof document !== 'undefined' && document && typeof fetch === 'function') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { iniciar(document, fetch); });
    } else {
      iniciar(document, fetch);
    }
  }
})();
