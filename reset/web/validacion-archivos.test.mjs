// Pruebas de reset/web/validacion-archivos.js (node --test las incluye vía reset/**/*.test.mjs).
// La librería es un script clásico sin dependencias: se carga con createRequire.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const V = require('./validacion-archivos.js');

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(100, 3)]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(100, 4)]);

test('detecta imágenes por firma (jpg, png, webp)', () => {
  assert.equal(V.detectarTipo(JPG), 'imagen');
  assert.equal(V.detectarTipo(PNG), 'imagen');
  assert.equal(V.detectarTipo(WEBP), 'imagen');
  assert.equal(V.detectarTipo(new Uint8Array(JPG)), 'imagen');
});

test('detecta pdf por la firma %PDF-', () => {
  assert.equal(V.detectarTipo(PDF), 'pdf');
  assert.equal(V.detectarTipo('%PDF-1.4 resto'), 'pdf');
});

test('detecta markdown como texto plano', () => {
  assert.equal(V.detectarTipo('# Mi nota\n\n- Uno\n- Dos'), 'markdown');
  assert.equal(V.detectarTipo('\uFEFF# Con BOM'), 'markdown');
  assert.equal(V.detectarTipo('   \n  texto con espacios'), 'markdown');
});

test('rechaza lo que no es ni imagen, ni pdf, ni texto', () => {
  assert.equal(V.detectarTipo(Buffer.from([0x00, 0x01, 0x02, 0x00])), null);
  assert.equal(V.detectarTipo(Buffer.alloc(0)), null);
  assert.equal(V.detectarTipo(null), null);
  // Binario con muchos controles (p. ej. un .exe renombrado)
  const exe = Buffer.alloc(200, 0x07);
  assert.equal(V.detectarTipo(exe), null);
});

test('rechaza texto que empieza con < (html/svg/xml llevan script)', () => {
  assert.equal(V.detectarTipo('<svg onload="alert(1)"/>'), null);
  assert.equal(V.detectarTipo('<html><script>alert(1)</script>'), null);
  assert.equal(V.detectarTipo('   <div>hola</div>'), null);
  // Un '<' en medio del texto sí es markdown válido
  assert.equal(V.detectarTipo('a < b y 3 < 4'), 'markdown');
});

test('validarArchivo aplica el límite por tipo', () => {
  const grande = (tipo, bytesExtra) => Buffer.concat([tipo, Buffer.alloc(bytesExtra, 9)]);
  assert.equal(V.validarArchivo({ nombre: 'a.jpg', datos: JPG }).ok, true);
  assert.equal(V.validarArchivo({ nombre: 'doc.pdf', datos: PDF }).ok, true);
  assert.equal(V.validarArchivo({ nombre: 'nota.md', datos: '# hola' }).ok, true);

  const img = V.validarArchivo({ nombre: 'a.jpg', datos: grande(JPG.subarray(0, 3), V.LIMITE_IMAGEN) });
  assert.equal(img.ok, false);
  assert.equal(img.error.codigo, 'ARCHIVO_DEMASIADO_GRANDE');
  assert.match(img.error.mensaje, /imagen supera/);

  const pdf = V.validarArchivo({ nombre: 'd.pdf', datos: grande(PDF.subarray(0, 5), V.LIMITE_PDF) });
  assert.equal(pdf.ok, false);
  assert.match(pdf.error.mensaje, /pdf supera/);

  const md = V.validarArchivo({ nombre: 'n.md', datos: grande(Buffer.from('#'), V.LIMITE_MARKDOWN) });
  assert.equal(md.ok, false);
  assert.match(md.error.mensaje, /markdown supera/);

  // En el límite exacto se acepta
  assert.equal(V.validarArchivo({ nombre: 'b.jpg', datos: Buffer.concat([JPG.subarray(0, 3), Buffer.alloc(V.LIMITE_IMAGEN - 3, 1)]) }).ok, true);
});

test('validarArchivo rechaza tipos no aceptados y nombres vacíos', () => {
  const svg = V.validarArchivo({ nombre: 'x.svg', datos: Buffer.from('<svg/>') });
  assert.equal(svg.ok, false);
  assert.equal(svg.error.codigo, 'TIPO_NO_PERMITIDO');
  const sinNombre = V.validarArchivo({ nombre: '../../', datos: JPG });
  assert.equal(sinNombre.ok, false);
  assert.equal(sinNombre.error.codigo, 'NOMBRE_INVALIDO');
});

test('sanearNombre quita carpetas, controles y limita a 100', () => {
  assert.equal(V.sanearNombre('C:\\Users\\x\\foto.jpg'), 'foto.jpg');
  assert.equal(V.sanearNombre('../../etc/paswd'), 'paswd');
  assert.equal(V.sanearNombre('a\u0000b\u001fc.txt'), 'abc.txt');
  assert.equal(V.sanearNombre('x'.repeat(150)).length, 100);
  assert.equal(V.sanearNombre(null), '');
});

test('renderMarkdownSeguro escapa todo el HTML antes de aplicar formato', () => {
  const html = V.renderMarkdownSeguro('<script>alert(1)</script>\n<img src=x onerror=alert(1)>');
  assert.equal(html.includes('<script'), false);
  assert.equal(html.includes('<img'), false);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img/);
});

test('renderMarkdownSeguro solo enlaza http/https y con rel seguro', () => {
  const html = V.renderMarkdownSeguro('[sitio](https://ejemplo.com/p) y [malo](javascript:alert(1)) y [data](data:text/html,x)');
  assert.match(html, /href="https:\/\/ejemplo\.com\/p" target="_blank" rel="noopener noreferrer"/);
  assert.equal(html.includes('href="javascript:'), false);
  assert.equal(html.includes('href="data:'), false);
  // El texto del enlace y la url maliciosa quedan como texto visible (escapado)
  assert.match(html, /malo \(javascript:alert\(1\)\)/);
});

test('renderMarkdownSeguro aplica títulos, listas, negrita, código y citas', () => {
  const html = V.renderMarkdownSeguro('# Título\n\n**negrita** y `código`\n\n- uno\n- dos\n\n> cita\n\n```\n<b>raw</b>\n```');
  assert.match(html, /<h4 class="md-titulo">Título<\/h4>/);
  assert.match(html, /<strong>negrita<\/strong>/);
  assert.match(html, /<code>código<\/code>/);
  assert.match(html, /<ul class="md-lista"><li>uno<\/li><li>dos<\/li><\/ul>/);
  assert.match(html, /<blockquote class="md-cita">cita<\/blockquote>/);
  // El bloque de código conserva el contenido escapado, sin etiquetas
  assert.match(html, /<pre class="md-code"><code>&lt;b&gt;raw&lt;\/b&gt;<\/code><\/pre>/);
});

test('formatearBytes muestra B, KB y MB legibles', () => {
  assert.equal(V.formatearBytes(512), '512 B');
  assert.equal(V.formatearBytes(2048), '2 KB');
  assert.equal(V.formatearBytes(3 * 1024 * 1024), '3,0 MB');
});