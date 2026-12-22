;(() => {
   'use strict'

   // ------------------------------------------------------------------
   // Campaign configuration
   //
   // tools/build.js injects window.__LANDING_CONFIG__ before this script.
   // The fallbacks below describe the normal view, so src/ still runs on its
   // own during development.
   //
   // menu.items[].key is the uppercase product category (VERTODO means "all").
   // ------------------------------------------------------------------
   const CONFIG = window.__LANDING_CONFIG__ || {}
   const MENU_MODE =
      CONFIG.menu && CONFIG.menu.mode === 'images' ? 'images' : 'text'
   const FLAGS = CONFIG.flags || {}

   const PRODUCTS_DATA_URL =
      new URLSearchParams(window.location.search).get('data') ||
      window.LANDING_PRODUCTS_URL ||
      CONFIG.dataUrl ||
      'https://assets.contentstack.io/v3/assets/blt088e6fffbba20f16/blt68ea526afb7decb2/6b108d487b1d459c96c5bfbd/data_navidad.json'

   // Builds that embed the catalog inline (Back_Urgency.html) expose the whole
   // product list on window instead of relying on a network request.
   const EMBEDDED_PRODUCTS = Array.isArray(window.__LANDING_PRODUCTS__)
      ? window.__LANDING_PRODUCTS__
      : null

   const DEFAULT_CATEGORY_LABELS = {
      VERTODO: 'Ver Todo',
      TECNO: 'Tecno',
      BELLEZA: 'Belleza',
      HOMBRE: 'Hombre',
      MUJER: 'Mujer',
      HOGAR: 'Hogar',
      JUGUETES: 'Juguetes',
      DEPORTES: 'Deportes',
      ESCOLAR: 'Regreso a clases',
   }

   const CATEGORY_LABELS =
      CONFIG.menu && Array.isArray(CONFIG.menu.items)
         ? Object.fromEntries(
              CONFIG.menu.items.map((item) => [
                 String(item.key).toUpperCase(),
                 item.label,
              ]),
           )
         : DEFAULT_CATEGORY_LABELS

   // Badge styles keyed by the product's offerState. SOLO_X is special-cased:
   // it becomes a live countdown and flips to EXPIRADA when time runs out.
   const DEFAULT_PRODUCT_STATES = {
      LANZAMIENTO: {
         bgColor: '#AAD500',
         textColor: '#000',
         displayText: 'LANZAMIENTO',
      },
      AGOTADO: {
         bgColor: '#454545ff',
         textColor: '#fff',
         displayText: 'AGOTADO',
      },
      SOLO_X: {
         bgColor: '#e4022d',
         textColor: '#fff',
      },
      EXPIRADA: {
         bgColor: '#5E5E5E',
         textColor: '#ffffff',
         displayText: 'OFERTA EXPIRADA',
      },
      HOTSALE: {
         bgColor: null,
         bgImage: 'linear-gradient(90deg, #FF6B00, #EB0029)',
         textColor: '#fff',
         displayText: 'TOP OFERTAS HOT 🔥',
      },
      MUNDIAL: {
         bgColor: '#FFCD00',
         textColor: '#000',
         displayText: 'VIVE EL FÚTBOL',
      },
      MADRES: {
         bgColor: '#f1e4c0',
         textColor: '#000',
         displayText: 'REGALOS PARA MAMÁ',
      },
      PADRES: {
         bgColor: '#DED0BD',
         textColor: '#000',
         displayText: 'REGALOS PARA PAPÁ',
      },
      BLACK: {
         bgColor: '#00F400',
         textColor: '#000',
         displayText: 'PRECIOS BLACK',
      },
      DEFAULT: {
         bgColor: '#202020',
         textColor: '#fff',
         displayText: '',
      },
   }

   // Campaign states extend (and may override) the shared defaults.
   const PRODUCT_STATES = {
      ...DEFAULT_PRODUCT_STATES,
      ...(CONFIG.states || {}),
   }

   // ------------------------------------------------------------------
   // Strict product validation
   //
   // A product is rendered only when every rule below passes. Nothing is
   // auto-corrected: a malformed record is dropped as a whole so the landing
   // never shows partial or misleading information.
   // ------------------------------------------------------------------

   // Price grammar: "<tier>:<$amount>[, <tier>:<$amount>...]". Amounts use the
   // Colombian dot format ($1.499.900, groups of three); amounts below 1.000
   // take no separator ($990). Comma decimals, ungrouped digits and shorter or
   // longer groups are invalid.
   const PRICE_AMOUNT_SOURCE = '\\$\\s?[1-9]\\d{0,2}(?:\\.\\d{3})*'
   const PRICE_ENTRY_SOURCE = '[123]\\s*:\\s*' + PRICE_AMOUNT_SOURCE
   const PRICE_LIST_REGEX = new RegExp(
      '^' + PRICE_ENTRY_SOURCE + '(?:\\s*,\\s*' + PRICE_ENTRY_SOURCE + ')*$',
   )
   const PRICE_ID_REGEX = /([123])\s*:/g
   const TIER_WITHOUT_PIPE_REGEX = /(?:^|[\s,;])[123]\s*:/
   const CAPITAL_I_SEPARATOR_REGEX = /\sI(?=\s*[123]\s*[:$])/
   const LEGACY_AMOUNT_TOKEN_REGEX = /\$\s?[\d.,]*\d[\d.,]*/g
   const LEGACY_AMOUNT_REGEX = /^\$\s?[1-9]\d{0,2}(?:\.\d{3})*$/
   const PERCENTAGE_TOKEN_REGEX = /\d+(?:[.,]\d+)?\s?%/g
   const PERCENTAGE_REGEX = /^(?:100|[1-9]\d?)\s?%$/
   const DATE_CONTRACT_REGEX =
      /^\d{1,2}\/\d{1,2}\/\d{4} \d{1,2}:\d{2}:\d{2} (AM|PM)$/i

   function isValidHttpUrl(value) {
      if (typeof value !== 'string' || value.trim() === '') return false
      try {
         const url = new URL(value.trim())
         return url.protocol === 'http:' || url.protocol === 'https:'
      } catch {
         return false
      }
   }

   function isValidDateValue(value) {
      if (typeof value !== 'string' || value.trim() === '') return false
      if (DATE_CONTRACT_REGEX.test(value.trim())) return true
      // Tolerate other absolute formats as long as the browser can parse them.
      return !Number.isNaN(new Date(value).getTime())
   }

   function isValidCategory(value) {
      if (typeof value !== 'string') return false
      const categories = value
         .split(',')
         .map((category) => category.trim().toUpperCase())
         .filter(Boolean)
      return (
         categories.length > 0 &&
         categories.every((category) => Object.hasOwn(CATEGORY_LABELS, category))
      )
   }

   // Legacy titles (no price block) may still carry a single price or a
   // percentage. Those tokens get the same numeric formatting rules.
   function validateLegacyTitle(title) {
      const issues = []

      const amounts = title.match(LEGACY_AMOUNT_TOKEN_REGEX) || []
      amounts.forEach((amount) => {
         if (!LEGACY_AMOUNT_REGEX.test(amount))
            issues.push(`malformed price "${amount}"`)
      })

      if (title.replace(LEGACY_AMOUNT_TOKEN_REGEX, '').includes('$'))
         issues.push('stray "$" without a valid amount')

      const percentages = title.match(PERCENTAGE_TOKEN_REGEX) || []
      percentages.forEach((percentage) => {
         if (!PERCENTAGE_REGEX.test(percentage))
            issues.push(`malformed percentage "${percentage}"`)
      })

      return issues
   }

   function validateTitle(rawTitle) {
      if (typeof rawTitle !== 'string' || rawTitle.trim() === '')
         return ['title is empty']

      const title = rawTitle.trim()
      const issues = []

      if (/[\u0000-\u001F\u007F\uFFFD]/.test(title))
         issues.push('title contains control characters')

      if (title.includes('|')) {
         const separatorIndex = title.indexOf('|')
         const name = title.slice(0, separatorIndex).trim()
         const priceBlock = title.slice(separatorIndex + 1).trim()

         if (!name) issues.push('missing product name before "|"')
         else if (!/[\p{L}\p{N}]/u.test(name))
            issues.push('product name has no letters or digits')

         if (!PRICE_LIST_REGEX.test(priceBlock)) {
            issues.push('malformed price list')
         } else {
            const ids = [...priceBlock.matchAll(PRICE_ID_REGEX)].map((m) => m[1])
            if (new Set(ids).size !== ids.length)
               issues.push('duplicate price identifier')
         }

         return issues
      }

      // No pipe: a price block here means the "|" separator is wrong. An
      // uppercase "I" (U+0049) is the usual corruption; it is never rewritten.
      if (TIER_WITHOUT_PIPE_REGEX.test(title)) {
         issues.push('price identifiers without "|" separator')
      } else if (CAPITAL_I_SEPARATOR_REGEX.test(title)) {
         issues.push('capital "I" used as separator')
      } else {
         issues.push(...validateLegacyTitle(title))
      }

      return issues
   }

   function validateProduct(product) {
      const issues = []

      issues.push(...validateTitle(product.title))

      if (!isValidHttpUrl(product.urlProduct)) issues.push('invalid urlProduct')
      if (!isValidHttpUrl(product.urlImage)) issues.push('invalid urlImage')
      if (!isValidCategory(product.category)) issues.push('invalid category')
      if (!isValidDateValue(product.startDate)) issues.push('invalid startDate')
      if (!isValidDateValue(product.endDate)) issues.push('invalid endDate')

      if (
         product.orderSellout !== undefined &&
         !Number.isFinite(product.orderSellout)
      )
         issues.push('invalid orderSellout')

      return issues
   }

   // Translates the technical issues into one short, user-friendly sentence.
   function describePriceBlockReason(title) {
      const separatorIndex = title.indexOf('|')
      const priceBlock =
         separatorIndex === -1 ? '' : title.slice(separatorIndex + 1).trim()

      if (!priceBlock) return 'Puntos insuficientes.'

      // A price without its identifier at the very start of the block.
      const firstEntry = priceBlock.split(',')[0].trim()
      if (/^\$/.test(firstEntry))
         return 'Falta el identificador 1: en el primer precio.'

      // Identifier present but the colon is missing ("2$749.900").
      if (/[123]\s*\$/.test(priceBlock))
         return 'Falta los dos puntos (:) después del identificador.'

      // Amounts exist but none is attached to an identifier.
      if (!/[123]\s*:/.test(priceBlock) && /\$/.test(priceBlock))
         return 'Falta el identificador 1: en el primer precio.'

      // Two tiers inside the same comma-separated segment.
      const hasMissingComma = priceBlock
         .split(',')
         .some((segment) => (segment.match(/[123]\s*:/g) || []).length > 1)
      if (hasMissingComma) return 'Falta la coma (,) entre precios.'

      const amounts = priceBlock.match(/\$\s?[\d.,]*/g) || []
      const hasBadGrouping = amounts.some((amount) => {
         const normalized = amount
            .replace(/^\$\s?/, '')
            .replace(/[.,]+$/, '')
         if (normalized.includes(',')) return false
         return (
            !/^[1-9]\d{0,2}(?:\.\d{3})+$/.test(normalized) &&
            !/^[1-9]\d{0,2}$/.test(normalized)
         )
      })

      if (hasBadGrouping) return 'Separadores de miles incorrectos.'

      return 'Formato de precio inválido.'
   }

   function getInvalidReason(product, issues) {
      const title = typeof product.title === 'string' ? product.title.trim() : ''

      if (issues.includes('title is empty')) return 'Título vacío.'
      if (issues.includes('title contains control characters'))
         return 'El título contiene caracteres no válidos.'

      if (
         issues.includes('capital "I" used as separator') ||
         (!title.includes('|') && /\sI(?=\s*[123]\s*[:$])/.test(title))
      )
         return 'Carácter separador inválido: se encontró I en lugar de |.'

      if (issues.includes('price identifiers without "|" separator'))
         return 'Falta el separador | entre el nombre y los precios.'

      if (issues.includes('missing product name before "|"'))
         return 'Falta el nombre del producto antes de |.'

      if (issues.includes('duplicate price identifier'))
         return 'Identificador de precio repetido.'

      if (issues.some((issue) => issue.startsWith('malformed price list')))
         return describePriceBlockReason(title)

      if (
         issues.some((issue) => issue.startsWith('malformed price "')) ||
         issues.includes('stray "$" without a valid amount')
      )
         return 'Formato de precio inválido.'

      if (issues.some((issue) => issue.startsWith('malformed percentage')))
         return 'Porcentaje inválido.'

      if (issues.includes('invalid urlProduct'))
         return 'Enlace del producto inválido.'
      if (issues.includes('invalid urlImage'))
         return 'Enlace de la imagen inválido.'
      if (issues.includes('invalid category')) return 'Categoría inválida.'
      if (
         issues.includes('invalid startDate') ||
         issues.includes('invalid endDate')
      )
         return 'Fecha inválida.'
      if (issues.includes('invalid orderSellout')) return 'Orden inválido.'

      return 'Datos del producto inválidos.'
   }

   // Hidden or invalid records are dropped as a whole before rendering, and so
   // are products whose date window is not currently active.
   function filterAvailableProducts(products) {
      const invalidProducts = []
      const now = new Date()

      const validProducts = products.filter((product) => {
         if (!product || typeof product !== 'object') {
            invalidProducts.push({
               orderSellout: null,
               title: String(product),
               reason: 'Registro de producto inválido.',
            })
            return false
         }

         if (product.isProductHidden) return false

         const issues = validateProduct(product)
         if (issues.length > 0) {
            invalidProducts.push({
               orderSellout: product.orderSellout,
               title: product.title,
               reason: getInvalidReason(product, issues),
            })
            return false
         }

         // Expired or not-yet-started offers are not errors: they are simply
         // not part of the landing at this moment.
         return (
            now >= new Date(product.startDate) &&
            now <= new Date(product.endDate)
         )
      })

      if (invalidProducts.length > 0) {
         const report = {}
         invalidProducts.forEach((product, index) => {
            report[index + 1] = product
         })
         console.log(JSON.stringify(report, null, 2))
      }

      return validProducts
   }

   function sanitizeProduct(product) {
      const { id, isProductHidden, ...cleanProduct } = product
      return cleanProduct
   }

   // Titles may use the multi-price contract ("NAME | 1:$CMR, 2:$OFFER,
   // 3:$REGULAR") or the legacy simple format ("NAME $PRICE" / "NAME 20%").
   function parseProductTitle(rawText) {
      const source = typeof rawText === 'string' ? rawText : ''
      const separatorIndex = source.indexOf('|')

      // Legacy fallback: no pipe, extract the first price or percentage.
      if (separatorIndex === -1) {
         const percentages = source.match(PERCENTAGE_TOKEN_REGEX) || []

         // Two percentages (e.g. "20%- 10% CMR") render as a combined discount
         // line: regular percentage + green CMR percentage, with the CMR logo
         // at the far end of the card.
         if (percentages.length >= 2) {
            return {
               title: source
                  .replace(PERCENTAGE_TOKEN_REGEX, '')
                  .replace(/CMR/gi, '')
                  .replace(/[\s+,-]+$/, '')
                  .replace(/\s+/g, ' ')
                  .trim(),
               prices: { cmr: null, offer: null, regular: null },
               discounts: {
                  primary: percentages[0].replace(/\s+/g, ''),
                  secondary: percentages[1].replace(/\s+/g, ''),
               },
               isCMR: /CMR/i.test(source),
            }
         }

         const match = source.match(/\$\s?[\d.,]+|\d+(?:[.,]\d+)?\s?%/)

         if (!match) {
            return {
               title: source.trim(),
               prices: { cmr: null, offer: null, regular: null },
            }
         }

         return {
            title: source
               .replace(match[0], '')
               .replace(/\s+/g, ' ')
               .trim(),
            prices: {
               cmr: null,
               offer: match[0].replace(/\s+/g, ''),
               regular: null,
            },
         }
      }

      const title = source.slice(0, separatorIndex).trim()
      const prices = { cmr: null, offer: null, regular: null }
      const priceBlock = source.slice(separatorIndex + 1)
      const pairRegex = /([123])\s*:\s*(\$?\s?[\d.,]+)/g
      const tierKeys = { 1: 'cmr', 2: 'offer', 3: 'regular' }
      let match

      while ((match = pairRegex.exec(priceBlock)) !== null) {
         const key = tierKeys[match[1]]
         const rawPrice = match[2]
            .replace(/\s+/g, '')
            .replace(/,+$/, '')
            .trim()

         if (key && !prices[key]) {
            prices[key] = rawPrice.startsWith('$')
               ? rawPrice
               : `$${rawPrice}`
         }
      }

      return { title, prices }
   }

   // On expiry the badge becomes "OFERTA EXPIRADA" and the card is greyed in
   // place; the card stays in the DOM instead of being re-rendered.
   function initializeCountdownTimer(endDate, badgeEl, activeTimers, STATES) {
      const update = () => {
         const timeRemaining = new Date(endDate) - new Date()

         if (timeRemaining <= 0) {
            badgeEl.textContent = STATES.EXPIRADA.displayText
            badgeEl.style.backgroundColor = STATES.EXPIRADA.bgColor
            badgeEl.style.color = STATES.EXPIRADA.textColor

            const card = badgeEl.closest('.card')
            if (card) {
               card.style.boxShadow = `inset 0 0 0 3px ${STATES.EXPIRADA.bgColor}`
               card.style.filter = 'grayscale(100%)'
            }

            return false
         }

         const h = Math.floor(timeRemaining / (1000 * 60 * 60))
         const m = Math.floor((timeRemaining % (1000 * 60 * 60)) / (1000 * 60))
         const s = Math.floor((timeRemaining % (1000 * 60)) / 1000)

         badgeEl.textContent = `SOLO X ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
         return true
      }

      if (update()) {
         const timerId = setInterval(() => {
            if (!update()) {
               clearInterval(activeTimers.get(badgeEl))
               activeTimers.delete(badgeEl)
            }
         }, 1000)
         activeTimers.set(badgeEl, timerId)
      }
   }

   // Queries are scoped to the component so the same script works standalone or
   // when injected into a host page that already contains the markup.
   const root = document.getElementById('landing-ofertas-component') || document
   const $ = (selector) =>
      root === document
         ? document.querySelector(selector)
         : root.querySelector(selector)
   const $$ = (selector) =>
      root === document
         ? document.querySelectorAll(selector)
         : root.querySelectorAll(selector)
   const byId = (id) =>
      root === document
         ? document.getElementById(id)
         : root.querySelector('#' + id)

   function setupSeoToggle() {
      const seoButton = $('.seo__toggle-btn')
      const seoContent = byId('seoContent')

      if (seoButton && seoContent) {
         seoButton.addEventListener('click', () => {
            const isHidden =
               seoContent.style.display === 'none' ||
               seoContent.style.display === ''
            seoContent.style.display = isHidden ? 'block' : 'none'
            seoButton.textContent = isHidden ? 'Ver menos' : 'Ver más'
         })
      }
   }

   // Falabella's main header is sticky as well. Measure how much of the
   // viewport it occupies so this landing's menu sticks right below it, like a
   // second header row, instead of underneath it.
   function setupStickyMenuOffset() {
      const nav = $('.nav')
      if (!nav) return

      const hostHeader = document.querySelector('#scrollable-content')
      if (!hostHeader) return

      let frame = null

      const updateOffset = () => {
         frame = null
         const headerBottom = hostHeader.getBoundingClientRect().bottom
         nav.style.setProperty(
            '--falabella-header-offset',
            `${Math.max(0, Math.round(headerBottom))}px`,
         )
      }

      const scheduleUpdate = () => {
         if (frame !== null) return
         frame = window.requestAnimationFrame(updateOffset)
      }

      updateOffset()
      window.addEventListener('scroll', scheduleUpdate, { passive: true })
      window.addEventListener('resize', scheduleUpdate)

      if (typeof ResizeObserver === 'function') {
         new ResizeObserver(scheduleUpdate).observe(hostHeader)
      }
   }

   function setupBackToTop() {
      const button = byId('backToTop')
      if (!button) return

      const toggleVisibility = () => {
         button.classList.toggle('is-visible', window.scrollY > 300)
      }

      window.addEventListener('scroll', toggleVisibility, { passive: true })
      button.addEventListener('click', () => {
         window.scrollTo({ top: 0, behavior: 'smooth' })
      })

      toggleVisibility()
   }

   async function init() {
      const productsContainer = $('.categories-container')
      const template = byId('product-template')
      const activeCountdownTimers = new Map()
      const navContainer = $('.nav')

      // The modifier drives the menu CSS: .nav--text (pills) or
      // .nav--images (category artwork). The build sets it too; doing it here
      // keeps src/ previewable without a build.
      if (navContainer) navContainer.classList.add(`nav--${MENU_MODE}`)

      // Mirror of the CSS grid rules (.u-max-width, .categories-container
      // breakpoints and card contain-intrinsic-size tiers) so the catalog area
      // can reserve its height before the reveal and avoid the CLS spike.
      function getCatalogColumnCount(catalogContainer) {
         const viewportWidth = window.innerWidth
         if (viewportWidth >= 1024) return 6
         const measuredWidth = catalogContainer
            ? catalogContainer.getBoundingClientRect().width
            : 0
         const containerWidth =
            measuredWidth > 0
               ? measuredWidth
               : Math.min(viewportWidth * 0.95, 1450)
         const gap = 8
         return Math.max(1, Math.floor((containerWidth + gap) / (150 + gap)))
      }

      function estimateCatalogGridHeight(productCount, catalogContainer) {
         const viewportWidth = window.innerWidth
         const columns = getCatalogColumnCount(catalogContainer)
         const rows = Math.ceil(productCount / columns)
         const cardHeight =
            viewportWidth >= 1500 ? 355 : viewportWidth >= 1200 ? 325 : 320
         const rowGap = viewportWidth >= 1024 ? 11.2 : 8
         return Math.round(rows * cardHeight + (rows - 1) * rowGap)
      }

      async function fetchAndProcessProducts() {
         const loader = byId('loader')
         const catalogContainer = $('.categories-container')
         let catalogLoaded = false

         try {
            // The catalog lives on a different origin, so the host must allow
            // cross-origin requests (CORS) to this endpoint for the fetch to work.
            // When the build inlines the catalog, no request is made.
            let rawData
            if (EMBEDDED_PRODUCTS) {
               rawData = EMBEDDED_PRODUCTS
            } else {
               const response = await fetch(PRODUCTS_DATA_URL)
               rawData = await response.json()
            }

            if (!Array.isArray(rawData)) throw new Error('Invalid data format')

            const sortedData = rawData.sort((a, b) => {
               const orderA = a.orderSellout ?? Infinity
               const orderB = b.orderSellout ?? Infinity
               return orderA - orderB
            })

            const productMap = createProductMap(
               filterAvailableProducts(sortedData),
            )
            const vertodoProducts = productMap['VERTODO'] || []

            // An empty catalog means the landing has nothing to show, so it is
            // treated the same as a failed load.
            if (vertodoProducts.length === 0)
               throw new Error('No products available')

            catalogLoaded = true

            // Reserve the catalog area height before inserting cards so the wrapper
            // grows invisibly instead of shifting the layout when it is revealed.
            if (catalogContainer) {
               catalogContainer.style.minHeight =
                  estimateCatalogGridHeight(
                     vertodoProducts.length,
                     catalogContainer,
                  ) + 'px'
            }

            renderAllProducts(vertodoProducts)
            if (MENU_MODE === 'text') renderTextMenu(productMap)
            setupCategoryNav(productMap)
         } catch (error) {
            console.error('System error:', error)
         } finally {
            // Pin the exact rendered height before flipping visibility so the
            // reveal causes no geometry change even if the estimate was imprecise.
            if (catalogLoaded && catalogContainer) {
               const measured = catalogContainer.getBoundingClientRect().height
               if (measured > 0)
                  catalogContainer.style.minHeight = Math.round(measured) + 'px'
            }
            if (!catalogLoaded) {
               showCatalogFallback()
            }
            // Reveal the page first and drop the loader right after, so both
            // happen in the same paint instead of the spinner overlapping content.
            $$('.isHiddenBeforeLoader').forEach((el) => {
               el.classList.remove('isHiddenBeforeLoader')
            })
            if (loader) loader.remove()
            // Lets the host know the catalog finished (success or fallback) so it
            // can measure the component's final height.
            document.dispatchEvent(new CustomEvent('productsReady'))
            // Release the reservation so category filtering can shrink the grid.
            if (catalogContainer) {
               requestAnimationFrame(() => {
                  catalogContainer.style.minHeight = ''
               })
            }
         }
      }

      // With no catalog there is nothing to filter or expand, so nav and SEO are
      // hidden to keep the user focused on the fallback CTA.
      function showCatalogFallback() {
         const fallback = byId('catalogFallback')
         if (fallback) fallback.hidden = false
         const seo = $('.seo')
         if (seo) seo.style.display = 'none'
         const nav = $('.nav')
         if (nav) nav.style.display = 'none'
      }

      // Each product gets a _idx as a bridge between the HashMap and the DOM,
      // allowing direct card lookup without iterating all products on category change.
      function createProductMap(products) {
         const cleanedList = products.map((product, index) => ({
            ...sanitizeProduct(product),
            _idx: index,
            category: product.category.toUpperCase(),
         }))

         const validList = cleanedList.filter((p) =>
            p.category
               .split(',')
               .map((c) => c.trim())
               .some((c) => CATEGORY_LABELS[c]),
         )

         const productMap = { VERTODO: validList }

         validList.forEach((product) => {
            product.category
               .split(',')
               .map((c) => c.trim())
               .filter((c) => c && CATEGORY_LABELS[c])
               .forEach((cat) => {
                  if (!productMap[cat]) productMap[cat] = []
                  productMap[cat].push(product)
               })
         })

         return productMap
      }

      // RENDER — runs only once on initial load
      function renderAllProducts(products) {
         productsContainer.innerHTML = ''
         const fragment = document.createDocumentFragment()

         products.forEach((product) => {
            const clone = template.content.cloneNode(true)
            applyProductData(clone, product)

            const card = clone.querySelector('.card')
            if (card) card.dataset.idx = product._idx

            fragment.appendChild(clone)
         })

         // Insert into DOM first, then initialize timers on live elements
         productsContainer.appendChild(fragment)

         productsContainer
            .querySelectorAll('.card__badge[data-countdown-end]')
            .forEach((badgeEl) => {
               initializeCountdownTimer(
                  badgeEl.dataset.countdownEnd,
                  badgeEl,
                  activeCountdownTimers,
                  PRODUCT_STATES,
               )
            })
      }

      // TEXT MENU
      // Same contract as the original base view: only categories with products
      // are rendered, plus "Ver todo". Image mode uses the injected buttons.
      function renderTextMenu(productMap) {
         if (!navContainer) return

         const fragment = document.createDocumentFragment()

         Object.keys(CATEGORY_LABELS).forEach((categoryKey) => {
            const hasProducts =
               productMap[categoryKey] && productMap[categoryKey].length > 0

            if (categoryKey === 'VERTODO' || hasProducts) {
               const link = document.createElement('a')
               link.href = `#${categoryKey.replace(/\s+/g, '')}`
               link.classList.add('nav-item')
               link.textContent = CATEGORY_LABELS[categoryKey] || ''

               if (categoryKey === 'VERTODO')
                  link.classList.add('nav-item--selected')

               fragment.appendChild(link)
            }
         })

         navContainer.innerHTML = ''
         navContainer.appendChild(fragment)
      }

      // FILTER — HashMap O(1) + display toggle, zero extra network requests
      function filterByCategory(category, productMap) {
         activeCountdownTimers.forEach((timerId) => clearInterval(timerId))
         activeCountdownTimers.clear()

         productsContainer.querySelectorAll('.card').forEach((card) => {
            card.style.display = 'none'
         })

         const visibleProducts = productMap[category] || []

         visibleProducts.forEach((product) => {
            const card = productsContainer.querySelector(
               `.card[data-idx="${product._idx}"]`,
            )
            if (card) {
               card.style.display = ''
               // Restart timer if card has a SOLO X badge
               const badgeEl = card.querySelector(
                  '.card__badge[data-countdown-end]',
               )
               if (badgeEl) {
                  initializeCountdownTimer(
                     badgeEl.dataset.countdownEnd,
                     badgeEl,
                     activeCountdownTimers,
                     PRODUCT_STATES,
                  )
               }
            }
         })
      }

      // APPLY
      function applyProductData(clone, product) {
         const data = parseProductTitle(product.title)

         const card = clone.querySelector('.card')

         const cardImg = clone.querySelector('.card__img')
         cardImg.src = product.urlImage
         cardImg.alt = data.title
         cardImg.loading = 'lazy'

         clone.querySelector('.card__link').href = product.urlProduct
         clone.querySelector('.card__title').textContent = data.title

         applyBadge(clone.querySelector('.card__badge'), product, card)
         applyPricing(clone, data)
      }

      function applyBadge(badge, product, card) {
         const state = (product.offerState || '').toUpperCase().trim()

         // Unknown states are treated as "no badge" so unclassified products render clean.
         const isValidState =
            state.includes('SOLO X') || Object.hasOwn(PRODUCT_STATES, state)

         if (!isValidState) {
            badge.style.display = 'none'

            if (card) {
               card.style.boxShadow = ''
            }

            return
         }

         badge.style.display = 'block'

         const styles = PRODUCT_STATES[state] || PRODUCT_STATES.DEFAULT

         if (card && styles.bgColor) {
            card.style.boxShadow = `inset 0 0 0 3px ${styles.bgColor}`
         }

         if (state.includes('SOLO X')) {
            const isExpired =
               product.endDate && new Date() > new Date(product.endDate)
            const soloStyles = isExpired
               ? PRODUCT_STATES.EXPIRADA
               : PRODUCT_STATES.SOLO_X

            badge.style.backgroundColor = soloStyles.bgColor
            badge.style.color = soloStyles.textColor

            if (card) {
               card.style.boxShadow = `inset 0 0 0 3px ${soloStyles.bgColor}`
            }

            if (isExpired) {
               badge.textContent = PRODUCT_STATES.EXPIRADA.displayText
            } else {
               badge.dataset.countdownEnd = product.endDate || ''
            }
         } else {
            badge.textContent = styles.displayText || state
            badge.style.color = styles.textColor
            badge.style.backgroundColor = styles.bgColor || ''
            badge.style.backgroundImage = styles.bgImage || ''
         }
      }

      function createCmrLogo() {
         const cmrLogo = document.createElement('img')
         cmrLogo.classList.add('card__cmr-logo')
         cmrLogo.src =
            'https://images.contentstack.io/v3/assets/blt088e6fffbba20f16/blt8c6101835afaa993/69ab2fe3e361980008b92fbf/cmr_icon.png'
         cmrLogo.alt = 'CMR'
         return cmrLogo
      }

      // Each tier is rendered only when present; missing keys leave no node.
      function applyPricing(clone, data) {
         const pricesContainer = clone.querySelector('.card__prices')
         pricesContainer.innerHTML = ''

         // Combined discount line: regular percentage first, CMR percentage in
         // green, and the CMR logo pinned to the far end of the card.
         if (data.discounts) {
            const discountsRow = document.createElement('div')
            discountsRow.classList.add('card__price-row')

            const discounts = document.createElement('div')
            discounts.classList.add('card__discounts')

            const mainDiscount = document.createElement('span')
            mainDiscount.classList.add('card__discount-main')
            mainDiscount.textContent = data.discounts.primary
            discounts.appendChild(mainDiscount)

            if (data.discounts.secondary) {
               const plusDiscount = document.createElement('span')
               plusDiscount.classList.add('card__discount-plus')
               plusDiscount.textContent = `- ${data.discounts.secondary}`
               discounts.appendChild(plusDiscount)
            }

            discountsRow.appendChild(discounts)

            if (data.isCMR) discountsRow.appendChild(createCmrLogo())

            pricesContainer.appendChild(discountsRow)
            return
         }

         if (data.prices.cmr) {
            const cmrRow = document.createElement('div')
            cmrRow.classList.add('card__price-row')

            const cmrPrice = document.createElement('p')
            cmrPrice.classList.add('card__price', 'card__price--cmr')
            cmrPrice.textContent = data.prices.cmr
            cmrRow.appendChild(cmrPrice)

            cmrRow.appendChild(createCmrLogo())

            pricesContainer.appendChild(cmrRow)
         }

         if (data.prices.offer) {
            const offerPrice = document.createElement('p')
            offerPrice.classList.add('card__price', 'card__price--offer')
            offerPrice.textContent = data.prices.offer
            pricesContainer.appendChild(offerPrice)
         }

         if (data.prices.regular) {
            const regularPrice = document.createElement('p')
            regularPrice.classList.add('card__price', 'card__price--regular')
            regularPrice.textContent = data.prices.regular
            pricesContainer.appendChild(regularPrice)
         }

         // Font size follows the rendered position, not the price tier: the
         // first price is the base size, then intermediate and smallest.
         const sizeClasses = [
            'card__price--primary',
            'card__price--secondary',
            'card__price--tertiary',
         ]
         pricesContainer
            .querySelectorAll('.card__price')
            .forEach((priceEl, index) => {
               if (sizeClasses[index]) priceEl.classList.add(sizeClasses[index])
            })
      }

      // The landing can be injected into a host page that scrolls its own
      // overflow container instead of the window. Find whichever element is
      // actually scrolling the component.
      function findScrollContainer(element) {
         let node = element.parentElement
         while (
            node &&
            node !== document.body &&
            node !== document.documentElement
         ) {
            const overflowY = getComputedStyle(node).overflowY
            const scrollable =
               overflowY === 'auto' ||
               overflowY === 'scroll' ||
               overflowY === 'overlay'
            if (scrollable && node.scrollHeight > node.clientHeight + 1)
               return node
            node = node.parentElement
         }
         return document.scrollingElement || document.documentElement
      }

      // Align the menu with the top of the scroll area, the same way Black
      // Event did it: scroll to one absolute page position instead of moving
      // relative to where the user currently is. Black hardcoded 200px because
      // of its banners; Navidad has no banners, so the target is the menu's
      // own position.
      function scrollToCategoryMenu() {
         const nav = $('.nav')
         if (!nav) {
            window.scrollTo({ top: 0, behavior: 'auto' })
            return
         }

         // The nav is sticky, so measure its parent: that rect is the menu's
         // real position in the document at any scroll offset.
         const anchor = nav.parentElement || nav
         const anchorRect = anchor.getBoundingClientRect()
         const container = findScrollContainer(anchor)
         const windowScrolls =
            container === document.scrollingElement ||
            container === document.documentElement

         // Absolute target: current scroll + distance to the menu. This never
         // depends on the current position, so every click lands the same.
         const target = Math.max(
            0,
            Math.round(
               windowScrolls
                  ? anchorRect.top + window.pageYOffset
                  : container.scrollTop +
                       (anchorRect.top - container.getBoundingClientRect().top),
            ),
         )

         if (windowScrolls) {
            window.scrollTo({ top: target, behavior: 'auto' })
         } else {
            container.scrollTop = target
         }
      }

      // NAVIGATION
      // Text mode binds the .nav-item links rendered above. Image mode binds
      // the static category images, filtering by their data-category value.
      function setupCategoryNav(productMap) {
         if (MENU_MODE === 'text') {
            $$('.nav-item').forEach((item) => {
               item.addEventListener('click', (event) => {
                  event.preventDefault()

                  const hash = item.getAttribute('href').replace('#', '')

                  $$('.nav-item').forEach((nav) =>
                     nav.classList.remove('nav-item--selected'),
                  )
                  item.classList.add('nav-item--selected')

                  filterByCategory(hash, productMap)
                  scrollToCategoryMenu()
               })
            })
            return
         }

         const menuImages = $$('.category-menu__img')

         const applyCategory = (image) => {
            const category = (image.dataset.category || 'all').toUpperCase()
            const filterKey = category === 'ALL' ? 'VERTODO' : category

            menuImages.forEach((item) =>
               item.classList.remove('category-menu__img--selected'),
            )
            image.classList.add('category-menu__img--selected')

            filterByCategory(filterKey, productMap)
            scrollToCategoryMenu()
         }

         menuImages.forEach((image) => {
            image.addEventListener('click', () => applyCategory(image))
            image.addEventListener('keydown', (event) => {
               if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  applyCategory(image)
               }
            })
         })
      }

      fetchAndProcessProducts()
   }

   // Campaign flags change presentation only, never behavior.
   function applyCampaignFlags() {
      if (FLAGS.hideCouponsCta) {
         $$('.category-menu__cta').forEach((cta) => {
            cta.style.display = 'none'
         })
      }
   }

   function run() {
      applyCampaignFlags()
      init()
      setupStickyMenuOffset()
      setupSeoToggle()
      setupBackToTop()
   }

   // Run immediately if the DOM is already parsed — e.g. when this script is
   // injected into a live host page after load.
   if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', run)
   } else {
      run()
   }
})()
