# Reset Enterprise en Deska

## Cargar el panel

1. Desde la raíz del repo, ejecuta `node panel/empaquetar.mjs` con Node.js 22 o posterior. El script genera `panel/web/` a partir de la web del consumidor y los recursos de la demo.
2. En la biblioteca de paneles de Deska, abre **Build a panel → Load a folder** y selecciona `panel/`, que contiene `panel.json`.
3. Abre **Reset Enterprise** y permite **Open links** si Deska lo solicita. Al abrir por primera vez un resultado, acepta el acceso a `reset.stupdsscz.com` si aparece la confirmación del sitio.

`panel/web/` se genera localmente. Si cambias de revisión del repo, vuelve a ejecutar el comando antes de cargar la carpeta.

## Probar una campaña

1. Ingresa **Perfumes Aurora**, sector **Perfumería**, país **Bolivia**, mercado **Santa Cruz**, moneda **BOB** y producto **Perfume de 50 ml**.
2. Ingresa **60** como costo unitario, **25** como otros costos unitarios, **1000** como presupuesto de marketing y **40** como margen objetivo. Selecciona una foto de la galería y pulsa **Preparar mi campaña**.
3. Comprueba que aparecen eventos en la línea de tiempo dentro de Deska. Cuando termine, pulsa **Ver resultados**. Deska abre el paquete público de la campaña en el navegador. Comprueba que se puedan consultar los entregables de la campaña desde esa página.
4. Para la entrega del sprint, guarda una captura del panel con la línea de tiempo y el botón **Ver resultados** visible.

El panel se conecta por HTTPS a `reset.stupdsscz.com`. El servicio público debe estar operativo y responder con `Access-Control-Allow-Origin: *` a las consultas del panel desde el sandbox. [Referencia del sandbox de Deska](https://deska.dev/docs/panel-sandbox).
