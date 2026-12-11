# Panel de Deska · Reset Enterprise · Oficina

Muestra dentro de Deska la oficina de Reset Enterprise en vivo: los agentes, sus escritorios y su trabajo. La oficina es la web que sirve el servidor en `https://deska.stupdsscz.com`. El panel no la copia: le pide a Deska que la muestre con `deska.embed.attach`, porque los paneles no pueden usar `<iframe>`.

Este panel acompaña a los otros dos:

- `panel/` (`reset-enterprise`): prepara la campaña y muestra el avance de una misión.
- `panel-acciones/` (`reset-enterprise-acciones`): acciones MCP para los agentes de Deska.
- `panel-oficina/` (`reset-oficina`): la oficina completa, en ejecución.

## Instalación

1. En la biblioteca de paneles de Deska, abre **Build a panel → Load a folder** y selecciona `panel-oficina/`, que contiene `panel.json`. Este panel no necesita empaquetado.
2. Abre **Reset Enterprise · Oficina**. Si Deska pregunta por los sitios `deska.stupdsscz.com` y `curly-pine-ede2.cloudflareaccess.com`, acéptalos.
3. Inicia sesión en Cloudflare Access. El código por correo (one-time PIN) debería funcionar dentro del panel, porque no sale de los hosts de `embeds`. Un login que salte a otro proveedor, como Google, no carga dentro del marco, porque ese proveedor no está en `embeds`; en ese caso, usa **Abrir en el navegador**.
4. Pega el `WEB_TOKEN` del servidor cuando la oficina lo pida.

**Recargar** vuelve a mostrar la oficina. **Abrir en el navegador** la abre fuera de Deska con `deska.openUrl`.

## Manifiesto

- `embeds`: `deska.stupdsscz.com` es la oficina. `curly-pine-ede2.cloudflareaccess.com` es la página de login de Cloudflare Access. Una página mostrada con `embeds` solo puede navegar entre los hosts de esa lista, así que sin el segundo host el login no carga. Cuando se quite Cloudflare Access, ese host se puede borrar.
- `signedInEmbeds: true`: conserva la sesión entre aperturas. Según la documentación de Deska, solo rige cuando Deska verifica esa versión del panel. Mientras tanto, o al cargar la carpeta de forma local, la página se muestra sin sesión y hay que volver a iniciarla.
- `sdk: 2`: es la versión mínima para usar `embeds`.
- Sin `network`: el panel no hace pedidos por red. La red la usa la página de la oficina.

## Límites conocidos

- El marco de Deska no permite ventanas emergentes, descargas ni acceso al portapapeles. Las funciones de la oficina que dependan de ellos no funcionan dentro del panel; usa **Abrir en el navegador**.
- Deska muestra como máximo cuatro páginas incrustadas por panel. Este panel usa una.

## Pruebas

```
node --test test/panel-oficina.test.cjs
```

Las pruebas validan el manifiesto, que la página cargue solo `oficina.js`, la llamada a `deska.embed.attach`, **Recargar**, **Abrir en el navegador** y los avisos cuando Deska rechaza el sitio o el panel se abre fuera de Deska.

Referencias: [Manifiesto de paneles](https://deska.dev/docs/panel-manifest) · [Sandbox](https://deska.dev/docs/panel-sandbox) · [SDK](https://deska.dev/docs/panel-sdk)
