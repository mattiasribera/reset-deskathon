// Pure logic of reset/web/flujo.js (DES-004): node state, delegation, milestones,
// summary and replay pacing. The data below is the real mission trb_9mydaat0gz,
// copied unmodified from GET https://reset.stupdsscz.com/api/trabajos/trb_9mydaat0gz
// and /eventos?desde=0&formato=json on 2026-12-11.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInThisContext } = require('node:vm');

const raiz = join(__dirname, '..');

// flujo.js is a browser script that registers window.ResetFlujo. It runs here with a
// plain object as `window` and no DOM, in this realm so arrays compare with deepEqual.
function cargarFlujo(extra = {}) {
  const ventana = { ...extra };
  const codigo = readFileSync(join(raiz, 'reset', 'web', 'flujo.js'), 'utf8');
  runInThisContext(`(function (window, document) {${codigo}\n})`)(ventana, undefined);
  return ventana.ResetFlujo;
}

const EVENTOS = [
  {"agente":"sistema","estado":"listo","mensaje":"Pedido recibido","ts":"2026-12-11T11:56:58.303Z","artefacto":null,"seq":1},
  {"agente":"ceo","identidad":"god","rol":"god","slot":1,"estado":"trabajando","mensaje":"Tomó el slot 1","ts":"2026-12-11T11:56:58.679Z","artefacto":null,"seq":2},
  {"agente":"ceo","estado":"trabajando","mensaje":"Entendí el pedido: campaña Día de la Madre para Perfumes Aurora (perfume floral 50 ml, Santa Cruz, venta WhatsApp)","ts":"2026-12-11T11:57:36.255Z","artefacto":null,"seq":3},
  {"agente":"ceo","identidad":"god","rol":"god","estado":"trabajando","mensaje":"Plan v1: Plan inicial: Mercado y Finanzas en paralelo; Creatividad y Tecnología esperan a ambos","ts":"2026-12-11T11:57:37.497Z","artefacto":{"tipo":"plan","ruta":"planes/plan-v1.json"},"seq":4},
  {"agente":"mercado","identidad":"jefe-mercado","rol":"jefe","slot":2,"estado":"trabajando","mensaje":"Tomó el slot 2","ts":"2026-12-11T11:57:48.184Z","artefacto":null,"seq":5},
  {"agente":"finanzas","identidad":"jefe-finanzas","rol":"jefe","slot":3,"estado":"trabajando","mensaje":"Tomó el slot 3","ts":"2026-12-11T11:57:48.194Z","artefacto":null,"seq":6},
  {"agente":"finanzas","estado":"trabajando","mensaje":"Planeando el análisis de precio","ts":"2026-12-11T11:58:08.812Z","artefacto":null,"seq":7},
  {"agente":"mercado","estado":"trabajando","mensaje":"Planeando la investigación del ángulo Día de la Madre","ts":"2026-12-11T11:58:11.605Z","artefacto":null,"seq":8},
  {"agente":"finanzas","identidad":"especialista-precios","rol":"especialista","slot":4,"estado":"trabajando","mensaje":"Tomó el slot 4","ts":"2026-12-11T11:58:13.688Z","artefacto":null,"seq":9},
  {"agente":"finanzas","estado":"trabajando","mensaje":"Calculando costos, precio mínimo y margen","ts":"2026-12-11T11:58:26.260Z","artefacto":null,"seq":10},
  {"agente":"finanzas","estado":"trabajando","mensaje":"Precio mínimo 141.67 BOB; propuesto 149 BOB; contribución 64 BOB por venta","ts":"2026-12-11T11:58:26.292Z","artefacto":{"tipo":"finanzas","ruta":"finanzas.json"},"seq":11},
  {"agente":"mercado","identidad":"investigador-mercado","rol":"especialista","slot":5,"estado":"trabajando","mensaje":"Tomó el slot 5","ts":"2026-12-11T11:58:36.185Z","artefacto":null,"seq":12},
  {"agente":"finanzas","identidad":"especialista-precios","rol":"especialista","estado":"trabajando","mensaje":"Guardó en el conocimiento de la empresa: Cálculo de precio","ts":"2026-12-11T11:58:45.808Z","artefacto":null,"seq":13},
  {"agente":"finanzas","estado":"listo","mensaje":"finanzas.json listo: precio mínimo 141.67, propuesto 149","ts":"2026-12-11T11:58:45.835Z","artefacto":{"tipo":"informe","ruta":"finanzas.json"},"seq":14},
  {"agente":"mercado","estado":"trabajando","mensaje":"Buscando competidores y promos Día de la Madre en Santa Cruz","ts":"2026-12-11T11:59:10.117Z","artefacto":null,"seq":15},
  {"agente":"finanzas","identidad":"jefe-finanzas","rol":"jefe","estado":"trabajando","mensaje":"Guardó en el conocimiento de la empresa: Precio aprobado","ts":"2026-12-11T11:59:43.901Z","artefacto":null,"seq":16},
  {"agente":"mercado","identidad":"jefe-mercado","rol":"jefe","slot":2,"estado":"listo","mensaje":"Liberó el slot 2","ts":"2026-12-11T11:59:51.203Z","artefacto":null,"seq":17},
  {"agente":"finanzas","estado":"listo","mensaje":"Precio aprobado: BOB 149","ts":"2026-12-11T11:59:53.833Z","artefacto":{"tipo":"informe","ruta":"brief.json"},"seq":18},
  {"agente":"finanzas","identidad":"especialista-precios","rol":"especialista","slot":4,"estado":"listo","mensaje":"Liberó el slot 4","ts":"2026-12-11T12:00:07.702Z","artefacto":null,"seq":19},
  {"agente":"finanzas","identidad":"jefe-finanzas","rol":"jefe","slot":3,"estado":"listo","mensaje":"Liberó el slot 3","ts":"2026-12-11T12:00:57.213Z","artefacto":null,"seq":20},
  {"agente":"mercado","identidad":"investigador-mercado","rol":"especialista","estado":"trabajando","mensaje":"Guardó en el conocimiento de la empresa: Competidores y ángulo regalo Día de la Madre — perfume floral 50 ml en Santa Cruz","ts":"2026-12-11T12:01:10.742Z","artefacto":null,"seq":21},
  {"agente":"mercado","estado":"listo","mensaje":"investigacion.json lista (ángulo Día de la Madre, fuentes re-verificadas en vivo)","ts":"2026-12-11T12:01:10.770Z","artefacto":{"tipo":"informe","ruta":"investigacion.json"},"seq":22},
  {"agente":"mercado","identidad":"jefe-mercado","rol":"jefe","slot":2,"estado":"trabajando","mensaje":"Tomó el slot 2","ts":"2026-12-11T12:01:16.701Z","artefacto":null,"seq":23},
  {"agente":"mercado","identidad":"jefe-mercado","rol":"jefe","estado":"trabajando","mensaje":"Guardó en el conocimiento de la empresa: Informe de Mercado","ts":"2026-12-11T12:01:59.786Z","artefacto":null,"seq":24},
  {"agente":"mercado","estado":"listo","mensaje":"Investigación revisada: 3 competidores con fuente","ts":"2026-12-11T12:02:13.593Z","artefacto":null,"seq":25},
  {"agente":"mercado","identidad":"investigador-mercado","rol":"especialista","slot":5,"estado":"listo","mensaje":"Liberó el slot 5","ts":"2026-12-11T12:02:27.215Z","artefacto":null,"seq":26},
  {"agente":"creativo","identidad":"jefe-creatividad","rol":"jefe","slot":3,"estado":"trabajando","mensaje":"Tomó el slot 3","ts":"2026-12-11T12:02:30.209Z","artefacto":null,"seq":27},
  {"agente":"tecnologia","identidad":"jefe-tecnologia","rol":"jefe","slot":4,"estado":"trabajando","mensaje":"Tomó el slot 4","ts":"2026-12-11T12:02:30.220Z","artefacto":null,"seq":28},
  {"agente":"ceo","estado":"trabajando","mensaje":"t1 y t2 validados (149 BOB, diferenciación + promo Día de la Madre): despachada 2ª ola t3/t4","ts":"2026-12-11T12:02:34.160Z","artefacto":null,"seq":29},
  {"agente":"creativo","estado":"trabajando","mensaje":"Escribiendo el guion del anuncio","ts":"2026-12-11T12:02:53.089Z","artefacto":null,"seq":30},
  {"agente":"tecnologia","estado":"trabajando","mensaje":"Preparando la landing","ts":"2026-12-11T12:02:57.411Z","artefacto":null,"seq":31},
  {"agente":"tecnologia","identidad":"generador-landing","rol":"especialista","slot":5,"estado":"trabajando","mensaje":"Tomó el slot 5","ts":"2026-12-11T12:03:10.709Z","artefacto":null,"seq":32},
  {"agente":"mercado","identidad":"jefe-mercado","rol":"jefe","slot":2,"estado":"listo","mensaje":"Liberó el slot 2","ts":"2026-12-11T12:03:27.221Z","artefacto":null,"seq":33},
  {"agente":"tecnologia","estado":"trabajando","mensaje":"Generando la landing desde la plantilla","ts":"2026-12-11T12:03:28.299Z","artefacto":null,"seq":34},
  {"agente":"tecnologia","estado":"listo","mensaje":"Landing generada en landing/index.html","ts":"2026-12-11T12:03:28.329Z","artefacto":{"tipo":"landing","ruta":"landing/index.html"},"seq":35},
  {"agente":"creativo","identidad":"productor-audiovisual","rol":"especialista","slot":2,"estado":"trabajando","mensaje":"Tomó el slot 2","ts":"2026-12-11T12:03:34.710Z","artefacto":null,"seq":36},
  {"agente":"creativo","estado":"trabajando","mensaje":"Armando el anuncio vertical","ts":"2026-12-11T12:04:01.574Z","artefacto":null,"seq":37},
  {"agente":"creativo","identidad":"productor-audiovisual","rol":"especialista","estado":"listo","mensaje":"Anuncio de 12 s listo","ts":"2026-12-11T12:04:01.608Z","artefacto":{"tipo":"video","ruta":"anuncio.mp4"},"seq":38},
  {"agente":"creativo","identidad":"productor-audiovisual","rol":"especialista","estado":"trabajando","mensaje":"Guardó en el conocimiento de la empresa: Producción del anuncio","ts":"2026-12-11T12:04:17.462Z","artefacto":null,"seq":39},
  {"agente":"tecnologia","identidad":"jefe-tecnologia","rol":"jefe","slot":4,"estado":"listo","mensaje":"Liberó el slot 4","ts":"2026-12-11T12:04:28.734Z","artefacto":null,"seq":40},
  {"agente":"tecnologia","identidad":"jefe-tecnologia","rol":"jefe","slot":4,"estado":"trabajando","mensaje":"Tomó el slot 4","ts":"2026-12-11T12:04:39.219Z","artefacto":null,"seq":41},
  {"agente":"creativo","identidad":"jefe-creatividad","rol":"jefe","estado":"trabajando","mensaje":"Guardó en el conocimiento de la empresa: Anuncio vertical Día de la Madre","ts":"2026-12-11T12:04:54.018Z","artefacto":null,"seq":42},
  {"agente":"creativo","estado":"listo","mensaje":"Anuncio revisado","ts":"2026-12-11T12:05:03.733Z","artefacto":null,"seq":43},
  {"agente":"creativo","identidad":"productor-audiovisual","rol":"especialista","slot":2,"estado":"listo","mensaje":"Liberó el slot 2","ts":"2026-12-11T12:05:40.741Z","artefacto":null,"seq":44},
  {"agente":"creativo","identidad":"jefe-creatividad","rol":"jefe","slot":3,"estado":"listo","mensaje":"Liberó el slot 3","ts":"2026-12-11T12:06:04.750Z","artefacto":null,"seq":45},
  {"agente":"tecnologia","identidad":"generador-landing","rol":"especialista","slot":5,"estado":"listo","mensaje":"Liberó el slot 5","ts":"2026-12-11T12:06:10.753Z","artefacto":null,"seq":46},
  {"agente":"tecnologia","identidad":"generador-landing","rol":"especialista","slot":2,"estado":"trabajando","mensaje":"Tomó el slot 2","ts":"2026-12-11T12:06:27.235Z","artefacto":null,"seq":47},
  {"agente":"tecnologia","estado":"trabajando","mensaje":"Generando la landing desde la plantilla","ts":"2026-12-11T12:06:41.632Z","artefacto":null,"seq":48},
  {"agente":"tecnologia","estado":"listo","mensaje":"Landing generada en landing/index.html","ts":"2026-12-11T12:06:41.664Z","artefacto":{"tipo":"landing","ruta":"landing/index.html"},"seq":49},
  {"agente":"tecnologia","identidad":"generador-landing","rol":"especialista","estado":"trabajando","mensaje":"Guardó en el conocimiento de la empresa: Generación de la landing","ts":"2026-12-11T12:07:12.338Z","artefacto":null,"seq":50},
  {"agente":"tecnologia","identidad":"jefe-tecnologia","rol":"jefe","estado":"trabajando","mensaje":"Guardó en el conocimiento de la empresa: Landing de venta Día de la Madre (corrección del CTA)","ts":"2026-12-11T12:07:51.248Z","artefacto":null,"seq":51},
  {"agente":"ceo","identidad":"god","rol":"god","estado":"error","mensaje":"La revisión determinista encontró comprobaciones pendientes","ts":"2026-12-11T12:08:06.648Z","artefacto":{"tipo":"revision","ruta":"revision.json"},"seq":52},
  {"agente":"tecnologia","estado":"listo","mensaje":"Landing revisada","ts":"2026-12-11T12:08:08.929Z","artefacto":null,"seq":53},
  {"agente":"finanzas","identidad":"jefe-finanzas","rol":"jefe","slot":3,"estado":"trabajando","mensaje":"Tomó el slot 3","ts":"2026-12-11T12:08:19.751Z","artefacto":null,"seq":54},
  {"agente":"tecnologia","identidad":"generador-landing","rol":"especialista","slot":2,"estado":"listo","mensaje":"Liberó el slot 2","ts":"2026-12-11T12:08:24.267Z","artefacto":null,"seq":55},
  {"agente":"ceo","estado":"trabajando","mensaje":"verificar intento 1 rechazado (finanzas_recalculadas): devolución 1 a Finanzas, precio no debe cambiar","ts":"2026-12-11T12:08:38.689Z","artefacto":null,"seq":56},
  {"agente":"finanzas","estado":"trabajando","mensaje":"Actualizando finanzas con la investigación de Mercado","ts":"2026-12-11T12:08:46.271Z","artefacto":null,"seq":57},
  {"agente":"finanzas","identidad":"especialista-precios","rol":"especialista","slot":2,"estado":"trabajando","mensaje":"Tomó el slot 2","ts":"2026-12-11T12:08:54.255Z","artefacto":null,"seq":58},
  {"agente":"finanzas","estado":"trabajando","mensaje":"Calculando costos, precio mínimo y margen","ts":"2026-12-11T12:09:08.745Z","artefacto":null,"seq":59},
  {"agente":"finanzas","estado":"trabajando","mensaje":"Precio mínimo 141.67 BOB; propuesto 149 BOB; contribución 64 BOB por venta","ts":"2026-12-11T12:09:08.774Z","artefacto":{"tipo":"finanzas","ruta":"finanzas.json"},"seq":60},
  {"agente":"tecnologia","identidad":"jefe-tecnologia","rol":"jefe","slot":4,"estado":"listo","mensaje":"Liberó el slot 4","ts":"2026-12-11T12:09:15.274Z","artefacto":null,"seq":61},
  {"agente":"finanzas","identidad":"especialista-precios","rol":"especialista","estado":"trabajando","mensaje":"Guardó en el conocimiento de la empresa: Cálculo de precio","ts":"2026-12-11T12:09:31.122Z","artefacto":null,"seq":62},
  {"agente":"finanzas","estado":"listo","mensaje":"finanzas.json listo: precio mínimo 141.67, propuesto 149","ts":"2026-12-11T12:09:31.149Z","artefacto":{"tipo":"informe","ruta":"finanzas.json"},"seq":63},
  {"agente":"ceo","identidad":"god","rol":"god","estado":"listo","mensaje":"Revisión determinista aprobada","ts":"2026-12-11T12:10:39.582Z","artefacto":{"tipo":"revision","ruta":"revision.json"},"seq":64},
  {"agente":"finanzas","identidad":"especialista-precios","rol":"especialista","slot":2,"estado":"listo","mensaje":"Liberó el slot 2","ts":"2026-12-11T12:10:43.781Z","artefacto":null,"seq":65},
  {"agente":"ceo","identidad":"god","rol":"god","estado":"trabajando","mensaje":"Guardó en el conocimiento de la empresa: Decisión final de la misión Día de la Madre","ts":"2026-12-11T12:11:06.591Z","artefacto":null,"seq":66},
  {"agente":"ceo","identidad":"god","rol":"god","estado":"trabajando","mensaje":"Conocimiento exportado: 57 archivos","ts":"2026-12-11T12:11:06.622Z","artefacto":{"tipo":"conocimiento","ruta":"conocimiento.zip"},"seq":67},
  {"agente":"ceo","estado":"listo","mensaje":"Misión completa: campaña Día de la Madre lista (149 BOB, anuncio + landing, verificar 14/14)","ts":"2026-12-11T12:11:13.919Z","artefacto":null,"seq":68},
  {"agente":"finanzas","identidad":"jefe-finanzas","rol":"jefe","slot":3,"estado":"listo","mensaje":"Liberó el slot 3","ts":"2026-12-11T12:12:15.296Z","artefacto":null,"seq":69},
  {"agente":"mercado","identidad":"jefe-mercado","rol":"jefe","slot":2,"estado":"trabajando","mensaje":"Tomó el slot 2","ts":"2026-12-11T14:05:20.202Z","artefacto":null,"seq":70},
  {"agente":"mercado","identidad":"jefe-mercado","rol":"jefe","slot":2,"estado":"listo","mensaje":"Liberó el slot 2","ts":"2026-12-11T14:07:44.396Z","artefacto":null,"seq":71}
];
const TRABAJO = {"id":"trb_9mydaat0gz","estado":"listo","creado":"2026-12-11T11:56:58.303Z","actualizado":"2026-12-11T14:07:44.396Z","resultado":{"tipo":"enlace","url":"/resultados/trb_9mydaat0gz/","resumen":"Campaña Día de la Madre de Perfumes Aurora lista: precio viable 149 BOB (validado por Finanzas), investigación con 3 competidores verificados y hueco libre de promo Día de la Madre, anuncio vertical 12 s y landing con CTA WhatsApp. Verificación final aprobada 14/14."},"entregables":[{"tipo":"investigacion","url":"/resultados/trb_9mydaat0gz/investigacion.json","agente":"mercado"},{"tipo":"finanzas","url":"/resultados/trb_9mydaat0gz/finanzas.json","agente":"finanzas"},{"tipo":"video","url":"/resultados/trb_9mydaat0gz/anuncio.mp4","agente":"creativo"},{"tipo":"landing","url":"/resultados/trb_9mydaat0gz/landing/","agente":"tecnologia"},{"tipo":"revision","url":"/resultados/trb_9mydaat0gz/revision.json","agente":"revisor"},{"tipo":"conocimiento","url":"/resultados/trb_9mydaat0gz/conocimiento.zip","agente":"ceo"}],"advertencias":["0 referencias internacionales de mercado (bloqueos, documentado en investigacion.json)","Legibilidad del texto sobre el video no verificable por herramientas: revisión visual recomendada antes de publicar","Vista de la landing en teléfono no verificable desde el agente","149 BOB queda bajo el piso de competencia (mediana 190): no bajar más del precio","El brief llegó con CTA en null; Tecnologia lo parcheó con el WhatsApp del pedido.json (dato del dueño)"],"error":null,"plan_version":1,"slots":{"usados":2,"maximo":8,"ocupantes":[{"slot":1,"identidad":"god","rol":"god","desde":"2026-12-11T14:04:09.695Z"},{"slot":2,"identidad":"jefe-finanzas","rol":"jefe","desde":"2026-12-11T14:18:11.454Z"}]}};

