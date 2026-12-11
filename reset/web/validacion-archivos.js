// reset/web/validacion-archivos.js - Validación y vista previa segura de archivos subidos
// Se carga como script clásico antes que app.js y también se usa desde Node
// (package.json no tiene "type", así que require() funciona). Sin dependencias.
// Reglas compartidas con el backend (src/main/reset/trabajos.ts):
//   - tipo por firma de bytes, nunca por el nombre ni el MIME declarado;
//   - un texto solo cuenta como markdown si no empieza con '<' (HTML/SVG llevan script);
//   - límites por tipo: imagen 3 MB, pdf 5 MB, markdown 256 KB.
(function (global) {
  'use strict';

  const LIMITE_IMAGEN = 3 * 1024 * 1024;
  const LIMITE_PDF = 5 * 1024 * 1024;
  const LIMITE_MARKDOWN = 256 * 1024;
  const MAX_ARCHIVOS = 5;
  const MAX_RECURSOS = 6; // Debe coincidir con MAX_RECURSOS del contrato.
  const EXT_ACEPTADAS = ['.jpg', '.jpeg', '.png', '.webp', '.md', '.pdf'];

  function bytesDe(entrada) {
    if (entrada == null) return new Uint8Array(0);
    if (typeof entrada === 'string') return new TextEncoder().encode(entrada);
    if (entrada instanceof Uint8Array) return entrada;
    if (entrada instanceof ArrayBuffer) return new Uint8Array(entrada);
    if (ArrayBuffer.isView(entrada)) return new Uint8Array(entrada.buffer, entrada.byteOffset, entrada.byteLength);
    return new Uint8Array(0);
  }

  /** 'imagen' | 'pdf' | 'markdown' | null, solo por los primeros bytes. */
  function detectarTipo(entrada) {
    const b = bytesDe(entrada);
    if (b.length === 0) return null;
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'imagen';
    if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
      && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'imagen';
    if (b.length >= 12 && String.fromCharCode(b[0], b[1], b[2], b[3]) === 'RIFF'
      && String.fromCharCode(b[8], b[9], b[10], b[11]) === 'WEBP') return 'imagen';
    if (b.length >= 5 && String.fromCharCode(b[0], b[1], b[2], b[3], b[4]) === '%PDF-') return 'pdf';
    // Texto: sin NUL y con pocos caracteres de control. Un texto que empieza con '<'
    // (HTML, SVG, XML) no se acepta: podría llevar script aunque se sirva como texto.
    let control = 0;
    const muestra = Math.min(b.length, 4096);
    for (let i = 0; i < muestra; i++) {
      const c = b[i];
      if (c === 0) return null;
      if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) control++;
    }
    if (control / muestra > 0.05) return null;
    let inicio = 0;
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) inicio = 3; // BOM utf-8
    while (inicio < b.length && (b[inicio] === 0x20 || b[inicio] === 0x09 || b[inicio] === 0x0a || b[inicio] === 0x0d)) inicio++;
    if (inicio < b.length && b[inicio] === 0x3c) return null; // '<'
    return 'markdown';
  }

  function limiteDe(tipo) {
    if (tipo === 'imagen') return LIMITE_IMAGEN;
    if (tipo === 'pdf') return LIMITE_PDF;
    if (tipo === 'markdown') return LIMITE_MARKDOWN;
    return 0;
  }

  /** Nombre de display: sin carpetas, sin controles, ≤ 100 caracteres. */
  function sanearNombre(nombre) {
    const base = String(nombre ?? '').split(/[\\/]/).pop() ?? '';
    return base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);
  }

  /** { nombre, datos, tamano } → { ok, tipo, error? } con codigo y mensaje. */
  function validarArchivo(entrada) {
    const nombre = sanearNombre(entrada && entrada.nombre);
    const datos = bytesDe(entrada && entrada.datos);
    const tamano = entrada && typeof entrada.tamano === 'number' ? entrada.tamano : datos.length;
    if (!nombre) return { ok: false, error: { codigo: 'NOMBRE_INVALIDO', mensaje: 'El archivo no tiene un nombre válido' } };
    const tipo = detectarTipo(datos);
    if (!tipo) return { ok: false, error: { codigo: 'TIPO_NO_PERMITIDO', mensaje: 'Solo se aceptan imágenes jpg, png, webp y documentos md o pdf' } };
    if (tamano > limiteDe(tipo)) {
      const max = limiteDe(tipo);
      return {
        ok: false,
        tipo,
        error: {
          codigo: 'ARCHIVO_DEMASIADO_GRANDE',
          mensaje: tipo === 'imagen' ? `La imagen supera ${formatearBytes(max)}`
            : tipo === 'pdf' ? `El pdf supera ${formatearBytes(max)}`
              : `El markdown supera ${formatearBytes(max)}`
        }
      };
    }
    return { ok: true, tipo, nombre, tamano };
  }

  function formatearBytes(n) {
    const v = Number(n) || 0;
    if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
    if (v >= 1024) return `${Math.round(v / 1024)} KB`;
    return `${v} B`;
  }

  function escaparHtml(valor) {
    return String(valor ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function urlSegura(url) {
    const u = String(url ?? '').trim();
    if (!/^https?:\/\/[^\s<>"']+$/i.test(u)) return null;
    return escaparHtml(u);
  }

  // Renderizador mínimo: TODO se escapa primero y después solo se generan las
  // etiquetas propias (títulos,strong,em,code,pre,ul,ol,li,blockquote,hr,a,p,br).
  function renderMarkdownSeguro(texto) {
    const fuente = escaparHtml(String(texto ?? '').replace(/\r\n?/g, '\n'));
    const lineas = fuente.split('\n');
    const salida = [];
    let i = 0;
    const enLinea = (s) => inline(s);

    function inline(s) {
      let t = s;
      t = t.replace(/`([^`]+)`/g, (_m, c) => `<code>${c}</code>`);
      t = t.replace(/\*\*([^*]+)\*\*/g, (_m, c) => `<strong>${c}</strong>`);
      t = t.replace(/(^|[\s(])\*([^*\n]+)\*/g, (_m, p, c) => `${p}<em>${c}</em>`);
      t = t.replace(/(^|[\s(])_([^_\n]+)_/g, (_m, p, c) => `${p}<em>${c}</em>`);
      t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, url) => {
        const segura = urlSegura(decodeEntities(url));
        return segura ? `<a href="${segura}" target="_blank" rel="noopener noreferrer">${txt}</a>` : `${txt} (${url})`;
      });
      return t;
    }

    function decodeEntities(s) {
      return String(s)
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
    }

    while (i < lineas.length) {
      const linea = lineas[i];
      if (/^```/.test(linea.trim())) {
        const bloque = [];
        i++;
        while (i < lineas.length && !/^```/.test(lineas[i].trim())) { bloque.push(lineas[i]); i++; }
        i++; // cierra el ```
        salida.push(`<pre class="md-code"><code>${bloque.join('\n')}</code></pre>`);
        continue;
      }
      const titulo = /^(#{1,6})\s+(.*)$/.exec(linea);
      if (titulo) { salida.push(`<h4 class="md-titulo">${enLinea(titulo[2])}</h4>`); i++; continue; }
      if (/^\s*(---|\*\*\*|___)\s*$/.test(linea)) { salida.push('<hr class="md-regla">'); i++; continue; }
      if (/^\s*&gt;\s?/.test(linea)) {
        const cita = [];
        while (i < lineas.length && /^\s*&gt;\s?/.test(lineas[i])) { cita.push(enLinea(lineas[i].replace(/^\s*&gt;\s?/, ''))); i++; }
        salida.push(`<blockquote class="md-cita">${cita.join('<br>')}</blockquote>`);
        continue;
      }
      if (/^\s*[-*+]\s+/.test(linea)) {
        const items = [];
        while (i < lineas.length && /^\s*[-*+]\s+/.test(lineas[i])) { items.push(`<li>${enLinea(lineas[i].replace(/^\s*[-*+]\s+/, ''))}</li>`); i++; }
        salida.push(`<ul class="md-lista">${items.join('')}</ul>`);
        continue;
      }
      if (/^\s*\d+\.\s+/.test(linea)) {
        const items = [];
        while (i < lineas.length && /^\s*\d+\.\s+/.test(lineas[i])) { items.push(`<li>${enLinea(lineas[i].replace(/^\s*\d+\.\s+/, ''))}</li>`); i++; }
        salida.push(`<ol class="md-lista">${items.join('')}</ol>`);
        continue;
      }
      if (linea.trim() === '') { i++; continue; }
      const parrafo = [];
      while (i < lineas.length && lineas[i].trim() !== '' && !/^(#{1,6}\s|```|\s*[-*+]\s|\s*\d+\.\s|\s*&gt;|\s*(---|\*\*\*|___)\s*$)/.test(lineas[i])) {
        parrafo.push(lineas[i]);
        i++;
      }
      salida.push(`<p class="md-parrafo">${parrafo.map(enLinea).join('<br>')}</p>`);
    }
    return salida.join('\n');
  }

  const api = {
    LIMITE_IMAGEN, LIMITE_PDF, LIMITE_MARKDOWN, MAX_ARCHIVOS, MAX_RECURSOS, EXT_ACEPTADAS,
    bytesDe, detectarTipo, limiteDe, sanearNombre, validarArchivo,
    formatearBytes, escaparHtml, renderMarkdownSeguro
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ValidarArchivos = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);