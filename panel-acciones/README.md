# Acciones de Reset Enterprise para Deska

## Instalación local

1. Desde la raíz del repo, ejecuta `node panel-acciones/empaquetar.mjs` con Node.js 22 o posterior. Se genera la carpeta `dist/reset-enterprise-acciones/` con el manifiesto, la página y el JavaScript que incluye el motor financiero.
2. En Deska, abre **Panel Library → Build a panel → Load a folder** y elige la carpeta generada. Agrega **Reset Enterprise · Acciones** al lienzo y pulsa **Calcular precio** para probar los datos del perfume.
3. En la barra del panel, usa **Connect to a task** para elegir la tarea del otro agente. Autoriza el uso de acciones si Deska lo solicita. Si la opción de conexión está desactivada, revisa **Settings → Agents → Panel actions**.

El empaquetado usa módulos de Node.js y archivos del repo. El manifiesto declara el SDK 8 y un resumen para el MCP. Deska proporciona el objeto global `deska` al cargar el panel. Las tres acciones son de lectura y se ejecutan con el permiso `agent`, sin conexión a la red.

## Uso desde un agente

En la tarea conectada, el agente llama a `panels_connected` para descubrir el ID del panel y sus acciones. Una carpeta cargada en modo de desarrollo puede tener un ID `dev-…`. Luego llama a `panel_action` con `panel`, `action` e `input`. Ejemplo con el ID del manifiesto:

~~~json
{
  "panel": "reset-enterprise-acciones",
  "action": "calcular_precio",
  "input": {
    "costo_unitario": 60,
    "otros_costos": 25,
    "margen_objetivo": 0.4,
    "tasa_comision": 0,
    "precio_competidor_mas_barato": 190
  }
}
~~~

Usa el ID que devolvió `panels_connected`. Para el perfume de demostración, la salida contiene un mínimo de **141,67**, un precio por regla de **149** y un precio de mercado y propuesto de **189**. La contribución a ese precio es **104** por venta y el margen de contribución es **55,03 %**.

| Acción | Entrada | Salida |
| --- | --- | --- |
| `calcular_precio` | `costo_unitario`, `otros_costos`, `margen_objetivo`, `tasa_comision` y, si se conoce, `precio_competidor_mas_barato`. Usa fracciones para margen y comisión. | Precios mínimo, por regla, de mercado y propuesto. La contribución y el margen corresponden al precio propuesto, que usa el mercado cuando cumple el mínimo y queda estrictamente por debajo del competidor. `precio_mercado` se omite si falta una referencia o ningún candidato cumple ambos límites. |
| `punto_de_equilibrio` | `precio`, `costo_variable` total por venta, con la comisión incluida si aplica, y `presupuesto_marketing`. | `cpa_maximo` y `ventas_para_cubrir_presupuesto`. Si la contribución es cero o negativa, el CPA máximo es cero y la respuesta incluye un aviso. |
| `validar_campana` | `texto_anuncio`, `texto_landing` y `precio_aprobado`. Pasa el texto visible y usa una misma moneda en ambas piezas. | `coincide` y `avisos`. Reconoce importes marcados con moneda (por ejemplo, `Bs 149` o `149 BOB`), expresiones como `precio de 149` y líneas que contienen solo el importe. Señala precios distintos o ausentes. |

Usa importes con hasta dos decimales. Los campos numéricos cuya cantidad no se puede calcular se omiten. Las entradas inválidas devuelven `error`.

Ejecuta `node --test test/panel-acciones.test.cjs` para verificar el paquete, las acciones y el formulario sin abrir Deska.