const TRABAJARON = [
  'god', 'jefe-mercado', 'jefe-finanzas', 'especialista-precios', 'investigador-mercado',
  'jefe-creatividad', 'jefe-tecnologia', 'generador-landing', 'productor-audiovisual'
];

function evento(seq) {
  return EVENTOS.find((e) => e.seq === seq);
}

function reproducirHasta(logica, seq, modo = 'reproduccion') {
  const modelo = logica.crearModelo(undefined, modo);
  for (const e of EVENTOS) {
    if (e.seq > seq) break;
    logica.aplicarEvento(modelo, e);
  }
  return modelo;
}

test('the org chart is built from the 23 identities in organizacion.json', () => {
  const { logica } = cargarFlujo();
  const org = JSON.parse(readFileSync(join(raiz, 'reset', 'agentes', 'organizacion.json'), 'utf8'));
  const esperadas = org.identidades.map(({ id, nombre, rol, depto, agente }) => ({ id, nombre, rol, depto, agente }));
  assert.deepEqual(JSON.parse(JSON.stringify(logica.ORGANIZACION_INCLUIDA)), esperadas);

  const modelo = logica.crearModelo(undefined, 'vivo');
  assert.equal(Object.keys(modelo.nodos).length, 23);
  const grupos = logica.agruparOrganigrama(modelo);
  assert.equal(grupos.god, 'god');
  assert.deepEqual(grupos.departamentos.map((d) => [d.depto, d.jefe, d.especialistas.length]), [
    ['mercado', 'jefe-mercado', 4],
    ['finanzas', 'jefe-finanzas', 4],
    ['creatividad', 'jefe-creatividad', 4],
    ['tecnologia', 'jefe-tecnologia', 6]
  ]);
});

