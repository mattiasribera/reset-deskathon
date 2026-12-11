/**
 * Servicio WhatsApp Business - Reset Enterprise
 * Motor: @whiskeysockets/baileys
 * Gestiona sesión, QR, mensajes entrantes y respuestas automáticas con catálogo
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  isJidBroadcast,
  fetchLatestBaileysVersion,
  Browsers
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SESION_DIR = path.join(__dirname, '.sesion-wa');
const CONFIG_FILE = path.join(__dirname, 'config-tienda.json');
const noop = () => {};
const loggerSilencioso = {
  level: 'silent',
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: console.error,
  fatal: console.error,
  child: () => loggerSilencioso
};

export const ESTADOS = {
  DESCONECTADO: 'desconectado',
  ESPERANDO_QR: 'esperando_qr',
  CONECTADO: 'conectado',
  ERROR: 'error'
};

class ServicioWhatsApp {
  constructor() {
    this.socket = null;
    this.estado = ESTADOS.DESCONECTADO;
    this.qrDataUrl = null;
    this.numeroConectado = null;
    this.config = this.cargarConfig();
    this.listeners = new Set();
    this.error = null;
    this.connectionFailureAttempts = 0;
    this.hasPreviousSession = false;
    this.connectionCycleStarted = false;
  }

  cargarConfig() {
    try {
      const data = fs.readFileSync(CONFIG_FILE, 'utf8');
      return JSON.parse(data);
    } catch {
      return {
        nombre_tienda: 'Mi Tienda',
        telefono_referencia: '',
        mensaje_bienvenida: '¡Hola! Bienvenido.',
        catalogo: [],
        activo: false,
        enlace_compra: ''
      };
    }
  }

  async guardarConfig(nuevaConfig) {
    this.config = { ...this.config, ...nuevaConfig, actualizado_en: new Date().toISOString() };
    await fs.writeFile(CONFIG_FILE, JSON.stringify(this.config, null, 2), 'utf8');
    this.notificarCambio();
    return this.config;
  }

  notificarCambio() {
    this.listeners.forEach(cb => cb(this.obtenerEstadoPublico()));
  }

  suscribir(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  obtenerEstadoPublico() {
    return {
      estado: this.estado,
      qrDataUrl: this.qrDataUrl,
      numero: this.numeroConectado,
      config: this.config,
      error: this.error
    };
  }

  async iniciar() {
    if (this.socket) return this.obtenerEstadoPublico();

    this.error = null;
    this.estado = ESTADOS.ESPERANDO_QR;
    this.notificarCambio();

    try {
      await fs.mkdir(SESION_DIR, { recursive: true });
      if (!this.connectionCycleStarted) {
        this.connectionFailureAttempts = 0;
        try {
          await fs.access(path.join(SESION_DIR, 'creds.json'));
          this.hasPreviousSession = true;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          this.hasPreviousSession = false;
        }
        this.connectionCycleStarted = true;
      }

      const { state, saveCreds } = await useMultiFileAuthState(SESION_DIR);
      const { version } = await fetchLatestBaileysVersion();

      this.socket = makeWASocket({
        auth: state,
        version,
        printQRInTerminal: false,
        logger: loggerSilencioso,
        browser: Browsers.ubuntu('Chrome')
      });

      this.socket.ev.on('creds.update', saveCreds);

      this.socket.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          this.generarQR(qr);
        }

        if (connection === 'open') {
          this.estado = ESTADOS.CONECTADO;
          this.numeroConectado = this.socket.user?.id?.split(':')[0] || 'desconocido';
          this.error = null;
          this.connectionFailureAttempts = 0;
          this.hasPreviousSession = true;
          this.notificarCambio();
          console.log(`[WhatsApp] Conectado como ${this.numeroConectado}`);
        } else if (connection === 'close') {
          const err = lastDisconnect?.error;
          const statusCode = err?.output?.statusCode;
          const errorMessage = err?.message || 'desconocido';
          const loggedOut = statusCode === 401 || statusCode === DisconnectReason.loggedOut;
          const connectionFailure = /connection failure/i.test(errorMessage);
          let stopRetrying = loggedOut;

          if (loggedOut) {
            this.error = errorMessage;
          } else if (connectionFailure && !this.hasPreviousSession) {
            this.connectionFailureAttempts += 1;
            if (this.connectionFailureAttempts >= 3) {
              stopRetrying = true;
              this.error = `${errorMessage} (3 intentos sin sesión previa)`;
            }
          }

          this.qrDataUrl = null;
          this.numeroConectado = null;
          this.socket = null;

          if (stopRetrying) {
            try {
              await fs.rm(SESION_DIR, { recursive: true, force: true });
              this.hasPreviousSession = false;
            } catch (cleanupError) {
              this.error = `${this.error || errorMessage}; no se pudo limpiar la sesión: ${cleanupError.message}`;
            }
            this.estado = ESTADOS.ERROR;
            this.connectionCycleStarted = false;
          } else {
            this.estado = ESTADOS.DESCONECTADO;
          }

          this.notificarCambio();
          console.log(`[WhatsApp] Desconectado: ${errorMessage}`);
          if (!stopRetrying) {
            setTimeout(() => this.iniciar(), 5000);
          }
        }
      });

      this.socket.ev.on('messages.upsert', async ({ messages }) => {
        for (const msg of messages) {
          if (msg.key.fromMe || msg.key.remoteJid?.endsWith('@g.us')) continue;
          await this.procesarMensajeEntrante(msg);
        }
      });

    } catch (error) {
      this.socket = null;
      this.estado = ESTADOS.ERROR;
      this.error = error.message;
      this.connectionCycleStarted = false;
      this.notificarCambio();
      console.error('[WhatsApp] Error al iniciar:', error);
    }

    return this.obtenerEstadoPublico();
  }

  async generarQR(qrString) {
    try {
      this.qrDataUrl = await QRCode.toDataURL(qrString, {
        width: 256,
        margin: 2,
        color: { dark: '#0D2318', light: '#F9F7F2' }
      });
      this.estado = ESTADOS.ESPERANDO_QR;
      this.notificarCambio();
    } catch (error) {
      console.error('[WhatsApp] Error generando QR:', error);
    }
  }

  async procesarMensajeEntrante(msg) {
    if (!this.config.activo) return;

    const texto = msg.message?.conversation || msg.message?.extendedTextMessage?.text || '';
    if (!texto) return;

    const respuesta = this.generarRespuesta(texto.trim().toLowerCase());
    if (!respuesta) return;

    try {
      await this.socket.sendMessage(msg.key.remoteJid, { text: respuesta });
      console.log(`[WhatsApp] Respuesta enviada a ${msg.key.remoteJid}`);
    } catch (error) {
      console.error('[WhatsApp] Error enviando respuesta:', error);
    }
  }

  generarRespuesta(texto) {
    const { catalogo, nombre_tienda, mensaje_bienvenida, enlace_compra } = this.config;

    // Saludos
    if (['hola', 'buenos dias', 'buenas tardes', 'buenas noches', 'hi', 'hello'].some(s => texto.includes(s))) {
      return mensaje_bienvenida;
    }

    // Catálogo
    if (['catalogo', 'catalogo', 'productos', 'que tienen', 'que venden'].some(s => texto.includes(s))) {
      if (!catalogo.length) return 'Aún no tenemos productos en el catálogo.';
      let resp = `📋 *Catálogo de ${nombre_tienda}*\n\n`;
      catalogo.filter(p => p.disponible).forEach((p, i) => {
        resp += `${i + 1}. *${p.nombre}* — ${p.moneda} ${p.precio}\n   ${p.descripcion}\n\n`;
      });
      resp += `Escribe *PRECIO [número]* para más detalles o *COMPRAR [número]* para pedir.`;
      return resp;
    }

    // Precios
    if (['precios', 'precio', 'cuanto cuesta', 'cuanto sale'].some(s => texto.includes(s))) {
      if (!catalogo.length) return 'Sin catálogo cargado.';
      let resp = `💰 *Lista de precios - ${nombre_tienda}*\n\n`;
      catalogo.filter(p => p.disponible).forEach(p => {
        resp += `• ${p.nombre}: ${p.moneda} ${p.precio}\n`;
      });
      resp += `\nEscribe *COMPRAR [número]* para pedir.`;
      return resp;
    }

    // Comprar
    const matchComprar = texto.match(/comprar\s+(\d+)/);
    if (matchComprar || texto.startsWith('comprar ')) {
      const idx = matchComprar ? parseInt(matchComprar[1]) - 1 : parseInt(texto.replace('comprar', '').trim()) - 1;
      const productos = catalogo.filter(p => p.disponible);
      if (idx >= 0 && idx < productos.length) {
        const p = productos[idx];
        return `✅ *Pedido: ${p.nombre}*\n\nPrecio: ${p.moneda} ${p.precio}\n\nPara confirmar tu pedido, escríbenos al ${this.config.telefono_referencia} o usa nuestro enlace:\n${enlace_compra}\n\n¡Gracias por elegir ${this.config.nombre_tienda}!`;
      }
      return 'Número de producto inválido. Escribe *CATALOGO* para ver las opciones.';
    }

    // Detalle de producto
    const matchPrecio = texto.match(/precio\s+(\d+)/);
    if (matchPrecio) {
      const idx = parseInt(matchPrecio[1]) - 1;
      const productos = catalogo.filter(p => p.disponible);
      if (idx >= 0 && idx < productos.length) {
        const p = productos[idx];
        return `📦 *${p.nombre}*\n${p.descripcion}\n\n💰 Precio: ${p.moneda} ${p.precio}\n\nEscribe *COMPRAR ${idx + 1}* para pedir.`;
      }
      return 'Producto no encontrado.';
    }

    // Ayuda
    if (['ayuda', 'help', 'menu', 'opciones'].some(s => texto.includes(s))) {
      return `🤖 *Asistente de ${nombre_tienda}*\n\nComandos disponibles:\n• *HOLA* — Saludo inicial\n• *CATALOGO* — Ver productos\n• *PRECIOS* — Lista de precios\n• *COMPRAR [núm]* — Hacer pedido\n• *PRECIO [núm]* — Ver detalle\n• *AYUDA* — Esta ayuda\n\n¿En qué más te ayudo?`;
    }

    // Respuesta por defecto
    return `Gracias por tu mensaje. Escribe *AYUDA* para ver qué puedo hacer por ti, o *CATALOGO* para ver nuestros productos.`;
  }

  async desconectar() {
    if (this.socket) {
      await this.socket.logout();
      this.socket = null;
    }
    this.estado = ESTADOS.DESCONECTADO;
    this.qrDataUrl = null;
    this.numeroConectado = null;
    try {
      await fs.rm(SESION_DIR, { recursive: true, force: true });
    } catch {}
    this.notificarCambio();
  }

  async importarDeMision(resultadoJson, finanzasJson) {
    if (!resultadoJson?.entregables || !finanzasJson) return false;

    const nuevos = [];
    for (const ent of resultadoJson.entregables) {
      if (ent.tipo === 'finanzas' && finanzasJson?.viable) {
        nuevos.push({
          id: `prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          nombre: `Producto principal (${finanzasJson.moneda} ${finanzasJson.precio_propuesto})`,
          descripcion: `Precio calculado: ${finanzasJson.moneda} ${finanzasJson.precio_propuesto}. Costo variable: ${finanzasJson.costo_variable_unitario}. Margen objetivo: ${(finanzasJson.margen_objetivo * 100).toFixed(0)}%.`,
          precio: finanzasJson.precio_propuesto,
          moneda: finanzasJson.moneda,
          disponible: true
        });
      }
    }

    if (nuevos.length) {
      this.config.catalogo = [...this.config.catalogo, ...nuevos];
      await this.guardarConfig(this.config);
      return true;
    }
    return false;
  }
}

export const servicioWhatsApp = new ServicioWhatsApp();
export default servicioWhatsApp;