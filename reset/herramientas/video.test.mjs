// Pruebas de video.mjs. Requieren ffmpeg y ffprobe (o RESET_FFMPEG / RESET_FFPROBE);
// si no están, se saltan con un aviso.
//   node --test reset/herramientas/video.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { esImagenDeRelleno } from './mision.mjs';
import { envolver, ajustarTexto, dosLineas, colorSobre, camara, argumentosFfmpeg, cargarPlantilla, binarios, hayBinario, sondear, comprobarSondeo, buscarFuente } from './video.mjs';

const VIDEO = path.join(path.dirname(fileURLToPath(import.meta.url)), 'video.mjs');
const { ffmpeg, ffprobe } = binarios();
const HAY_FFMPEG = hayBinario(ffmpeg) && hayBinario(ffprobe);
if (!HAY_FFMPEG) console.warn('AVISO: no hay ffmpeg/ffprobe; se saltan las pruebas que generan video (estado: bloqueada).');

function brief(precio = 149) {
  return {
    negocio: 'Aroma Santa Cruz', producto: 'Perfume de 50 ml', mercado: 'Santa Cruz', moneda: 'BOB',
    precio_aprobado: precio, oferta: 'Envío gratis en Santa Cruz', beneficios: ['Dura 8 horas'],
    mensaje_principal: 'Tu aroma de todos los días', publico: 'Personas de 20 a 35 años',
    identidad_visual: { color_principal: '#1F3A5F', color_secundario: '#E8B04B', tono: 'cálido' },
    recursos: ['recursos/foto1.jpg'], llamada_accion: { texto: 'Pide por WhatsApp', url: null }, restricciones: []
  };
}

function guion(precioTexto = 'Bs 149') {
  return {
    escenas: [
      { texto: 'Un aroma que dura todo el día', recurso: 'recursos/foto1.jpg', segundos: 3 },
      { texto: 'Hecho para el calor de Santa Cruz', recurso: null, segundos: 3 },
      { texto: 'Envío gratis en la ciudad', recurso: 'recursos/foto1.jpg', segundos: 3 }
    ],
    cierre: { texto: 'Aroma Santa Cruz, perfume de 50 ml', precio_texto: precioTexto, segundos: 3 }
  };
}

const RAICES = [];
test.after(() => { for (const r of RAICES) fs.rmSync(r, { recursive: true, force: true }); });

// foto: 'real' (la genera ffmpeg), 'falsa' (bytes cualquiera: basta para las validaciones previas) o false
function mision({ b = brief(), g = guion(), foto = 'real' } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-video-test-'));
  RAICES.push(raiz);
  const dir = path.join(raiz, 'trb_video00001');
  fs.mkdirSync(path.join(dir, 'recursos'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'brief.json'), JSON.stringify(b));
  fs.writeFileSync(path.join(dir, 'guion.json'), JSON.stringify(g));
  if (foto === 'falsa') fs.writeFileSync(path.join(dir, 'recursos', 'foto1.jpg'), 'x');
  if (foto === 'real') {
    const r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x884422:s=1000x700', '-frames:v', '1', path.join(dir, 'recursos', 'foto1.jpg')]);
    assert.equal(r.status, 0, 'no se pudo crear la imagen de prueba');
  }
  return { raiz, dir, env: { ...process.env, RESET_MISIONES: raiz } };
}

const correr = (dir, env) => spawnSync(process.execPath, [VIDEO, dir], { encoding: 'utf8', env });

test('envolver parte por palabras sin pasar el máximo', () => {
  assert.equal(envolver('Un aroma que dura todo el día', 12), 'Un aroma que\ndura todo el\ndía');
  assert.equal(envolver('Corto', 20), 'Corto');
});

test('los textos nunca van dentro del filtro: solo textfile=', () => {
  const plan = {
    escenas: [{ texto: "Texto con : comillas ' y %{n}", segundos: 4, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }],
    cierre: { texto: 'cierre', precio_texto: 'Bs 149', segundos: 2, negocio: 'N', cta: 'Pide' }, color: '#112233', secundario: '#445566'
  };
  const { args, textos } = argumentosFfmpeg(plan, cargarPlantilla(), 'salida.mp4');
  const filtro = args[args.indexOf('-filter_complex') + 1];
  assert.ok(!filtro.includes('comillas'), 'el texto apareció dentro del filtro');
  assert.ok(filtro.includes('textfile=t0-0.txt'));
  assert.match(Object.entries(textos).filter(([k]) => k.startsWith('t0-')).map(([, v]) => v).join(' '), /comillas/);
  assert.equal(textos['precio.txt'], 'Bs 149');
});