test('a packaged organizacion.json replaces the embedded copy', () => {
  const { logica } = cargarFlujo({ RESET_ORGANIZACION: { identidades: [
    { id: 'god', nombre: 'GOD', rol: 'god', depto: 'direccion', agente: 'ceo' },
    { id: 'jefe-mercado', nombre: 'Jefe de Mercado', rol: 'jefe', depto: 'mercado', agente: 'mercado' }
  ] } });
  assert.equal(Object.keys(logica.crearModelo(undefined, 'vivo').nodos).length, 2);
});

test('replaying trb_9mydaat0gz lights up the 9 identities that worked, in order, and leaves 14 dormant', () => {
  const { logica } = cargarFlujo();
  const modelo = reproducirHasta(logica, Infinity);
  assert.deepEqual([...modelo.participantes], TRABAJARON);
  const dormidos = Object.keys(modelo.nodos).filter((id) => logica.estadoNodo(modelo, id).estado === 'dormido');
  assert.equal(dormidos.length, 14);
  assert.ok(dormidos.every((id) => !TRABAJARON.includes(id)));
});

test('each node shows dormido, trabajando (slot N) or terminó from the slot events', () => {
  const { logica } = cargarFlujo();
  assert.deepEqual(JSON.parse(JSON.stringify(logica.estadoNodo(reproducirHasta(logica, 5), 'jefe-finanzas'))),
    { estado: 'dormido', slot: null, etiqueta: 'dormido' });
  assert.deepEqual(JSON.parse(JSON.stringify(logica.estadoNodo(reproducirHasta(logica, 6), 'jefe-finanzas'))),
    { estado: 'trabajando', slot: 3, etiqueta: 'trabajando (slot 3)' });
  assert.deepEqual(JSON.parse(JSON.stringify(logica.estadoNodo(reproducirHasta(logica, 20), 'jefe-finanzas'))),
    { estado: 'termino', slot: null, etiqueta: 'terminó' });
  // jefe-finanzas comes back for the verificar devolución (seq 54) and frees slot 3 at seq 69.
  assert.equal(logica.estadoNodo(reproducirHasta(logica, 54), 'jefe-finanzas').etiqueta, 'trabajando (slot 3)');
  const fin = reproducirHasta(logica, Infinity);
  assert.equal(logica.estadoNodo(fin, 'jefe-finanzas').estado, 'termino');
  // GOD never frees slot 1 in this mission's events.
  assert.equal(logica.estadoNodo(fin, 'god').etiqueta, 'trabajando (slot 1)');
});

