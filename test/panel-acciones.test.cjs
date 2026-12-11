const assert = require('node:assert/strict');
const { mkdtemp, readFile, readdir, rmdir, unlink } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { after, before, test } = require('node:test');
const { runInNewContext } = require('node:vm');

const archivos = ['acciones.js', 'index.html', 'panel.json'];
const perfume = { costo_unitario: 60, otros_costos: 25, margen_objetivo: 0.4, tasa_comision: 0, precio_competidor_mas_barato: 190 };
let carpeta;
let codigo;

before(async () => {
  const { empaquetar } = await import('../panel-acciones/empaquetar.mjs');
  carpeta = await mkdtemp(join(tmpdir(), 'reset-panel-acciones-'));
  await empaquetar(carpeta);
  codigo = await readFile(join(carpeta, 'acciones.js'), 'utf8');
});

after(async () => {
  if (!carpeta) return;
  await Promise.all(archivos.map((archivo) => unlink(join(carpeta, archivo))));
  await rmdir(carpeta);
});

function nodo() {
  return {
    hijos: [],
    textContent: '',
    append(...hijos) { this.hijos.push(...hijos); },
    replaceChildren() { this.hijos = []; this.textContent = ''; }
  };
}

function cargarPanel({ conAgente = true, campos = {}, enviarRespuesta = () => {} } = {}) {
  let atender;
  let responder;
  let enviar;
  let listo = false;
  const salida = nodo();
  const avisosPuente = [];
  const form = {
    addEventListener(evento, callback) {
      assert.equal(evento, 'submit');
      enviar = callback;
    },
    elements: {
      namedItem(nombre) {
        const valor = campos[nombre];
        return { value: String(valor ?? ''), valueAsNumber: valor ?? NaN };
      }
    }
  };
  const contexto = {
    document: { getElementById: (id) => ({ precio: form, resultado: salida })[id], createElement: nodo },
    console: { warn(...args) { avisosPuente.push(args); } },
    get localStorage() { assert.fail('El panel usa almacenamiento local'); },
    fetch() { assert.fail('El panel intentó usar la red'); }
  };
  if (conAgente) {
    contexto.deska = {
      on(evento, callback) { assert.equal(evento, 'agent.action'); atender = callback; },
      ready() {
        assert.equal(typeof atender, 'function');
        listo = true;
      },
      agent: {
        async respond(id, resultado) {
          assert.equal(id, 'prueba');
          responder = structuredClone(resultado);
          await enviarRespuesta();
        }
      }
    };
  }
  runInNewContext(codigo, contexto);
  assert.equal(listo, conAgente);
  return {
    async llamar(action, input) {
      responder = undefined;
      await atender({ callId: 'prueba', action, input });
      assert.ok(responder);
      return responder;
    },
    avisosPuente,
    enviar,
    salida
  };
}

