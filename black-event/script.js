;(() => {
   'use strict'

   // Standalone script: CSS is static (./style.css), no runtime CSS loading.
   // Black Event replica: the local catalog is the only data source.
   const PRODUCTS_DATA_URL = './data.json'

   const CATEGORY_LABELS = {
      VERTODO: 'Ver Todo',
      TECNO: 'Tecno',
      BELLEZA: 'Belleza',
      HOMBRE: 'Hombre',
      MUJER: 'Mujer',
      HOGAR: 'Hogar',
      JUGUETES: 'Juguetes',
   }

   // Badge styles keyed by the product's offerState. SOLO_X is special-cased:
   // it becomes a live countdown and flips to EXPIRADA when time runs out.
   const PRODUCT_STATES = {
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

   // Black Event replica: date windows are ignored so the local test catalog
   // always renders; only hidden products and missing fields are dropped.
   function filterAvailableProducts(products) {
      const REQUIRED_FIELDS = ['title', 'urlProduct', 'urlImage']

      return products.filter((product) => {
         const hasRequiredFields = REQUIRED_FIELDS.every((field) => {
            const value = product[field]
            return value && typeof value === 'string' && value.trim() !== ''
         })

         return !product.isProductHidden && hasRequiredFields
      })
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
            const response = await fetch(PRODUCTS_DATA_URL)
            const rawData = await response.json()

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
            setupCategoryNav(productMap)
         } catch (error) {
            console.error('System error:', error)
         } finally {
            loader.style.display = 'none'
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
            $$('.isHiddenBeforeLoader').forEach((el) => {
               el.classList.remove('isHiddenBeforeLoader')
            })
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

      // Each tier is rendered only when present; missing keys leave no node.
      function applyPricing(clone, data) {
         const pricesContainer = clone.querySelector('.card__prices')
         pricesContainer.innerHTML = ''

         if (data.prices.cmr) {
            const cmrRow = document.createElement('div')
            cmrRow.classList.add('card__price-row')

            const cmrPrice = document.createElement('p')
            cmrPrice.classList.add('card__price', 'card__price--cmr')
            cmrPrice.textContent = data.prices.cmr
            cmrRow.appendChild(cmrPrice)

            const cmrLogo = document.createElement('img')
            cmrLogo.classList.add('card__cmr-logo')
            cmrLogo.src =
               'https://images.contentstack.io/v3/assets/blt088e6fffbba20f16/blt8c6101835afaa993/69ab2fe3e361980008b92fbf/cmr_icon.png'
            cmrLogo.alt = 'CMR'
            cmrRow.appendChild(cmrLogo)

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
      }

      // NAVIGATION
      // The menu is a static set of category images; each click filters the
      // catalog using its data-category attribute. "all" clears the filter.
      function setupCategoryNav(productMap) {
         const menuImages = $$('.category-menu__img')

         const applyCategory = (image) => {
            const category = image.dataset.category || 'all'
            const filterKey =
               category === 'all' ? 'VERTODO' : category.toUpperCase()

            menuImages.forEach((item) =>
               item.classList.remove('category-menu__img--selected'),
            )
            image.classList.add('category-menu__img--selected')

            filterByCategory(filterKey, productMap)
            window.scrollTo({ top: 0, behavior: 'smooth' })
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

   function run() {
      init()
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