test('events without identidad are attributed to their department; ceo is GOD, sistema is the system', () => {
  const { logica } = cargarFlujo();
  const modelo = logica.crearModelo(undefined, 'reproduccion');
  assert.deepEqual({ ...logica.atribuir(modelo, evento(11)) }, { tipo: 'departamento', id: 'finanzas' });
  assert.deepEqual({ ...logica.atribuir(modelo, evento(31)) }, { tipo: 'departamento', id: 'tecnologia' });
  assert.deepEqual({ ...logica.atribuir(modelo, evento(30)) }, { tipo: 'departamento', id: 'creatividad' });
  assert.deepEqual({ ...logica.atribuir(modelo, evento(3)) }, { tipo: 'identidad', id: 'god' });
  assert.deepEqual({ ...logica.atribuir(modelo, evento(1)) }, { tipo: 'sistema', id: 'sistema' });
  assert.deepEqual({ ...logica.atribuir(modelo, evento(9)) }, { tipo: 'identidad', id: 'especialista-precios' });
});

test('decision milestones are classified from the real messages; the rest are not milestones', () => {
  const { logica } = cargarFlujo();
  const h = (seq) => JSON.parse(JSON.stringify(logica.clasificarHito(evento(seq))));
  assert.deepEqual(h(4), { tipo: 'plan', version: 1, titulo: 'Plan v1', detalle: 'Plan inicial: Mercado y Finanzas en paralelo; Creatividad y Tecnología esperan a ambos' });
  assert.deepEqual(h(56), { tipo: 'verificar', resultado: 'rechazado', intento: 1, devolucion: 'finanzas', titulo: 'verificar: intento 1 rechazado', detalle: 'verificar intento 1 rechazado (finanzas_recalculadas): devolución 1 a Finanzas, precio no debe cambiar' });
  assert.deepEqual(h(52), { tipo: 'verificar', resultado: 'pendiente', titulo: 'verificar: comprobaciones pendientes', detalle: 'La revisión determinista encontró comprobaciones pendientes' });
  assert.deepEqual(h(64), { tipo: 'verificar', resultado: 'aprobado', titulo: 'verificar: aprobado', detalle: 'Revisión determinista aprobada' });
  assert.deepEqual(h(18), { tipo: 'precio', titulo: 'Precio aprobado', detalle: 'BOB 149' });
  assert.deepEqual(h(16), { tipo: 'conocimiento', titulo: 'Guardó en el conocimiento de la empresa', detalle: 'Precio aprobado' });
  assert.deepEqual(h(68), { tipo: 'cierre', titulo: 'Misión completa', detalle: 'campaña Día de la Madre lista (149 BOB, anuncio + landing, verificar 14/14)' });
  for (const seq of [1, 2, 5, 11, 14, 29, 35, 67]) assert.equal(logica.clasificarHito(evento(seq)), null, `seq ${seq}`);

  const modelo = reproducirHasta(logica, Infinity);
  assert.deepEqual(modelo.hitos.map((x) => x.seq), [4, 13, 16, 18, 21, 24, 39, 42, 50, 51, 52, 56, 62, 64, 66, 68]);
});

