// Country table for cash-on-delivery order forms. One row per country: the
// landing renders the address fields from it and the order endpoint validates
// against it, so adding a country means adding one entry here.

/** @typedef {{ campo: string, etiqueta: string, requerido: boolean }} Campo */
/** @typedef {{ codigo: string, prefijo: string, digitos: number, campos: Campo[], generica: Record<string, string> }} Pais */

/** @type {Record<string, Pais>} */
export const PAISES = {
  MX: {
    codigo: 'MX',
    prefijo: '52',
    digitos: 10,
    campos: [
      { campo: 'calle', etiqueta: 'Calle y número', requerido: true },
      { campo: 'colonia', etiqueta: 'Colonia', requerido: true },
      { campo: 'municipio', etiqueta: 'Municipio o alcaldía', requerido: true },
      { campo: 'estado', etiqueta: 'Estado', requerido: true },
      { campo: 'codigo_postal', etiqueta: 'Código postal', requerido: true }
    ],
    // Country field -> generic sheet column.
    generica: { calle: 'direccion', colonia: 'zona', municipio: 'ciudad', estado: 'region', codigo_postal: 'codigo_postal' }
  },
  BO: {
    codigo: 'BO',
    prefijo: '591',
    digitos: 8,
    campos: [
      { campo: 'direccion', etiqueta: 'Dirección', requerido: true },
      { campo: 'zona', etiqueta: 'Zona o barrio', requerido: true },
      { campo: 'ciudad', etiqueta: 'Ciudad', requerido: true },
      { campo: 'departamento', etiqueta: 'Departamento', requerido: true }
    ],
    generica: { direccion: 'direccion', zona: 'zona', ciudad: 'ciudad', departamento: 'region' }
  }
};

/** Sheet header: the same columns for every country. */
export const columnasPedido = ['Fecha', 'Pedido', 'Producto', 'Cantidad', 'Precio unitario', 'Total', 'Moneda', 'Nombre',
  'WhatsApp', 'Correo', 'Dirección', 'Zona', 'Ciudad', 'Región', 'Código postal', 'País', 'Nota', 'Landing', 'Estado'];

/** @param {string} codigo ISO 3166-1 alpha-2, any case. @returns {Pais | null} */
export function paisDe(codigo) {
  const c = typeof codigo === 'string' ? codigo.trim().toUpperCase() : '';
  return Object.hasOwn(PAISES, c) ? PAISES[c] : null;
}

/**
 * Accepts the national number or the number with the country prefix (with or
 * without "+"), ignoring spaces and punctuation.
 * @returns {{ ok: true, e164: string } | { ok: false, mensaje: string }}
 */
export function validarTelefono(codigo, texto) {
  const pais = paisDe(codigo);
  if (!pais) return { ok: false, mensaje: 'País no disponible para pedidos' };
  let digitos = String(texto ?? '').replace(/\D/g, '');
  if (digitos.length === pais.prefijo.length + pais.digitos && digitos.startsWith(pais.prefijo)) {
    digitos = digitos.slice(pais.prefijo.length);
  }
  if (digitos.length !== pais.digitos) {
    return { ok: false, mensaje: `El WhatsApp debe tener ${pais.digitos} dígitos (+${pais.prefijo})` };
  }
  return { ok: true, e164: `+${pais.prefijo}${digitos}` };
}

/**
 * Maps a country's address fields to the generic sheet columns.
 * @returns {{ direccion: string, zona: string, ciudad: string, region: string, codigo_postal: string }}
 */
export function direccionGenerica(codigo, valores) {
  const salida = { direccion: '', zona: '', ciudad: '', region: '', codigo_postal: '' };
  const pais = paisDe(codigo);
  if (!pais) return salida;
  for (const [campo, columna] of Object.entries(pais.generica)) {
    const v = valores?.[campo];
    salida[columna] = typeof v === 'string' ? v.trim() : '';
  }
  return salida;
}