test('comprobarSondeo detecta tamaño y duración fuera del contrato', () => {
  assert.deepEqual(comprobarSondeo({ codec: 'h264', ancho: 720, alto: 1280, duracion: 12 }), []);
  assert.equal(comprobarSondeo({ codec: 'hevc', ancho: 1080, alto: 1920, duracion: 20 }).length, 3);
});

test('genera anuncio.mp4 vertical, H.264, de 10 a 15 s, y registra el evento', { skip: !HAY_FFMPEG }, () => {
  const { dir, env } = mision();
  const r = correr(dir, env);
  assert.equal(r.status, 0, r.stderr);
  const mp4 = path.join(dir, 'anuncio.mp4');
  assert.ok(fs.existsSync(mp4));
  assert.ok(!fs.existsSync(path.join(dir, 'anuncio.tmp.mp4')), 'quedó el temporal');
  const s = sondear(ffprobe, mp4);
  console.log('ffprobe:', JSON.stringify(s));
  assert.equal(s.codec, 'h264');
  assert.equal(s.ancho, 720);
  assert.equal(s.alto, 1280);
  assert.equal(s.audio, 'aac', 'falta la pista de audio');
  assert.ok(Math.abs(s.duracion - 12) < 0.05, `duración ${s.duracion}`);
  const lineas = fs.readFileSync(path.join(dir, 'eventos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const ev = lineas.at(-1);
  assert.equal(ev.agente, 'creativo');
  assert.equal(ev.estado, 'listo');
  assert.deepEqual(ev.artefacto, { tipo: 'video', ruta: 'anuncio.mp4' });
});

test('sale con 1 si el precio del guion no coincide con el del brief', () => {
  const { dir, env } = mision({ g: guion('Bs 119'), foto: 'falsa' });
  const r = correr(dir, env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /precio aprobado/);
  assert.ok(!fs.existsSync(path.join(dir, 'anuncio.mp4')));
});

test('sale con 1 si un recurso del guion no existe', () => {
  const { dir, env } = mision({ foto: false });
  const r = correr(dir, env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no existe en la misión/);
});

test('rechaza recursos fuera de la misión', () => {
  const g = guion();
  g.escenas[0].recurso = 'recursos/../../secreto.jpg';
  const { dir, env } = mision({ g, foto: 'falsa' });
  const r = correr(dir, env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /recursos\//);
});

test('sale con 1 si brief.precio_aprobado no es un número', () => {
  const b = brief();
  b.precio_aprobado = '149';
  const { dir, env } = mision({ b, g: guion('Bs 999'), foto: 'falsa' });
  const r = correr(dir, env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /brief\.json no cumple/);
});

test('el total de cuadros es exacto aunque cada escena redondee', () => {
  const p = cargarPlantilla();
  const plan = (seg, cierre) => ({
    escenas: seg.map((s) => ({ texto: 'a', segundos: s, imagen: null })),
    cierre: { texto: 'c', precio_texto: 'Bs 149', segundos: cierre, negocio: 'N', cta: 'Pide' },
    color: '#112233', secundario: '#445566', total: seg.reduce((a, b) => a + b, 0) + cierre
  });
  assert.equal(argumentosFfmpeg(plan([2.64, 2.64, 2.64], 2.08), p, 's.mp4').total, 10);
  assert.equal(argumentosFfmpeg(plan([2.55, 2.55, 2.55, 2.55, 2.55], 2.25), p, 's.mp4').total, 15);
});

test('los drawtext no expanden %{...} y el zoom no se anula en escenas largas', () => {
  const plan = {
    escenas: [{ texto: '50% off %{n}', segundos: 6, imagen: 'foto.jpg' }, { texto: 'b', segundos: 2, imagen: null }, { texto: 'c', segundos: 2, imagen: null }],
    cierre: { texto: 'c', precio_texto: 'Bs 149', segundos: 2, negocio: 'N', cta: 'Pide' }, color: '#112233', secundario: '#445566', total: 12
  };
  const filtro = (a) => a[a.indexOf('-filter_complex') + 1];
  const f = filtro(argumentosFfmpeg(plan, cargarPlantilla(), 's.mp4').args);
  assert.equal((f.match(/drawtext=/g) ?? []).length, (f.match(/expansion=none/g) ?? []).length);
  // 180 cuadros de la escena + 12 del cruce con la siguiente
  assert.match(f, /z='min\(1\+0\.08\*on\/192,1\.08\)'/);
});

test('texto con %{n} se dibuja sin romper ffmpeg', { skip: !HAY_FFMPEG }, () => {
  const g = guion();
  g.escenas[1].texto = '50% off %{n} hoy';
  const { dir, env } = mision({ g });
  const r = correr(dir, env);
  assert.equal(r.status, 0, r.stderr);
  const otra = correr(dir, env);
  assert.equal(otra.status, 0, 'regenerar en la misma misión debe reemplazar anuncio.mp4: ' + otra.stderr);
});

test('rechaza recursos que no son imagen', () => {
  const g = guion();
  g.escenas[0].recurso = 'recursos/lista.m3u8';
  const b = brief();
  b.recursos = ['recursos/lista.m3u8'];
  const { dir, env } = mision({ b, g, foto: 'falsa' });
  fs.writeFileSync(path.join(dir, 'recursos', 'lista.m3u8'), '#EXTM3U');
  const r = correr(dir, env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /debe ser una imagen/);
});

test('el fundido no pasa de un tercio de una escena corta', () => {
  const plan = {
    escenas: [{ texto: 'a', segundos: 0.3, imagen: null }, { texto: 'b', segundos: 4.7, imagen: null }, { texto: 'c', segundos: 3, imagen: null }],
    cierre: { texto: 'c', precio_texto: 'Bs 149', segundos: 2, negocio: 'N', cta: 'Pide' }, color: '#112233', secundario: '#445566', total: 10
  };
  const { args } = argumentosFfmpeg(plan, cargarPlantilla(), 's.mp4');
  const f = args[args.indexOf('-filter_complex') + 1];
  assert.match(f, /fade=t=in:st=0:d=0\.1\[v0\]/);
  assert.ok(args.includes('-nostdin'));
});

test('ningún archivo de texto lleva saltos de línea: cada línea es su propio drawtext (AG-012)', () => {
  const largo = 'Un aroma intenso que acompaña todo tu día en Santa Cruz';
  const plan = {
    escenas: [{ texto: largo, segundos: 4, imagen: null }, { texto: largo, segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }],
    cierre: { texto: 'Disponible en Santa Cruz de la Sierra para envío', precio_texto: 'Bs 149', segundos: 2, negocio: 'Aroma Oriente Perfumería Fina', cta: 'Compra tu perfume de 50 ml hoy' }, color: '#112233', secundario: '#445566'
  };
  const { args, textos } = argumentosFfmpeg(plan, cargarPlantilla(), 's.mp4');
  for (const [k, v] of Object.entries(textos)) assert.ok(!/[\r\n]/.test(v), `${k} tiene un salto de línea`);
  const f = args[args.indexOf('-filter_complex') + 1];
  const t0 = Object.keys(textos).filter((k) => k.startsWith('t0-'));
  assert.ok(t0.length > 1, 'el texto largo debería ocupar más de una línea');
  for (const k of t0) assert.ok(f.includes(`textfile=${k}`), `falta el drawtext de ${k}`);
});

test('si el texto del cierre repite la llamada a la acción, se dibuja una sola vez', () => {
  const plan = (texto) => ({
    escenas: [{ texto: 'a', segundos: 4, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }],
    cierre: { texto, precio_texto: 'Bs 149', segundos: 2, negocio: 'N', cta: 'Pide por WhatsApp' }, color: '#112233', secundario: '#445566'
  });
  const repetido = argumentosFfmpeg(plan('pide  por whatsapp'), cargarPlantilla(), 's.mp4').textos;
  assert.ok(!Object.keys(repetido).some((k) => k.startsWith('cierre-')));
  assert.ok(Object.keys(repetido).some((k) => k.startsWith('cta-')));
  const distinto = argumentosFfmpeg(plan('Envíos a todo Bolivia'), cargarPlantilla(), 's.mp4').textos;
  assert.ok(Object.keys(distinto).some((k) => k.startsWith('cierre-')));
});

test('el precio se dibuja una sola vez: si la llamada a la acción lo trae, se le quita', () => {
  const ctaDe = (cta, precio = 'Bs 149') => {
    const { textos } = argumentosFfmpeg({
      escenas: [{ texto: 'a', segundos: 4, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }],
      cierre: { texto: 'Envíos a todo Bolivia', precio_texto: precio, segundos: 2, negocio: 'N', cta }, color: '#112233', secundario: '#445566'
    }, cargarPlantilla(), 's.mp4');
    return Object.keys(textos).filter((k) => k.startsWith('cta-')).sort().map((k) => textos[k]).join(' ');
  };
  // el caso de la misión trb_9mydaat0gz
  assert.equal(ctaDe('Pide por WhatsApp (149 Bs)'), 'Pide por WhatsApp');
  assert.equal(ctaDe('Pide por WhatsApp a Bs 149'), 'Pide por WhatsApp');
  assert.equal(ctaDe('Bs 149.90 — pídelo hoy', 'Bs 149.90'), 'pídelo hoy');
  assert.equal(ctaDe('Llévalo por $19,99 ya', '$19,99'), 'Llévalo ya');
  // sin el precio, o con otro número, la llamada queda igual
  assert.equal(ctaDe('Pide por WhatsApp'), 'Pide por WhatsApp');
  assert.equal(ctaDe('Pack de 2 por WhatsApp'), 'Pack de 2 por WhatsApp');
  assert.equal(ctaDe('Pide 1490 unidades'), 'Pide 1490 unidades');
});

test('si la llamada a la acción es solo el precio, no se dibuja', () => {
  const { textos, args } = argumentosFfmpeg({
    escenas: [{ texto: 'a', segundos: 4, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }],
    cierre: { texto: 'Envíos a todo Bolivia', precio_texto: 'Bs 149', segundos: 2, negocio: 'N', cta: '149 Bs' }, color: '#112233', secundario: '#445566'
  }, cargarPlantilla(), 's.mp4');
  assert.ok(!Object.keys(textos).some((k) => k.startsWith('cta-')));
  assert.ok(!filtroDe(args).includes('textfile=cta-'));
  assert.equal(textos['precio.txt'], 'Bs 149');
});

test('la llamada a la acción del cierre ocupa 2 líneas como máximo y termina arriba de la zona de subtítulos', () => {
  const cierreCon = (cta) => {
    const { textos, args } = argumentosFfmpeg({
      escenas: [{ texto: 'a', segundos: 4, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }],
      cierre: { texto: 'Envíos a todo Bolivia', precio_texto: 'Bs 149', segundos: 2, negocio: 'N', cta }, color: '#112233', secundario: '#445566'
    }, cargarPlantilla(), 's.mp4');
    const claves = Object.keys(textos).filter((k) => k.startsWith('cta-')).sort();
    const f = filtroDe(args);
    const y0 = Number(/textfile=cta-0\.txt:[^\]]*?:y='(\d+)\+/.exec(f)?.[1]);
    const tam = Number(/textfile=cta-0\.txt[^,]*?:fontsize=(\d+)/.exec(f)?.[1]);
    return { lineas: claves.length, y0, tam };
  };
  const p = cargarPlantilla();
  const H = 1280;
  const borde = 2 * p.margenes.caja_borde;
  const corta = cierreCon('Pide por WhatsApp');
  assert.equal(corta.lineas, 1);
  assert.equal(corta.y0, Math.round(H * p.movimiento.cta_y), 'una línea queda donde estaba');
  for (const cta of ['Escríbenos por WhatsApp para reservar el tuyo', 'Escríbenos hoy mismo por WhatsApp y reserva tu perfume favorito antes de que se agote el stock']) {
    const larga = cierreCon(cta);
    assert.ok(larga.lineas <= 2, `${cta}: ${larga.lineas} líneas`);
    assert.ok(larga.y0 + larga.lineas * (larga.tam + borde) <= H * p.movimiento.cta_limite_y, `${cta}: termina en ${larga.y0 + larga.lineas * (larga.tam + borde)}`);
  }
});

// ── AG-016: movimiento, capas y ritmo ──────────────────────────────────────────
const planAg016 = (escenas, cierre = 3) => ({
  escenas,
  cierre: { texto: 'Envíos a todo Santa Cruz', precio_texto: 'Bs 189', segundos: cierre, negocio: 'Perfumes Aurora', cta: 'Pide por WhatsApp' },
  color: '#5B2A86', secundario: '#E8B04B', total: escenas.reduce((s, e) => s + e.segundos, 0) + cierre
});
const filtroDe = (args) => args[args.indexOf('-filter_complex') + 1];

test('las partes se encadenan con xfade sin cambiar la duración total', () => {
  const plan = planAg016([{ texto: 'a', segundos: 3, imagen: 'f.jpg' }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: 'f.jpg' }]);
  const { args, total } = argumentosFfmpeg(plan, cargarPlantilla(), 's.mp4');
  const f = filtroDe(args);
  assert.equal(total, 12);
  assert.equal((f.match(/xfade=/g) ?? []).length, 3, 'una transición entre cada par de partes');
  assert.doesNotMatch(f, /concat=/);
  // cada transición empieza donde termina la parte anterior sin su cruce: 3 s, 6 s y 9 s
  assert.deepEqual([...f.matchAll(/offset=([\d.]+)/g)].map((m) => Number(m[1])), [3, 6, 9]);
  assert.match(f, /duration=0\.4/);
});

test('la transición nunca pasa de un tercio de la parte más corta', () => {
  const plan = planAg016([{ texto: 'a', segundos: 0.6, imagen: null }, { texto: 'b', segundos: 5.4, imagen: null }, { texto: 'c', segundos: 3, imagen: null }], 3);
  const f = filtroDe(argumentosFfmpeg(plan, cargarPlantilla(), 's.mp4').args);
  // 0,6 s = 18 cuadros → cruce de 6 cuadros = 0,2 s
  assert.match(f, /duration=0\.2:/);
});

test('la cámara alterna acercar, alejar y paneo entre las escenas con foto', () => {
  assert.match(camara(0, 100, 1.08), /^z='min\(1\+0\.08\*on\/100,1\.08\)'/);
  assert.match(camara(1, 100, 1.08), /^z='max\(1\.08-0\.08\*on\/100,1\)'/);
  assert.match(camara(2, 100, 1.08), /x='\(iw-iw\/zoom\)\*on\/100'/);
  assert.equal(camara(3, 100, 1.08), camara(0, 100, 1.08));
});

test('una escena sin foto usa un degradado de la marca y todas llevan la barra con el negocio', () => {
  const plan = planAg016([{ texto: 'a', segundos: 3, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }]);
  const { args, textos } = argumentosFfmpeg(plan, cargarPlantilla(), 's.mp4');
  const entradas = args.filter((a, i) => args[i - 1] === '-i');
  // un solo color de la marca por escena, alternando principal y secundario
  assert.ok(entradas.slice(0, 3).every((e) => e.startsWith('gradients=')));
  assert.deepEqual(entradas.slice(0, 3).map((e) => e.match(/c0=(0x[0-9A-Fa-f]{6})/)[1]), ['0x5B2A86', '0xE8B04B', '0x5B2A86']);
  assert.ok(!entradas.some((e) => e.startsWith('color=')), 'ya no hay fondos de color plano');
  assert.equal((filtroDe(args).match(/textfile=marca\.txt/g) ?? []).length, 3);
  assert.equal(textos['marca.txt'], 'Perfumes Aurora');
});

test('sin color secundario, el degradado usa un tono más oscuro del principal', () => {
  const plan = { ...planAg016([{ texto: 'a', segundos: 3, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }]), secundario: '#5B2A86' };
  const { args } = argumentosFfmpeg(plan, cargarPlantilla(), 's.mp4');
  assert.ok(args.filter((a) => a.startsWith('gradients='))[1].includes('c0=0x32174a'));
});

test('el texto de una escena ocupa como máximo 2 líneas: se achica la letra si hace falta', () => {
  const largo = 'Hecho en Bolivia, ideal para regalo y para el uso diario';
  const { tam, max } = ajustarTexto(largo, 54, 20);
  assert.ok(envolver(largo, max).split('\n').length <= 2);
  assert.ok(tam < 54);
  assert.deepEqual(ajustarTexto('Corto', 54, 20), { tam: 54, max: 20 });
});

test('los textos entran con fundido: cada drawtext lleva su alpha y las comas van entre comillas', () => {
  const plan = planAg016([{ texto: 'a', segundos: 3, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }]);
  const f = filtroDe(argumentosFfmpeg(plan, cargarPlantilla(), 's.mp4').args);
  const conTexto = (f.match(/drawtext=fontfile=fuente\.ttf:textfile=(?!marca)/g) ?? []).length;
  assert.equal((f.match(/:alpha='min\(1,max\(0,/g) ?? []).length, conTexto);
  assert.doesNotMatch(f, /alpha=min/, 'una expresión con comas sin comillas rompería el grafo');
});

test('una palabra más larga que la línea se corta y nunca salen más de 2 líneas', () => {
  const l = dosLineas('Superextraordinariamenteperfumadísimo aroma', 20);
  assert.ok(l.every((x) => x.length <= 20), JSON.stringify(l));
  assert.match(l[0], /-$/);
  const largo = dosLineas('uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece', 20);
  assert.equal(largo.length, 2);
  assert.match(largo[1], /…$/);
  assert.deepEqual(dosLineas('Perfume floral de larga duración', 20), ['Perfume floral de', 'larga duración']);
});

test('la barra usa letra negra sobre un color claro y achica nombres largos', () => {
  assert.equal(colorSobre('#F5E6A3'), 'black');
  assert.equal(colorSobre('#5B2A86'), 'white');
  const base = planAg016([{ texto: 'a', segundos: 3, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }]);
  const claro = { ...base, color: '#F5E6A3', cierre: { ...base.cierre, negocio: 'Perfumería Fina Aroma del Oriente Boliviano SRL' } };
  const { args, textos } = argumentosFfmpeg(claro, cargarPlantilla(), 's.mp4');
  assert.ok([...textos['marca.txt']].length <= 34);
  const tam = Number(filtroDe(args).match(/textfile=marca\.txt:expansion=none:fontsize=(\d+):fontcolor=black/)[1]);
  assert.ok(tam < 36 && tam * 0.7 * 34 <= 680, `tamaño ${tam}`);
});

test('el anuncio termina con fundido y cada parte fija su cadencia antes de xfade', () => {
  const f = filtroDe(argumentosFfmpeg(planAg016([{ texto: 'a', segundos: 3, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }]), cargarPlantilla(), 's.mp4').args);
  assert.match(f, /fade=t=out:st=2\.6:d=0\.4\[v3\]/);
  assert.equal((f.match(/setpts=PTS-STARTPTS,fps=30,/g) ?? []).length, 4);
});

test('el precio sale una sola vez en el cierre: si cierre.texto ya lo trae, no se dibuja', () => {
  const base = planAg016([{ texto: 'a', segundos: 3, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }]);
  const con = (texto) => argumentosFfmpeg({ ...base, cierre: { ...base.cierre, texto } }, cargarPlantilla(), 's.mp4').textos;
  assert.ok(!('cierre-0.txt' in con('Llévalo a 189 Bs hoy')));
  assert.ok(!('cierre-0.txt' in con('Solo Bs 189')));
  assert.equal(con('Envíos en 1890 minutos')['cierre-0.txt'], 'Envíos en 1890 minutos');
  assert.equal(con('Envíos a todo Santa Cruz')['cierre-0.txt'], 'Envíos a todo Santa Cruz');
});

test('zona segura: la barra empieza debajo del 14 % superior y los textos terminan antes del 80 %', () => {
  const p = cargarPlantilla();
  const plan = planAg016([{ texto: 'Un aroma intenso que acompaña todo tu día', segundos: 3, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }]);
  const f = filtroDe(argumentosFfmpeg(plan, p, 's.mp4').args);
  assert.match(f, /drawbox=x=0:y=179:/);
  // dos líneas de escena: la segunda termina antes del 80 % de 1280 px
  const fin = p.alto * p.margenes.texto_escena_y + 2 * (p.tamanos.escena + 2 * p.margenes.caja_borde);
  assert.ok(fin <= p.alto * 0.8, `termina en ${fin}`);
  // contraste: blanco sobre caja negra con la opacidad de la plantilla, sobre fondo blanco, ≥ 4,5:1
  const g = 1 - p.colores.caja_opacidad;
  const lin = g <= 0.04045 ? g / 12.92 : ((g + 0.055) / 1.055) ** 2.4;
  assert.ok(1.05 / (lin + 0.05) >= 4.5, `contraste ${(1.05 / (lin + 0.05)).toFixed(2)}`);
});

// ── Identidad "vitrina": la misma letra y la misma etiqueta de precio que la landing ──
test('vitrina: el video usa la letra del repo (Bricolage condensada), no la del sistema', () => {
  const f = buscarFuente(cargarPlantilla(), {});
  assert.equal(path.basename(f), 'bricolage-grotesque-condensada.ttf');
  assert.ok(fs.existsSync(f));
  assert.ok(fs.existsSync(path.join(path.dirname(f), 'OFL.txt')), 'la licencia viaja con la fuente');
  // RESET_FUENTE sigue mandando
  assert.equal(buscarFuente(cargarPlantilla(), { RESET_FUENTE: VIDEO }), VIDEO);
});

test('vitrina: el texto de las escenas va sobre el color de la marca, no sobre negro', () => {
  const f = filtroDe(argumentosFfmpeg(planAg016([{ texto: 'a', segundos: 4, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }]), cargarPlantilla(), 's.mp4').args);
  assert.doesNotMatch(f, /boxcolor=black/);
  assert.match(f, /textfile=t0-0\.txt:expansion=none:fontsize=\d+:fontcolor=white:box=1:boxcolor=0x5B2A86@/);
});

test('vitrina: el precio del cierre cuelga de una etiqueta del color secundario que se balancea', () => {
  const { args } = argumentosFfmpeg(planAg016([{ texto: 'a', segundos: 4, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }]), cargarPlantilla(), 's.mp4');
  const f = filtroDe(args);
  // la etiqueta: el secundario de fondo y tinta legible encima (#E8B04B es claro → negro)
  assert.match(f, /textfile=precio\.txt:expansion=none:fontsize=\d+:fontcolor=black:box=1:boxcolor=0xE8B04B@1/);
  assert.match(f, /rotate=a='[^']*exp\(/, 'se balancea y se asienta');
  assert.match(f, /overlay=/);
  // sigue habiendo una sola entrada de audio, después de las partes
  assert.equal(args.filter((a) => a === 'anullsrc=r=44100:cl=stereo').length, 1);
});

test('vitrina: los emojis se quitan del texto (la fuente no los tiene y saldrían como cuadraditos)', () => {
  const { textos } = argumentosFfmpeg(planAg016([{ texto: 'Huele increíble ✨🌸', segundos: 4, imagen: null }, { texto: 'b', segundos: 3, imagen: null }, { texto: 'c', segundos: 3, imagen: null }]), cargarPlantilla(), 's.mp4');
  assert.equal(textos['t0-0.txt'], 'Huele increíble');
});


test('vitrina: una escena con imagen de relleno usa el fondo de la marca (también el PNG hecho de un SVG de relleno)', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'video-relleno-'));
  try {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>placeholder image</text></svg>';
    fs.writeFileSync(path.join(raiz, 'demo-1.svg'), svg);
    fs.writeFileSync(path.join(raiz, 'demo-1.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(path.join(raiz, 'foto.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
    assert.equal(esImagenDeRelleno(path.join(raiz, 'demo-1.svg')), true);
    assert.equal(esImagenDeRelleno(path.join(raiz, 'demo-1.png')), true);
    assert.equal(esImagenDeRelleno(path.join(raiz, 'foto.jpg')), false);
    fs.writeFileSync(path.join(raiz, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>');
    assert.equal(esImagenDeRelleno(path.join(raiz, 'logo.svg')), false);
  } finally {
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});