test('delegation is inferred only when the order of events backs it, never after the mission closes', () => {
  const { logica } = cargarFlujo();
  const modelo = reproducirHasta(logica, Infinity);
  assert.deepEqual(modelo.delegaciones.map((d) => [d.de, d.a, d.seq, d.evidencia]), [
    ['god', 'jefe-mercado', 5, 4],
    ['god', 'jefe-finanzas', 6, 4],
    ['jefe-finanzas', 'especialista-precios', 9, 6],
    ['jefe-mercado', 'investigador-mercado', 12, 5],
    ['god', 'jefe-creatividad', 27, 4],
    ['god', 'jefe-tecnologia', 28, 4],
    ['jefe-tecnologia', 'generador-landing', 32, 28],
    ['jefe-creatividad', 'productor-audiovisual', 36, 27],
    ['god', 'jefe-finanzas', 54, 52],
    ['jefe-finanzas', 'especialista-precios', 58, 54]
  ]);
  // A verificar devolución is a return arrow from GOD to the department it names.
  assert.deepEqual(modelo.devoluciones.map((d) => [d.de, d.depto, d.seq]), [['god', 'finanzas', 56]]);
});

test('artifacts are listed per producing node with their /resultados URL', () => {
  const { logica } = cargarFlujo();
  const modelo = reproducirHasta(logica, Infinity);
  const rutas = (lista) => lista.map((a) => a.ruta);
  assert.deepEqual(rutas(modelo.nodos.god.artefactos), ['planes/plan-v1.json', 'revision.json', 'conocimiento.zip']);
  assert.deepEqual(rutas(modelo.nodos['productor-audiovisual'].artefactos), ['anuncio.mp4']);
  assert.deepEqual(rutas(modelo.deptos.finanzas.artefactos), ['finanzas.json', 'brief.json']);
  assert.deepEqual(rutas(modelo.deptos.mercado.artefactos), ['investigacion.json']);
  assert.deepEqual(rutas(modelo.deptos.tecnologia.artefactos), ['landing/index.html']);
  assert.equal(logica.urlArtefacto('https://reset.stupdsscz.com', 'trb_9mydaat0gz', 'landing/index.html'),
    'https://reset.stupdsscz.com/resultados/trb_9mydaat0gz/landing/index.html');
  assert.equal(logica.urlArtefacto('', 'trb_9mydaat0gz', 'planes/plan-v1.json'), '/resultados/trb_9mydaat0gz/planes/plan-v1.json');
});

