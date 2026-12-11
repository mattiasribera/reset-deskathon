function iniciarPanel({ aCentavos, aMonto, precioMinimoCentavos, calcularFinanzas, evaluar }) {
  function montoValido(valor, campo, minimo = 0) {
    if (!Number.isFinite(valor) || valor < minimo || !Number.isSafeInteger(aCentavos(valor))
      || Math.abs(valor * 100 - aCentavos(valor)) > 1e-6) {
      throw new Error(campo + ' debe ser un monto de al menos ' + minimo + ' con hasta dos decimales.');
    }
    return valor;
  }

  function calcularPrecio({ costo_unitario, otros_costos, margen_objetivo, tasa_comision, precio_competidor_mas_barato }) {
    montoValido(costo_unitario, 'costo_unitario', 0.01);
    montoValido(otros_costos, 'otros_costos');
    if (!(Number.isFinite(margen_objetivo) && margen_objetivo > 0 && margen_objetivo < 1)) {
      throw new Error('margen_objetivo debe ser una fracción mayor que 0 y menor que 1.');
    }
    if (!(Number.isFinite(tasa_comision) && tasa_comision >= 0 && tasa_comision < 1)) {
      throw new Error('tasa_comision debe ser una fracción entre 0 (inclusive) y 1.');
    }

    const costoCent = aCentavos(costo_unitario) + aCentavos(otros_costos);
    const minimoCent = precioMinimoCentavos(costoCent, margen_objetivo, tasa_comision);
    // Deja espacio para subir a la siguiente terminación en 9 en centavos seguros.
    if (!Number.isSafeInteger(costoCent) || (minimoCent !== null && !Number.isSafeInteger(minimoCent + 1000))) {
      throw new Error('El cálculo supera el rango de centavos que se puede representar con precisión.');
    }

    const pedido = {
      negocio: { moneda: 'XXX' },
      finanzas: {
        costo_unitario,
        otros_costos_unitarios: otros_costos,
        margen_objetivo,
        tasa_comision,
        presupuesto_marketing: 0
      }
    };
    const regla = calcularFinanzas(pedido);
    let elegido = regla;
    const avisos = [];
    if (precio_competidor_mas_barato !== undefined) {
      montoValido(precio_competidor_mas_barato, 'precio_competidor_mas_barato', 0.01);
      const referencia = { nombre: 'competidor más barato', precio: precio_competidor_mas_barato, moneda: 'XXX' };
      elegido = calcularFinanzas(pedido, { competidores: [referencia] }, { mercado: true });
    }
    if (elegido.precio_minimo === null) {
      return { viable: false, avisos: ['Con esa combinación de margen y comisión no hay un precio viable.'] };
    }
    if (precio_competidor_mas_barato !== undefined && elegido.origen_precio !== 'mercado') {
      avisos.push('Ningún precio terminado en 9 alcanza el mínimo y queda por debajo del competidor. Se aplica el precio por regla.');
    }
    return {
      precio_minimo: elegido.precio_minimo,
      precio_regla: regla.precio_propuesto,
      ...(elegido.origen_precio === 'mercado' ? { precio_mercado: elegido.precio_propuesto } : {}),
      precio_propuesto: elegido.precio_propuesto,
      origen_precio: elegido.origen_precio,
      contribucion_unitaria: elegido.contribucion_unitaria,
      margen_contribucion: elegido.margen_contribucion,
      viable: elegido.viable,
      avisos
    };
  }

  function puntoDeEquilibrio({ precio, costo_variable, presupuesto_marketing }) {
    const precioCent = aCentavos(montoValido(precio, 'precio', 0.01));
    const costoCent = aCentavos(montoValido(costo_variable, 'costo_variable'));
    const presupuestoCent = aCentavos(montoValido(presupuesto_marketing, 'presupuesto_marketing'));
    const { contribucion_unitaria } = evaluar(precioCent, costoCent, 0, 0);
    const contribucionCent = aCentavos(contribucion_unitaria);
    if (contribucionCent <= 0) {
      return { cpa_maximo: 0, avisos: ['La contribución por venta no es positiva. El presupuesto no se puede cubrir con estas ventas.'] };
    }
    return {
      cpa_maximo: aMonto(contribucionCent),
      ventas_para_cubrir_presupuesto: Math.ceil(presupuestoCent / contribucionCent),
      avisos: []
    };
  }

  const moneda = '(?:BOB|Bs\\.?|USD|EUR|MXN|ARS|CLP|COP|PEN|BRL|US\\$|R\\$|S/|\\$|€)';
  const monto = '([-−]?\\d+(?:(?:[.,]| (?=\\d{3}(?!\\d)))\\d+)*)';
  const importe = monto + '(?: *(?:[–—-]|a) *' + monto + ')?';
  const inicio = '(?<![\\p{L}\\p{N}.,−-])';
  const fin = '(?![\\p{L}\\p{N}%]|[.,]\\d| *%)';
  const prefijo = '(?:(?:precio(?: de)?|por solo|a solo) *:? *' + moneda + '?|' + moneda + ') *';
  const patronPrecio = new RegExp(
    inicio + prefijo + importe + fin + '|' + inicio + importe + ' *' + moneda + fin + '|^ *' + importe + ' *$',
    'gimu'
  );
  const formatoMonto = /^([-−]?)(\d{1,3}([., ])\d{3}(?:\3\d{3})*|\d+)(?:([.,])(\d{1,2}))?$/;

  function leerPrecio(texto) {
    const partes = formatoMonto.exec(texto);
    if (!partes || (partes[3] && partes[3] === partes[4])) return null;
    const [, signo, entero, , , decimales] = partes;
    const centavos = Number(entero.replace(/[., ]/g, '')) * 100 + Number((decimales ?? '').padEnd(2, '0'));
    if (!Number.isSafeInteger(centavos)) return null;
    return signo ? -centavos : centavos;
  }

  function validarCampana({ texto_anuncio, texto_landing, precio_aprobado }) {
    const aprobadoCent = aCentavos(montoValido(precio_aprobado, 'precio_aprobado', 0.01));
    const avisos = [];
    for (const [pieza, texto] of [['El anuncio', texto_anuncio], ['La landing', texto_landing]]) {
      if (typeof texto !== 'string' || texto.length > 4000) throw new Error(pieza + ' debe ser texto de hasta 4000 caracteres.');
      const normalizado = texto.replace(/[ \t\u00a0\u2007\u2009\u202f]+/g, ' ');
      const montos = [...normalizado.matchAll(patronPrecio)].flatMap((m) => m.slice(1).filter(Boolean));
      const distintos = [...new Set(montos.filter((m) => leerPrecio(m) !== aprobadoCent))];
      if (!montos.length) avisos.push(pieza + ' no muestra un precio identificable.');
      if (distintos.length) {
        const muestra = distintos.slice(0, 3).map((valor) => valor.slice(0, 32)).join(', ');
        avisos.push(pieza + ' muestra un precio distinto o ilegible (' + muestra + '). El precio aprobado es ' + precio_aprobado + '.');
      }
    }
    return { coincide: avisos.length === 0, avisos };
  }

  const acciones = new Map([
    ['calcular_precio', calcularPrecio],
    ['punto_de_equilibrio', puntoDeEquilibrio],
    ['validar_campana', validarCampana]
  ]);

  function ejecutar(accion, entrada) {
    try {
      const operacion = acciones.get(accion);
      if (!operacion) throw new Error('Acción desconocida.');
      if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) throw new Error('La entrada debe ser un objeto.');
      return operacion(entrada);
    } catch (error) {
      return { error: error.message };
    }
  }

  const deska = globalThis.deska;
  if (deska) {
    deska.on('agent.action', async ({ callId, action, input }) => {
      const resultado = ejecutar(action, input);
      await deska.agent.respond(callId, resultado).catch((error) => {
        console.warn('No se pudo responder a la acción de Deska.', error);
      });
    });
    deska.ready();
  }

  const formulario = document.getElementById('precio');
  const salida = document.getElementById('resultado');
  const dinero = new Intl.NumberFormat('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const porcentaje = new Intl.NumberFormat('es-BO', { style: 'percent', maximumFractionDigits: 2 });
  formulario.addEventListener('submit', (evento) => {
    evento.preventDefault();
    const leer = (nombre) => formulario.elements.namedItem(nombre).valueAsNumber;
    const competidor = formulario.elements.namedItem('precio_competidor_mas_barato');
    const resultado = ejecutar('calcular_precio', {
      costo_unitario: leer('costo_unitario'),
      otros_costos: leer('otros_costos'),
      margen_objetivo: leer('margen_objetivo') / 100,
      tasa_comision: leer('tasa_comision') / 100,
      ...(competidor.value === '' ? {} : { precio_competidor_mas_barato: competidor.valueAsNumber })
    });
    salida.replaceChildren();
    if (resultado.error) {
      salida.textContent = resultado.error;
      return;
    }
    if (resultado.precio_minimo !== undefined) {
      const lista = document.createElement('dl');
      for (const [etiqueta, valor] of [
        ['Precio mínimo', dinero.format(resultado.precio_minimo)],
        ['Precio por regla', dinero.format(resultado.precio_regla)],
        ['Precio de mercado', resultado.precio_mercado === undefined ? 'No disponible' : dinero.format(resultado.precio_mercado)],
        ['Precio propuesto', dinero.format(resultado.precio_propuesto)],
        ['Contribución por venta', dinero.format(resultado.contribucion_unitaria)],
        ['Margen de contribución', porcentaje.format(resultado.margen_contribucion)]
      ]) {
        const termino = document.createElement('dt');
        const detalle = document.createElement('dd');
        termino.textContent = etiqueta;
        detalle.textContent = valor;
        lista.append(termino, detalle);
      }
      salida.append(lista);
    }
    for (const aviso of resultado.avisos) {
      const parrafo = document.createElement('p');
      parrafo.textContent = aviso;
      salida.append(parrafo);
    }
  });
}
