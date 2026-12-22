# Landing de Ofertas Falabella

Landing de ofertas de Falabella que muestra productos en descuento y permite filtrarlos por categorías.

El proyecto tiene **una sola base de código** en `src/` y una **carpeta de configuración por campaña** en `campaigns/`. El build genera la landing final de cada campaña en `dist/`.

## Instalación

```bash
npm install
```

## Estructura

- `src/index.html` — Plantilla compartida del componente (banner, menú, tarjetas, fallback y SEO).
- `src/style.css` — Estilos compartidos, aislados bajo `#landing-ofertas-component`.
- `src/script.js` — Lógica compartida: carga el catálogo, renderiza tarjetas, filtros, countdowns y fallback.
- `campaigns/<id>/campaign.json` — Configuración de una campaña (assets, menú, datos y flags).
- `campaigns/<id>/overrides.css` — Opcional. Solo para excepciones visuales de esa campaña.
- `dist/<id>/` — Salida generada por el build. No se edita a mano.
- `tools/build.js` — Genera `dist/<id>/` a partir de `src/` + `campaigns/<id>/`.
- `tools/excel-to-json.js` — Convierte el Excel de staging en `staging/<id>/data.json`.
- `tools/build-standalone.js` — Empaqueta un `dist/<id>/` ya generado en un solo HTML.
- `staging/<id>/` — Excel y datos locales de cada campaña (ignorado por git).
- `archive/` — Código legado conservado solo como referencia histórica.

## Build de una campaña

```bash
npm run build -- <id>
```

Ejemplos:

```bash
npm run build -- base
npm run build -- navidad
npm run build -- black
```

El comando lee `campaigns/<id>/campaign.json`, inyecta banners, menú y configuración en `src/index.html`, copia CSS/JS, agrega `campaigns/<id>/overrides.css` si existe y escribe:

```
dist/<id>/index.html
dist/<id>/style.css
dist/<id>/script.js
dist/<id>/data.json   (solo si existe staging/<id>/data.json)
```

## Configuración de una campaña

`campaigns/<id>/campaign.json`:

```json
{
  "id": "base",
  "name": "Normal",
  "dataUrl": "https://.../data.json",
  "menu": {
    "mode": "text",
    "items": [
      { "key": "VERTODO", "label": "Ver Todo" },
      { "key": "TECNO", "label": "Tecno" }
    ]
  },
  "banners": [
    {
      "desktop": "https://.../banner-dk.webp",
      "mobile": "https://.../banner-mb.webp",
      "alt": "Landing Ofertas"
    }
  ],
  "flags": {
    "hideCouponsCta": false
  }
}
```

Campos:

- `id` — Debe coincidir con el nombre de la carpeta.
- `name` — Nombre visible de la campaña.
- `dataUrl` — Endpoint del catálogo de productos.
- `menu.mode` — `"text"` (menú sin íconos, vista normal) o `"images"` (botones de categoría con imagen).
- `menu.items` — Categorías. `key` debe ser la categoría del Excel en mayúsculas; `VERTODO` muestra todo. En modo `images` solo se dibujan como botón los items que tengan `image`; los que no la tengan siguen siendo categorías válidas pero solo aparecen como botón en el menú de texto. `default: true` marca el botón seleccionado.
- `menu.cta` — Opcional. Enlace de cupones (`label`, `href`).
- `banners` — Lista de banners con `desktop` y `mobile`. Puede estar vacía.
- `flags.hideCouponsCta` — Oculta el CTA de cupones del menú.
- `states` — Opcional. Estados de oferta propios o sobreescritos para esa campaña.

La vista normal (`campaigns/base`) usa `menu.mode: "text"` y el diseño moderno compartido. Las campañas solo cambian menú y assets.

### Fondo de página

El fondo por defecto es gris claro (`#f5f5f5`) y se define una sola vez en `src/style.css` con la variable `--landing-bg`.

Una campaña solo puede cambiar el fondo desde su `campaigns/<id>/overrides.css`:

```css
#landing-ofertas-component {
   --landing-bg: #161616;
}
```

Ese es el caso de Black. Ningún otro archivo debe cambiar el fondo.

## Categorías y estados de oferta

Las categorías se toman de `menu.items` de cada campaña. Los nombres base están en `DEFAULT_CATEGORY_LABELS` dentro de `src/script.js`.

- Para una categoría nueva, agrégala en el `campaign.json` de la campaña con su `key` y `label`.
- Usa esa misma `key` en la columna `category` del Excel; si un producto tiene varias, sepáralas por comas: `NAVIDAD, TECNO`.

Los estados base están en `DEFAULT_PRODUCT_STATES` dentro de `src/script.js`. Una campaña puede extenderlos con el campo `states`:

```json
"states": {
  "NAVIDAD": {
    "bgColor": "#0b6b3a",
    "textColor": "#fff",
    "displayText": "ESPECIAL NAVIDAD"
  }
}
```

Luego usa esa clave en la columna `offerState` del Excel.

## Datos desde Excel

1. Deja el Excel en `staging/<id>/ofertas.xlsx`.
2. Convierte:

```bash
npm run excel-to-json -- <id>
```

Para usar otro archivo:

```bash
npm run excel-to-json -- <id> ./ruta/otro.xlsx
```

Genera `staging/<id>/data.json`. Las fechas se convierten al formato que espera `script.js` (`M/D/YYYY h:mm:ss AM/PM`); no hay que formatearlas a mano.

Después vuelve a correr el build de esa campaña para copiar `data.json` a `dist/<id>/`.

## Preview local

```bash
npm run build -- <id>
npm run serve
```

Abrir:

```
http://localhost:3000/<id>/index.html
```

Con datos locales de staging:

```
http://localhost:3000/<id>/index.html?data=./data.json
```

Sin `?data=`, la landing usa el `dataUrl` de la campaña.

## Staging público con Surge

El script `staging` publica `dist/base` en `landing-ofertas-staging.surge.sh`:

```bash
npm run staging
```

Para publicar otra campaña, ajusta el comando en `package.json` o ejecuta Surge directamente sobre su carpeta. Al terminar, agrega `?data=./data.json` a la URL si quieres usar los datos locales:

```
https://landing-ofertas-staging.surge.sh/?data=./data.json
```

## HTML standalone

Para entregar un solo archivo:

```bash
npm run build:standalone -- <id>
```

Opciones:

```bash
npm run build:standalone -- <id> ./salida.html --embed-data
```

- Lee `dist/<id>/`.
- Minifica CSS y JS en línea.
- Conserva la configuración de la campaña.
- Con `--embed-data`, incluye `data.json` dentro del HTML.
- Sin argumento de salida, escribe `dist/<id>/landing-<id>.html`.

## Integración con el CMS

`dist/<id>/index.html` referencia `./style.css` y `./script.js` con rutas relativas. Al subir los archivos al CMS (p. ej. Contentstack), ajusta esas rutas a las del entorno.

## Archivo histórico

`archive/legacy-base/` y `archive/legacy-campaigns/` conservan el código original solo como referencia. No se usan para validar ni para generar las landings nuevas.

## Mantenimiento

- Todo cambio visual o funcional va en `src/`, no en `dist/`.
- Mantener el aislamiento de estilos bajo `#landing-ofertas-component`.
- No modificar la implementación del `<picture>`.
- El fondo solo se cambia con `--landing-bg` en el `overrides.css` de una campaña.
