// ============================================================
// Reset Enterprise — Efectos visuales (efectos.js)
// Estilo editorial: verde bosque #0D2318, crema #F9F7F2, dorado #C5A059
// Efectos: partículas canvas, reveal on scroll, hover feedback, accesibilidad.
// Sin dependencias externas, carga diferida (defer).
// ============================================================

(() => {
  'use strict';

  // Configuración
  const CONFIG = {
    particulas: {
      cantidad: 30,
      color: 'rgba(197, 160, 89, 0.15)', // dorado con transparencia
      colorHover: 'rgba(197, 160, 89, 0.4)',
      minRadio: 1,
      maxRadio: 3,
      velocidad: 0.3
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
  let canvas = null;
  let ctx = null;
  let particulas = [];
  let animationId = null;
  let observer = null;
  let prefiereReducido = false;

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

  // --- Partículas de fondo (canvas) ---

  function crearParticula() {
    return {
      x: aleatorio(0, window.innerWidth),
      y: aleatorio(0, window.innerHeight),
      radio: aleatorio(CONFIG.particulas.minRadio, CONFIG.particulas.maxRadio),
      vx: aleatorio(-CONFIG.particulas.velocidad, CONFIG.particulas.velocidad),
      vy: aleatorio(-CONFIG.particulas.velocidad, CONFIG.particulas.velocidad),
      color: CONFIG.particulas.color,
      colorOriginal: CONFIG.particulas.color
    };
  }

  function inicializarCanvas() {
    if (detectarPreferencias() || (CONFIG.performance.reducirEnMovil && esMovil())) {
      return false;
    }

    canvas = document.createElement('canvas');
    canvas.className = 'efectos-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    ctx = canvas.getContext('2d');

    redimensionarCanvas();
    window.addEventListener('resize', redimensionarCanvas, { passive: true });

    particulas = Array.from({ length: CONFIG.particulas.cantidad }, crearParticula);
    animarParticulas();

    return true;
  }

  function redimensionarCanvas() {
    if (!canvas) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }

  function animarParticulas() {
    if (!ctx || detectarPreferencias()) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    particulas.forEach(p => {
      p.x += p.vx;
      p.y += p.vy;

      // Rebote en bordes
      if (p.x <= p.radio || p.x >= canvas.width - p.radio) p.vx *= -1;
      if (p.y <= p.radio || p.y >= canvas.height - p.radio) p.vy *= -1;

      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radio, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
    });

    animationId = requestAnimationFrame(animarParticulas);
  }

  function limpiarParticulas() {
    if (animationId) {
      cancelAnimationFrame(animationId);
      animationId = null;
    }
    if (canvas) {
      canvas.remove();
      canvas = null;
      ctx = null;
    }
  }

  // --- Reveal on scroll (IntersectionObserver) ---

  function inicializarReveal() {
    if (detectarPreferencias()) {
      // Si prefiere movimiento reducido, mostrar todo directamente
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

  // --- Hover feedback para tarjetas y botones ---

  function inicializarHoverFeedback() {
    // Efecto de "ripple" en botones
    document.addEventListener('click', e => {
      const boton = e.target.closest('.btn, button, .cta-sticky, .btn-primary, .btn-secondary');
      if (!boton || boton.disabled) return;

      const ripple = document.createElement('span');
      ripple.className = 'ripple';
      ripple.style.cssText = `
        position: absolute;
        border-radius: 50%;
        background: rgba(255, 255, 255, 0.3);
        transform: scale(0);
        animation: ripple-anim 0.5s ease-out;
        pointer-events: none;
      `;

      const rect = boton.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height);
      ripple.style.width = ripple.style.height = size + 'px';
      ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
      ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';

      boton.style.position = 'relative';
      boton.style.overflow = 'hidden';
      boton.appendChild(ripple);

      ripple.addEventListener('animationend', () => ripple.remove());
    });

    // Estilos para ripple
    if (!document.getElementById('efectos-ripple-style')) {
      const style = document.createElement('style');
      style.id = 'efectos-ripple-style';
      style.textContent = `
        @keyframes ripple-anim {
          to { transform: scale(2.5); opacity: 0; }
        }
      `;
      document.head.appendChild(style);
    }
  }

  // --- Focus visible polyfill para navegadores antiguos ---

  function inicializarFocusVisible() {
    if ('focusVisible' in document.documentElement) return; // Nativo soportado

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
      if (focusTriggersKeyboardModality(e)) {
        hadKeyboardEvent = true;
      }
    }

    function handlePointerDown() {
      hadKeyboardEvent = false;
    }

    function handleFocus(e) {
      if (hadKeyboardEvent || hadFocusVisibleRecently) {
        e.target.classList.add('focus-visible');
      }
    }

    function handleBlur(e) {
      e.target.classList.remove('focus-visible');
    }

    function handleFocusVisible(e) {
      hadFocusVisibleRecently = true;
      hadFocusVisibleRecentlyTimeout = setTimeout(() => {
        hadFocusVisibleRecently = false;
      }, 100);
      e.target.classList.add('focus-visible');
    }

    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('touchstart', handlePointerDown, true);
    document.addEventListener('focus', handleFocus, true);
    document.addEventListener('blur', handleBlur, true);
    document.addEventListener('focus-visible', handleFocusVisible, true);

    // Cleanup en unload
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

  // --- Inicialización principal ---

  function init() {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
      return;
    }

    detectarPreferencias();

    // Inicializar efectos
    inicializarCanvas();
    inicializarReveal();
    inicializarHoverFeedback();
    inicializarFocusVisible();

    // Manejar cambio de preferencia de movimiento reducido
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    mediaQuery.addEventListener?.('change', e => {
      prefiereReducido = e.matches;
      if (prefiereReducido) {
        limpiarParticulas();
        document.querySelectorAll('.reveal').forEach(el => el.classList.add('visible'));
      } else {
        inicializarCanvas();
        inicializarReveal();
      }
    });

    // Limpiar al salir
    window.addEventListener('beforeunload', () => {
      limpiarParticulas();
      limpiarReveal();
    });
  }

  // Exponer API pública para testing/debugging
  window.RESET_EFECTOS = {
    reiniciar: () => {
      limpiarParticulas();
      limpiarReveal();
      init();
    },
    desactivarParticulas: limpiarParticulas,
    activarParticulas: inicializarCanvas
  };

  init();
})();