// ============================================================
// Reset Enterprise — Efectos visuales (efectos.js)
// Estilo editorial: verde bosque #0D2318, crema #F9F7F2, dorado #C5A059
// Efectos: Orb (partículas), BlurText, SpotlightCard, ClickSpark, Reveal, Focus.
// Sin dependencias externas, carga diferida (defer).
// ============================================================

(() => {
  'use strict';

  // Configuración
  const CONFIG = {
    orb: {
      cantidad: 25,
      color: 'rgba(197, 160, 89, 0.18)', // dorado con transparencia
      colorHover: 'rgba(197, 160, 89, 0.4)',
      minRadio: 1.5,
      maxRadio: 4,
      velocidad: 0.4,
      conexionDistancia: 140
    },
    blurText: {
      intensidadInicial: 8,
      intensidadFinal: 0,
      duracion: 800
    },
    spotlight: {
      radio: 180,
      color: 'rgba(197, 160, 89, 0.08)',
      colorHover: 'rgba(197, 160, 89, 0.15)'
    },
    spark: {
      particulas: 8,
      color: 'rgba(197, 160, 89, 0.9)',
      duracion: 500
    },
    reveal: {
      threshold: 0.1,
      rootMargin: '0px 0px -50px 0px'
    },
    performance: {
      maxFPS: 60,
      reduzirEnMovil: true
    }
  };

  // Estado
  let orbCanvas = null;
  let orbCtx = null;
  let orbs = [];
  let orbAnimationId = null;
  let observer = null;
  let prefiereReducido = false;
  let mouseX = -9999;
  let mouseY = -9999;

  // --- Utilidades ---

  function aleatorio(min, max) {
    return Math.random() * (max - min) + min;
  }

  function detectarPreferencias() {
    prefiereReducido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return prefiereReducido;
  }

  function esMovil() {
    return window.innerWidth < 768;
  }

  // ============================================================
  // EFECTO 1: ORB — Partículas conectadas con líneas sutiles
  // ============================================================

  function crearOrb() {
    return {
      x: aleatorio(0, window.innerWidth),
      y: aleatorio(0, window.innerHeight),
      radio: aleatorio(CONFIG.orb.minRadio, CONFIG.orb.maxRadio),
      vx: aleatorio(-CONFIG.orb.velocidad, CONFIG.orb.velocidad),
      vy: aleatorio(-CONFIG.orb.velocidad, CONFIG.orb.velocidad),
      color: CONFIG.orb.color,
      colorOriginal: CONFIG.orb.color
    };
  }

  function inicializarOrb() {
    if (detectarPreferencias() || (CONFIG.performance.reducirEnMovil && esMovil())) {
      return false;
    }

    // Solo inicializar si hay elementos con data-efecto="orb"
    if (!document.querySelector('[data-efecto="orb"]')) {
      return false;
    }

    orbCanvas = document.createElement('canvas');
    orbCanvas.className = 'efectos-canvas orb-canvas';
    orbCanvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(orbCanvas);
    orbCtx = orbCanvas.getContext('2d');

    redimensionarOrbCanvas();
    window.addEventListener('resize', redimensionarOrbCanvas, { passive: true });

    // Track mouse for hover attraction
    document.addEventListener('mousemove', e => {
      mouseX = e.clientX;
      mouseY = e.clientY;
    }, { passive: true });

    orbs = Array.from({ length: CONFIG.orb.cantidad }, crearOrb);
    animarOrbs();

    return true;
  }

  function redimensionarOrbCanvas() {
    if (!orbCanvas) return;
    orbCanvas.width = window.innerWidth;
    orbCanvas.height = window.innerHeight;
  }

  function animarOrbs() {
    if (!orbCtx || detectarPreferencias()) return;

    orbCtx.clearRect(0, 0, orbCanvas.width, orbCanvas.height);

    // Dibujar conexiones entre orbs cercanos
    orbCtx.strokeStyle = 'rgba(197, 160, 89, 0.06)';
    orbCtx.lineWidth = 0.5;

    for (let i = 0; i < orbs.length; i++) {
      const a = orbs[i];
      for (let j = i + 1; j < orbs.length; j++) {
        const b = orbs[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < CONFIG.orb.conexionDistancia) {
          orbCtx.globalAlpha = 1 - dist / CONFIG.orb.conexionDistancia;
          orbCtx.beginPath();
          orbCtx.moveTo(a.x, a.y);
          orbCtx.lineTo(b.x, b.y);
          orbCtx.stroke();
        }
      }
    }
    orbCtx.globalAlpha = 1;

    // Actualizar y dibujar orbs
    orbs.forEach(o => {
      // Atracción suave hacia el mouse
      const dx = mouseX - o.x;
      const dy = mouseY - o.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 300 && dist > 0) {
        const fuerza = (300 - dist) / 300 * 0.02;
        o.vx += (dx / dist) * fuerza;
        o.vy += (dy / dist) * fuerza;
      }

      o.x += o.vx;
      o.y += o.vy;

      // Rebote en bordes
      if (o.x <= o.radio || o.x >= orbCanvas.width - o.radio) o.vx *= -1;
      if (o.y <= o.radio || o.y >= orbCanvas.height - o.radio) o.vy *= -1;

      // Amortiguamiento
      o.vx *= 0.995;
      o.vy *= 0.995;

      orbCtx.beginPath();
      orbCtx.arc(o.x, o.y, o.radio, 0, Math.PI * 2);
      orbCtx.fillStyle = o.color;
      orbCtx.fill();
    });

    orbAnimationId = requestAnimationFrame(animarOrbs);
  }

  function limpiarOrb() {
    if (orbAnimationId) {
      cancelAnimationFrame(orbAnimationId);
      orbAnimationId = null;
    }
    if (orbCanvas) {
      orbCanvas.remove();
      orbCanvas = null;
      orbCtx = null;
    }
  }

  // ============================================================
  // EFECTO 2: BLURTEXT — Animación de entrada + realce al hover
  // ============================================================

  function inicializarBlurText() {
    const elementos = document.querySelectorAll('[data-efecto="blur-text"]');
    if (!elementos.length) return;

    // Respetar prefers-reduced-motion
    if (detectarPreferencias()) {
      elementos.forEach(el => {
        el.style.filter = 'none';
        el.style.opacity = '1';
        el.style.transform = 'translateY(0)';
      });
      return;
    }

    // Configuración de animación de entrada
    const ENTRADA_DURACION = 650;
    const ENTRADA_EASING = 'cubic-bezier(0.16, 1, 0.3, 1)';

    // IntersectionObserver para animar al entrar en viewport
    const observer = new IntersectionObserver((entradas) => {
      entradas.forEach(entrada => {
        if (entrada.isIntersecting) {
          const el = entrada.target;
          // Estado inicial
          el.style.filter = 'blur(6px)';
          el.style.opacity = '0.25';
          el.style.transform = 'translateY(4px)';
          el.style.transition = `filter ${ENTRADA_DURACION}ms ${ENTRADA_EASING}, opacity ${ENTRADA_DURACION}ms ${ENTRADA_EASING}, transform ${ENTRADA_DURACION}ms ${ENTRADA_EASING}`;

          // Forzar reflow
          void el.offsetWidth;

          // Animar a estado final
          requestAnimationFrame(() => {
            el.style.filter = 'blur(0px)';
            el.style.opacity = '1';
            el.style.transform = 'translateY(0)';
          });

          // Limpiar filter después de la animación para texto perfectamente nítido
          setTimeout(() => {
            el.style.filter = 'none';
            el.style.transition = '';
          }, ENTRADA_DURACION + 50);

          observer.unobserve(el);
        }
      });
    }, {
      threshold: 0.1,
      rootMargin: '0px 0px -50px 0px'
    });

    elementos.forEach(el => observer.observe(el));

    // Guardar observer para limpieza si se necesita
    window.RESET_EFECTOS = window.RESET_EFECTOS || {};
    window.RESET_EFECTOS._blurTextObserver = observer;
  }

  // ============================================================
  // EFECTO 3: SPOTLIGHTCARD — Brillo radial que sigue al cursor
  // ============================================================

  function inicializarSpotlight() {
    const tarjetas = document.querySelectorAll('[data-efecto="spotlight"]');
    if (!tarjetas.length) return;

    tarjetas.forEach(tarjeta => {
      tarjeta.style.position = 'relative';
      tarjeta.style.overflow = 'hidden';

      // Crear capa de spotlight
      const spotlight = document.createElement('div');
      spotlight.className = 'spotlight-layer';
      spotlight.style.cssText = `
        position: absolute;
        inset: 0;
        pointer-events: none;
        background: radial-gradient(circle at var(--mx, 50%) var(--my, 50%), ${CONFIG.spotlight.colorHover} 0%, transparent 70%);
        opacity: 0;
        transition: opacity 0.3s ease;
        border-radius: inherit;
      `;
      tarjeta.appendChild(spotlight);

      tarjeta.addEventListener('mousemove', e => {
        if (detectarPreferencias()) return;
        const rect = tarjeta.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        spotlight.style.setProperty('--mx', x + 'px');
        spotlight.style.setProperty('--my', y + 'px');
        spotlight.style.opacity = '1';
      });

      tarjeta.addEventListener('mouseleave', () => {
        spotlight.style.opacity = '0';
      });
    });
  }

  // ============================================================
  // EFECTO 4: CLICKSPARK — Chispas al hacer click en botones
  // ============================================================

  function inicializarClickSpark() {
    document.addEventListener('click', e => {
      const boton = e.target.closest('[data-efecto="spark"], .btn, button, .btn-primary, .btn-secondary, .cta-sticky');
      if (!boton || boton.disabled || !boton.matches('[data-efecto="spark"], .btn, button, .btn-primary, .btn-secondary, .cta-sticky')) return;

      for (let i = 0; i < CONFIG.spark.particulas; i++) {
        const spark = document.createElement('span');
        spark.className = 'click-spark';
        const angle = (Math.PI * 2 * i) / CONFIG.spark.particulas + Math.random() * 0.5;
        const velocity = 30 + Math.random() * 40;
        const size = 3 + Math.random() * 4;

        spark.style.cssText = `
          position: absolute;
          width: ${size}px;
          height: ${size}px;
          border-radius: 50%;
          background: ${CONFIG.spark.color};
          pointer-events: none;
          left: ${e.clientX - boton.getBoundingClientRect().left}px;
          top: ${e.clientY - boton.getBoundingClientRect().top}px;
          transform: translate(-50%, -50%);
          animation: spark-anim ${CONFIG.spark.duracion}ms ease-out forwards;
          --angle: ${angle}rad;
          --velocity: ${velocity}px;
        `;

        boton.style.position = 'relative';
        boton.style.overflow = 'visible';
        boton.appendChild(spark);

        spark.addEventListener('animationend', () => spark.remove());
      }
    });

    // Estilos para spark animation
    if (!document.getElementById('efectos-spark-style')) {
      const style = document.createElement('style');
      style.id = 'efectos-spark-style';
      style.textContent = `
        @keyframes spark-anim {
          0% { transform: translate(-50%, -50%) rotate(var(--angle)) translateX(0); opacity: 1; }
          100% { transform: translate(-50%, -50%) rotate(var(--angle)) translateX(var(--velocity)); opacity: 0; }
        }
      `;
      document.head.appendChild(style);
    }
  }

  // ============================================================
  // REVEAL ON SCROLL (IntersectionObserver)
  // ============================================================

  function inicializarReveal() {
    if (detectarPreferencias()) {
      document.querySelectorAll('.reveal').forEach(el => el.classList.add('visible'));
      return;
    }

    const opciones = {
      threshold: CONFIG.reveal.threshold,
      rootMargin: CONFIG.reveal.rootMargin
    };

    observer = new IntersectionObserver((entradas) => {
      entradas.forEach(entrada => {
        if (entrada.isIntersecting) {
          entrada.target.classList.add('visible');
          observer.unobserve(entrada.target);
        }
      });
    }, opciones);

    document.querySelectorAll('.reveal').forEach(el => observer.observe(el));
  }

  function limpiarReveal() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  // ============================================================
  // FOCUS VISIBLE POLYFILL
  // ============================================================

  function inicializarFocusVisible() {
    if ('focusVisible' in document.documentElement) return;

    let hadKeyboardEvent = true;
    let hadFocusVisibleRecently = false;
    let hadFocusVisibleRecentlyTimeout = null;

    const inputTypesWhitelist = {
      text: true, search: true, url: true, tel: true, email: true,
      password: true, number: true, date: true, month: true,
      week: true, time: true, datetime: true, 'datetime-local': true
    };

    function focusTriggersKeyboardModality(e) {
      const type = e.type;
      const tag = e.target.tagName.toLowerCase();
      if (type === 'keydown' && (e.metaKey || e.altKey || e.ctrlKey)) return true;
      if (tag === 'input' && inputTypesWhitelist[e.target.type] && type === 'focus') return false;
      if (tag === 'textarea' && type === 'focus') return false;
      if (e.target.isContentEditable && type === 'focus') return false;
      return type === 'keydown';
    }

    function handleKeyDown(e) {
      if (focusTriggersKeyboardModality(e)) hadKeyboardEvent = true;
    }

    function handlePointerDown() { hadKeyboardEvent = false; }

    function handleFocus(e) {
      if (hadKeyboardEvent || hadFocusVisibleRecently) e.target.classList.add('focus-visible');
    }

    function handleBlur(e) { e.target.classList.remove('focus-visible'); }

    function handleFocusVisible(e) {
      hadFocusVisibleRecently = true;
      hadFocusVisibleRecentlyTimeout = setTimeout(() => { hadFocusVisibleRecently = false; }, 100);
      e.target.classList.add('focus-visible');
    }

    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('touchstart', handlePointerDown, true);
    document.addEventListener('focus', handleFocus, true);
    document.addEventListener('blur', handleBlur, true);
    document.addEventListener('focus-visible', handleFocusVisible, true);

    window.addEventListener('beforeunload', () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('mousedown', handlePointerDown, true);
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('touchstart', handlePointerDown, true);
      document.removeEventListener('focus', handleFocus, true);
      document.removeEventListener('blur', handleBlur, true);
      document.removeEventListener('focus-visible', handleFocusVisible, true);
    });
  }

  // ============================================================
  // INICIALIZACIÓN PRINCIPAL
  // ============================================================

  function init() {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
      return;
    }

    detectarPreferencias();

    // Inicializar los 4 efectos + reveal + focus
    inicializarOrb();
    inicializarBlurText();
    inicializarSpotlight();
    inicializarClickSpark();
    inicializarReveal();
    inicializarFocusVisible();

    // Manejar cambio de preferencia de movimiento reducido
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    mediaQuery.addEventListener?.('change', e => {
      prefiereReducido = e.matches;
      if (prefiereReducido) {
        limpiarOrb();
        limpiarReveal();
        document.querySelectorAll('.reveal').forEach(el => el.classList.add('visible'));
      } else {
        inicializarOrb();
        inicializarReveal();
      }
    });

    window.addEventListener('beforeunload', () => {
      limpiarOrb();
      limpiarReveal();
    });
  }

  // API pública
  window.RESET_EFECTOS = {
    reiniciar: () => { limpiarOrb(); limpiarReveal(); init(); },
    desactivarOrb: limpiarOrb,
    activarOrb: inicializarOrb
  };

  init();
})();