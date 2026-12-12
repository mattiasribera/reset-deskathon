/**
 * Server-only store in the secrets folder: users, Google connections (refresh
 * tokens encrypted with the tokens key), one orders sheet per business per
 * user, which user and sheet each mission belongs to, and order counters.
 * One JSON file, rewritten atomically (temp file + rename) with mode 600.
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { asegurarDirSecretos, cifrar, descifrar } from './secretos';

export interface Usuario { id: string; proveedor: 'google' | 'github'; sub: string; email: string; nombre: string }

interface Datos {
  usuarios: Record<string, Usuario>;
  conexiones: Record<string, string>;
  hojas: Record<string, Record<string, string>>;
  trabajos: Record<string, { usuarioId: string; spreadsheetId: string | null }>;
  contadores: Record<string, number>;
}

const ALFABETO = 'abcdefghijklmnopqrstuvwxyz0123456789';

export class Almacen {
  private readonly archivo: string;
  private datos: Datos;

  constructor(private readonly dir: string, private readonly claveTokens: Buffer) {
    this.archivo = join(dir, 'almacen.json');
    this.datos = this.leer();
  }

  private leer(): Datos {
    const vacio: Datos = { usuarios: {}, conexiones: {}, hojas: {}, trabajos: {}, contadores: {} };
    let texto: string;
    try {
      texto = readFileSync(this.archivo, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return vacio;
      throw e;
    }
    try {
      return { ...vacio, ...(JSON.parse(texto) as Partial<Datos>) };
    } catch {
      // Never overwrite a store we cannot read: keep it aside for a person to recover.
      const apartado = `${this.archivo}.corrupto-${Date.now()}`;
      renameSync(this.archivo, apartado);
      console.error(`[almacen] unreadable store moved to ${apartado}; starting empty`);
      return vacio;
    }
  }

  private guardar(): void {
    asegurarDirSecretos(this.dir);
    const tmp = `${this.archivo}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.datos, null, 2) + '\n', { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.archivo);
  }

  usuario(proveedor: Usuario['proveedor'], sub: string, email: string, nombre: string): Usuario {
    const previo = Object.values(this.datos.usuarios).find((u) => u.proveedor === proveedor && u.sub === sub);
    const id = previo?.id ?? 'usr_' + Array.from(randomBytes(10), (b) => ALFABETO[b % ALFABETO.length]).join('');
    const u: Usuario = { id, proveedor, sub, email, nombre };
    this.datos.usuarios[id] = u;
    this.guardar();
    return u;
  }

  usuarioPorId(id: string): Usuario | null {
    return Object.hasOwn(this.datos.usuarios, id) ? this.datos.usuarios[id] : null;
  }

  guardarConexion(usuarioId: string, refreshToken: string): void {
    this.datos.conexiones[usuarioId] = cifrar(this.claveTokens, refreshToken);
    this.guardar();
  }

  refreshDe(usuarioId: string): string | null {
    const sobre = Object.hasOwn(this.datos.conexiones, usuarioId) ? this.datos.conexiones[usuarioId] : null;
    return sobre ? descifrar(this.claveTokens, sobre) : null;
  }

  borrarConexion(usuarioId: string): void {
    delete this.datos.conexiones[usuarioId];
    this.guardar();
  }

  hoja(usuarioId: string, claveNegocio: string): string | null {
    return this.datos.hojas[usuarioId]?.[claveNegocio] ?? null;
  }

  guardarHoja(usuarioId: string, claveNegocio: string, spreadsheetId: string): void {
    (this.datos.hojas[usuarioId] ??= {})[claveNegocio] = spreadsheetId;
    this.guardar();
  }

  vincularTrabajo(trabajoId: string, usuarioId: string, spreadsheetId: string | null): void {
    this.datos.trabajos[trabajoId] = { usuarioId, spreadsheetId };
    this.guardar();
  }

  trabajo(trabajoId: string): { usuarioId: string; spreadsheetId: string | null } | null {
    return Object.hasOwn(this.datos.trabajos, trabajoId) ? this.datos.trabajos[trabajoId] : null;
  }

  trabajosDe(usuarioId: string): string[] {
    return Object.entries(this.datos.trabajos).filter(([, t]) => t.usuarioId === usuarioId).map(([id]) => id);
  }

  siguientePedido(trabajoId: string): number {
    const n = (this.datos.contadores[trabajoId] ?? 0) + 1;
    this.datos.contadores[trabajoId] = n;
    this.guardar();
    return n;
  }
}
