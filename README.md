# Landing de Ofertas Falabella

Landing de ofertas de Falabella que muestra productos en descuento y permite filtrarlos por categorías.

## Instalación

```bash
npm install
```

## Estructura básica

- `index.html` — Estructura del componente (banner, menú de categorías, tarjetas, fallback y SEO). Referencia `./style.css` y `./script.js`.
- `style.css` — Estilos del componente, aislados bajo `#landing-ofertas-component`.
- `script.js` — Carga el catálogo (endpoint real o `data.json`), lo renderiza y gestiona filtros, countdowns y fallback.
- `data.json` — Catálogo en JSON generado desde Excel; se usa para probar y publicar staging.
- `tools/excel-to-json.js` — Convierte `staging/ofertas.xlsx` en `data.json`.
- `staging/` — Contiene `ofertas.xlsx`, el Excel fuente del catálogo.

## Staging desde Excel

1. El Excel debe llamarse exactamente `ofertas.xlsx` y estar en `staging/`.
2. Convertirlo:

```bash
npm run excel-to-json
```

Por defecto usa `staging/ofertas.xlsx`. Para convertir otro archivo:

```bash
npm run excel-to-json -- ./ruta/otro.xlsx
```

Genera/actualiza `data.json`. Las fechas del Excel se convierten automáticamente al formato que espera `script.js` (`M/D/YYYY h:mm:ss AM/PM`); no hay que formatearlas a mano.

## Categorías y estados de oferta

Las categorías se definen en `CATEGORY_LABELS` (en `script.js`).

- Para agregar una categoría nueva, p. ej. `NAVIDAD`, agrega su clave y nombre visible: `NAVIDAD: 'Navidad'`.
- Usa esa misma clave (`NAVIDAD`) en la columna `category` del Excel; el producto pertenecerá a esa categoría y aparecerá en el menú.
- Si un producto tiene varias categorías, sepáralas por comas: `NAVIDAD, TECNOLOGIA`.

Los estados se definen en `PRODUCT_STATES` (en `script.js`).

- Para agregar un estado nuevo, agrega su clave con sus propiedades (`bgColor`, `textColor`, `displayText`).
- Usa esa misma clave en la columna `offerState` del Excel; aplica el estado, color y texto a la tarjeta.

## Preview local

```bash
npm run serve
```

Abrir la landing con los datos de staging:

```
http://localhost:3000/index.html?data=./data.json
```

Sin `?data=`, la landing usa el endpoint real de productos.

## Staging público con Surge

Antes de ejecutar `npm run staging`, revisa `package.json` y cambia el dominio del script `staging` por uno disponible en tu cuenta de Surge. Nomenclatura sugerida:

```
landing-ofertas-staging-v1.surge.sh
```

Si ese dominio ya está ocupado, cambia `v1` por otra versión o identificador disponible.

Luego:

```bash
npm run staging
```

Al terminar, agrega manualmente `?data=./data.json` a la URL publicada para cargar los datos del staging:

```
https://landing-ofertas-staging-v1.surge.sh/?data=./data.json
```

## Integración con el CMS

`index.html` referencia `./style.css` y `./script.js` con rutas relativas. Al subir los archivos al CMS (p. ej. Contentstack), ajusta esas rutas a las del entorno.

## Mantenimiento

- Mantener el aislamiento de estilos bajo `#landing-ofertas-component`.
- No modificar la implementación del `<picture>`.