test('the summary is computed from the events and the API', () => {
  const { logica } = cargarFlujo();
  const modelo = reproducirHasta(logica, Infinity);
  logica.aplicarTrabajo(modelo, TRABAJO);
  assert.deepEqual(JSON.parse(JSON.stringify(logica.calcularResumen(modelo, null))), {
    transcurridoMs: 855616,
    participaron: 9,
    identidades: 23,
    slotsUsados: 1,
    slotsMaximo: 8,
    planVersion: 1,
    intentosVerificar: 2,
    devoluciones: 1,
    artefactos: 8
  });

  // Partway through: after the first plan, before any verificar.
  const parcial = reproducirHasta(logica, 6);
  const r = logica.calcularResumen(parcial, null);
  assert.equal(r.participaron, 3);
  assert.equal(r.slotsUsados, 3);
  assert.equal(r.slotsMaximo, null);
  assert.equal(r.intentosVerificar, 0);
  assert.equal(r.artefactos, 1);
  assert.equal(r.transcurridoMs, Date.parse(evento(6).ts) - Date.parse(evento(1).ts));
});

test('live missions count elapsed time up to now; replay ignores the current server slots', () => {
  const { logica } = cargarFlujo();
  const vivo = reproducirHasta(logica, 10, 'vivo');
  const ahora = Date.parse(evento(10).ts) + 5000;
  assert.equal(logica.calcularResumen(vivo, ahora).transcurridoMs, ahora - Date.parse(evento(1).ts));

  const repro = reproducirHasta(logica, 10);
  logica.aplicarTrabajo(repro, TRABAJO);
  assert.equal(logica.calcularResumen(repro, null).slotsUsados, 4);
  assert.equal(logica.estadoNodo(repro, 'jefe-mercado').etiqueta, 'trabajando (slot 2)');
});