test('el paquete declara solo los permisos y recursos locales de las tres acciones', async () => {
  assert.deepEqual((await readdir(carpeta)).sort(), archivos);
  const manifest = JSON.parse(await readFile(join(carpeta, 'panel.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest).sort(), [
    'agent', 'author', 'contributes', 'description', 'id', 'name', 'permissions', 'schema', 'sdk', 'version'
  ]);
  assert.equal(manifest.id, 'reset-enterprise-acciones');
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.sdk, 8);
  assert.deepEqual(manifest.permissions, ['agent']);
  assert.equal(manifest.agent.summary, 'Calcula precios, punto de equilibrio y valida que una campaña muestre el precio aprobado. Sin internet.');
  assert.deepEqual(manifest.agent.actions.map(({ name }) => name), ['calcular_precio', 'punto_de_equilibrio', 'validar_campana']);
  assert.ok(manifest.agent.actions.every(({ kind, input, output }) => kind === 'read' && input.type === 'object' && output.type === 'object'));
  const html = await readFile(join(carpeta, manifest.contributes.panel.entry), 'utf8');
  assert.doesNotMatch(html, /\/__deska\/sdk\.js/);
  assert.deepEqual([...html.matchAll(/<script src="([^"]+)" defer>/g)].map((m) => m[1]), ['./acciones.js']);
});

test('espera la respuesta de Deska y sigue atendiendo acciones si el envío falla', async () => {
  const entrega = Promise.withResolvers();
  const error = new Error('El puente rechazó la respuesta');
  let intentos = 0;
  const panel = cargarPanel({
    enviarRespuesta() {
      intentos += 1;
      if (intentos === 1) return entrega.promise;
    }
  });
  let termino = false;
  const primera = panel.llamar('calcular_precio', perfume).then(() => { termino = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(termino, false);
  entrega.reject(error);
  await primera;
  assert.deepEqual(panel.avisosPuente, [['No se pudo responder a la acción de Deska.', error]]);
  assert.equal((await panel.llamar('calcular_precio', perfume)).precio_propuesto, 189);
});

test('calcula el caso del perfume y evalúa la contribución al precio propuesto', async () => {
  const panel = cargarPanel();
  assert.deepEqual(await panel.llamar('calcular_precio', perfume), {
    precio_minimo: 141.67,
    precio_regla: 149,
    precio_mercado: 189,
    precio_propuesto: 189,
    origen_precio: 'mercado',
    contribucion_unitaria: 104,
    margen_contribucion: 0.5503,
    viable: true,
    avisos: []
  });
});

test('usa el mínimo como límite inclusivo y el precio del competidor como límite estricto', async () => {
  const panel = cargarPanel();
  const entrada = { costo_unitario: 74.5, otros_costos: 0, margen_objetivo: 0.5, tasa_comision: 0 };
  const mercado = await panel.llamar('calcular_precio', { ...entrada, precio_competidor_mas_barato: 149.01 });
  assert.equal(mercado.precio_minimo, 149);
  assert.equal(mercado.precio_mercado, 149);
  const regla = await panel.llamar('calcular_precio', { ...entrada, precio_competidor_mas_barato: 149 });
  assert.equal(regla.precio_mercado, undefined);
  assert.equal(regla.precio_propuesto, 149);
  assert.equal(regla.origen_precio, 'regla');
  assert.match(regla.avisos[0], /por regla/);
  assert.deepEqual((await panel.llamar('calcular_precio', entrada)).avisos, []);
});

test('el precio y su margen con comisión coinciden con el motor de Reset', async () => {
  const { calcularFinanzas } = await import('../reset/herramientas/finanzas.mjs');
  const { otros_costos, precio_competidor_mas_barato, ...finanzas } = { ...perfume, tasa_comision: 0.12 };
  const entrada = { ...finanzas, otros_costos, precio_competidor_mas_barato };
  const pedido = { negocio: { moneda: 'BOB' }, finanzas: { ...finanzas, otros_costos_unitarios: otros_costos, presupuesto_marketing: 0 } };
  const referencia = { competidores: [{ nombre: 'Ejemplo', moneda: 'BOB', precio: precio_competidor_mas_barato }] };
  const panel = await cargarPanel().llamar('calcular_precio', entrada);
  const regla = calcularFinanzas(pedido);
  const mercado = calcularFinanzas(pedido, referencia, { mercado: true });
  assert.equal(panel.precio_minimo, regla.precio_minimo);
  assert.equal(panel.precio_regla, regla.precio_propuesto);
  assert.equal(panel.precio_mercado, mercado.precio_propuesto);
  assert.equal(panel.contribucion_unitaria, mercado.contribucion_unitaria);
  assert.equal(panel.margen_contribucion, mercado.margen_contribucion);
});

test('devuelve aviso sin precio para un margen inviable y comunica entradas fuera de rango', async () => {
  const panel = cargarPanel();
  const inviable = await panel.llamar('calcular_precio', { ...perfume, tasa_comision: 0.6 });
  assert.equal(inviable.viable, false);
  assert.equal(inviable.precio_minimo, undefined);
  assert.match(inviable.avisos[0], /no hay un precio viable/);
  assert.match((await panel.llamar('calcular_precio', { ...perfume, costo_unitario: 0.001 })).error, /costo_unitario/);
  assert.match((await panel.llamar('calcular_precio', { ...perfume, costo_unitario: 1e20 })).error, /costo_unitario/);
  assert.match((await panel.llamar('calcular_precio', { ...perfume, tasa_comision: 1 })).error, /tasa_comision/);
});

test('calcula CPA y ventas con aritmética en centavos, y avisa si no hay contribución', async () => {
  const panel = cargarPanel();
  assert.deepEqual(await panel.llamar('punto_de_equilibrio', { precio: 149, costo_variable: 85, presupuesto_marketing: 1000 }), {
    cpa_maximo: 64, ventas_para_cubrir_presupuesto: 16, avisos: []
  });
  assert.deepEqual(await panel.llamar('punto_de_equilibrio', { precio: 0.30, costo_variable: 0.20, presupuesto_marketing: 0.31 }), {
    cpa_maximo: 0.10, ventas_para_cubrir_presupuesto: 4, avisos: []
  });
  const sinContribucion = await panel.llamar('punto_de_equilibrio', { precio: 85, costo_variable: 86, presupuesto_marketing: 1000 });
  assert.equal(sinContribucion.cpa_maximo, 0);
  assert.equal(sinContribucion.ventas_para_cubrir_presupuesto, undefined);
  assert.match(sinContribucion.avisos[0], /no es positiva/);
});

test('compara precios de anuncio y landing con separadores locales e ignora medidas y porcentajes', async () => {
  const panel = cargarPanel();
  assert.deepEqual(await panel.llamar('validar_campana', {
    texto_anuncio: 'Perfume 50 ml por Bs 1.149,90',
    texto_landing: 'Precio de 1 149.9 BOB. Llévate 2 y ahorra 10 %.',
    precio_aprobado: 1149.90
  }), { coincide: true, avisos: [] });

  const diferencias = await panel.llamar('validar_campana', {
    texto_anuncio: 'Por solo Bs 149–179',
    texto_landing: 'Perfume de 50 ml. 21490 unidades y 149 % en la encuesta.',
    precio_aprobado: 149
  });
  assert.equal(diferencias.coincide, false);
  assert.match(diferencias.avisos[0], /anuncio.*179/);
  assert.match(diferencias.avisos[1], /landing.*no muestra/);

  const repetidos = await panel.llamar('validar_campana', {
    texto_anuncio: '149',
    texto_landing: 'Bs 149,00. Antes $199.',
    precio_aprobado: 149
  });
  assert.equal(repetidos.coincide, false);
  assert.match(repetidos.avisos[0], /landing.*199/);
});

test('el cálculo manual cancela la navegación y convierte los porcentajes del formulario', () => {
  const panel = cargarPanel({ conAgente: false, campos: { ...perfume, margen_objetivo: 40 } });
  let cancelado = false;
  panel.enviar({ preventDefault() { cancelado = true; } });
  assert.ok(cancelado);
  const dinero = new Intl.NumberFormat('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const lista = panel.salida.hijos[0].hijos.map((hijo) => hijo.textContent);
  assert.deepEqual(lista.slice(0, 6), [
    'Precio mínimo', dinero.format(141.67),
    'Precio por regla', dinero.format(149),
    'Precio de mercado', dinero.format(189)
  ]);
});