test('slots.cola marks queued identities when it comes, and nothing breaks when it does not', () => {
  const { logica } = cargarFlujo();
  const enCurso = { ...TRABAJO, estado: 'en_curso', plan_version: 1 };
  const sinCola = reproducirHasta(logica, 6, 'vivo');
  logica.aplicarTrabajo(sinCola, enCurso);
  assert.ok(Object.keys(sinCola.nodos).every((id) => logica.estadoNodo(sinCola, id).estado !== 'en-cola'));
  assert.equal(sinCola.cola, null);

  const conCola = reproducirHasta(logica, 6, 'vivo');
  logica.aplicarTrabajo(conCola, { ...enCurso, slots: { ...TRABAJO.slots, cola: [{ identidad: 'copywriter', rol: 'especialista', desde: '2026-12-11T11:58:00.000Z' }] } });
  assert.equal(logica.estadoNodo(conCola, 'copywriter').etiqueta, 'en cola');
  assert.equal(logica.estadoNodo(conCola, 'guionista').estado, 'dormido');

  // A finished mission's replay never shows the server's current queue.
  const repro = reproducirHasta(logica, 6);
  logica.aplicarTrabajo(repro, { ...TRABAJO, slots: { ...TRABAJO.slots, cola: [{ identidad: 'copywriter', rol: 'especialista', desde: '2026-12-11T11:58:00.000Z' }] } });
  assert.equal(logica.estadoNodo(repro, 'copywriter').estado, 'dormido');
});

test('replay pacing compresses the real gaps, 4x is four times faster, and is bounded', () => {
  const { logica } = cargarFlujo();
  const p = (a, b, v) => logica.pausaReproduccion(evento(a).ts, evento(b).ts, v);
  assert.ok(p(5, 6, 1) >= 200 && p(5, 6, 1) <= 1600);
  assert.ok(p(69, 70, 1) <= 1600, 'the two-hour gap stays short');
  assert.ok(p(4, 5, 1) > p(5, 6, 1), 'longer real gaps wait a bit longer');
  assert.equal(p(4, 5, 4), p(4, 5, 1) / 4);
  assert.equal(logica.pausaReproduccion(null, evento(1).ts, 1), 0);
});

test('the replayer applies events in order with pauses and can jump to the end', () => {
  const { logica } = cargarFlujo();
  const pendientes = [];
  const aplicados = [];
  const rep = logica.crearReproductor({
    aplicar: (e) => aplicados.push(e.seq),
    programar: (fn, ms) => { pendientes.push({ fn, ms }); return pendientes.length; },
    cancelar: () => {}
  });
  rep.cargar(EVENTOS);
  assert.deepEqual(aplicados, [1]);
  pendientes.shift().fn();
  assert.deepEqual(aplicados, [1, 2]);
  rep.velocidad(4);
  assert.equal(rep.estado().velocidad, 4);
  pendientes.shift().fn();
  assert.deepEqual(aplicados, [1, 2, 3]);
  rep.saltarAlFinal();
  assert.equal(aplicados.length, EVENTOS.length);
  assert.deepEqual(aplicados, EVENTOS.map((e) => e.seq));
  assert.equal(rep.estado().terminado, true);
});

test('a mission id must look like trb_ plus 10 characters', () => {
  const { logica } = cargarFlujo();
  assert.equal(logica.idValido('trb_9mydaat0gz'), true);
  assert.equal(logica.idValido('trb_../../x'), false);
  assert.equal(logica.idValido(''), false);
});
