#!/usr/bin/env node
'use strict'

const fs = require('fs')
const path = require('path')
const XLSX = require('xlsx')

// Exact format required by the landing contract. script.js does
// `new Date(startDate)` / `new Date(endDate)`; it must NOT be changed to ISO.
const DATE_FORMAT = 'm/d/yyyy h:mm:ss AM/PM'

const REQUIRED_FIELDS = ['title', 'urlProduct', 'urlImage', 'category', 'startDate', 'endDate']

// Maps common Excel header variants to the contract field names.
const HEADER_ALIASES = {
  title: 'title',
  urlproduct: 'urlProduct',
  urlimage: 'urlImage',
  category: 'category',
  offerstate: 'offerState',
  startdate: 'startDate',
  enddate: 'endDate',
  isproducthidden: 'isProductHidden',
  ishidden: 'isProductHidden',
  hidden: 'isProductHidden',
  ordersellout: 'orderSellout',
  order: 'orderSellout',
}

// Extracts and evaluates a top-level object literal from script.js so the
// category/state definitions stay in a single place (script.js is the source
// of truth and never duplicated here).
function extractObjectLiteral(source, name) {
  const marker = `const ${name} = {`
  const start = source.indexOf(marker)
  if (start === -1) throw new Error(`No se encontró "${marker}" en script.js`)

  const literalStart = source.indexOf('{', start)
  let i = literalStart
  let depth = 0
  let quote = null
  for (; i < source.length; i++) {
    const ch = source[i]
    if (quote) {
      if (ch === '\\') { i += 1; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) { i += 1; break }
    }
  }

  const literal = source.slice(literalStart, i)
  // The literals are plain data (no code), safe to evaluate.
  // eslint-disable-next-line no-new-func
  return new Function(`return (${literal})`)()
}

function loadContract() {
  const scriptPath = path.join(__dirname, '..', 'script.js')
  const source = fs.readFileSync(scriptPath, 'utf8')
  return {
    categories: extractObjectLiteral(source, 'CATEGORY_LABELS'),
    states: extractObjectLiteral(source, 'PRODUCT_STATES'),
  }
}

function normalizeHeader(header) {
  if (typeof header !== 'string') return null
  const key = header.trim().toLowerCase().replace(/[\s_\-./()]+/g, '')
  return HEADER_ALIASES[key] || null
}

// Formats a native Excel date (serial number) with the exact contract format.
// Working on the serial number (not on a JS Date) avoids any timezone shift:
// the value written to data.json is exactly what Excel displays.
function formatExcelDate(value) {
  if (value === '' || value == null) return ''
  if (typeof value === 'number' && Number.isFinite(value)) {
    return XLSX.SSF.format(DATE_FORMAT, value)
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // Defensive fallback (not expected with cellDates:false): use UTC parts so
    // the local timezone never changes the stored wall-clock time.
    const serial = Date.UTC(
      value.getUTCFullYear(),
      value.getUTCMonth(),
      value.getUTCDate(),
      value.getUTCHours(),
      value.getUTCMinutes(),
      value.getUTCSeconds(),
    ) / 86400000 + 25569
    return XLSX.SSF.format(DATE_FORMAT, serial)
  }
  if (typeof value === 'string') {
    const text = value.trim()
    return text
  }
  return ''
}

function toBoolean(value) {
  if (value === true || value === 1) return true
  if (value === false || value === 0 || value === '' || value == null) return false
  const str = String(value).trim().toLowerCase()
  return ['true', '1', 'yes', 'si', 'sí', 'x'].includes(str)
}

function toNumber(value) {
  if (typeof value === 'number') return value
  if (value === '' || value == null) return undefined
  const n = Number(String(value).replace(/,/g, '').trim())
  return Number.isNaN(n) ? undefined : n
}

function main() {
  // Default staging file so `npm run excel-to-json` works with no arguments.
  // An explicit path still wins: `npm run excel-to-json -- ./otro.xlsx`.
  const file = process.argv[2] || path.join(__dirname, '..', 'staging', 'ofertas.xlsx')
  if (!fs.existsSync(file)) {
    console.error(`El archivo no existe: ${file}`)
    console.error('Uso: node tools/excel-to-json.js [archivo.xlsx]')
    process.exit(1)
  }

  const { categories, states } = loadContract()
  // VERTODO is the internal "show all" bucket used by the landing, not a
  // category that can be assigned in the Excel.
  const validCategories = new Set(
    Object.keys(categories).filter((category) => category !== 'VERTODO'),
  )
  const validStates = new Set(Object.keys(states))

  const wb = XLSX.readFile(file, { cellDates: false })
  const sheetName = wb.SheetNames[0]
  if (!sheetName) {
    console.error('El archivo Excel no contiene hojas.')
    process.exit(1)
  }
  const ws = wb.Sheets[sheetName]
  const rows = XLSX.utils.sheet_to_json(ws, { defval: '' })
  if (rows.length === 0) {
    console.error('No se encontraron filas de datos en la primera hoja.')
    process.exit(1)
  }

  // Map the header row to contract fields (unknown columns are ignored).
  const columnMap = new Map()
  Object.keys(rows[0]).forEach((rawHeader) => {
    const field = normalizeHeader(rawHeader)
    if (field) columnMap.set(rawHeader, field)
  })
  const fieldsPresent = new Set(columnMap.values())
  const missing = REQUIRED_FIELDS.filter((f) => !fieldsPresent.has(f))
  if (missing.length > 0) {
    console.error(`Columnas requeridas no encontradas: ${missing.join(', ')}`)
    console.error(`Encabezados detectados: ${Object.keys(rows[0]).map((h) => JSON.stringify(h)).join(', ')}`)
    process.exit(1)
  }

  const products = []
  const errors = []

  rows.forEach((row, idx) => {
    const excelRow = idx + 2 // row 1 is the header
    const valueOf = (field) => {
      for (const [raw, f] of columnMap) if (f === field) return row[raw]
      return ''
    }

    // Excel can keep startDate prefilled (or formatted) far below the real
    // data. A row is only a product when it has at least one of these fields;
    // otherwise it is a trailing empty row and must be ignored.
    const hasProductData = ['title', 'urlProduct', 'urlImage', 'category'].some(
      (field) => String(valueOf(field) ?? '').trim() !== '',
    )
    if (!hasProductData) return

    const title = String(valueOf('title') ?? '').trim()
    const urlProduct = String(valueOf('urlProduct') ?? '').trim()
    const urlImage = String(valueOf('urlImage') ?? '').trim()
    const categoryRaw = String(valueOf('category') ?? '').trim()
    const offerStateRaw = String(valueOf('offerState') ?? '').trim()
    const startDate = formatExcelDate(valueOf('startDate'))
    const endDate = formatExcelDate(valueOf('endDate'))
    const isProductHidden = toBoolean(valueOf('isProductHidden'))
    const orderSellout = toNumber(valueOf('orderSellout'))

    if (!title) errors.push(`Fila ${excelRow} — campo "title": vacío.`)
    if (!urlProduct) errors.push(`Fila ${excelRow} — campo "urlProduct": vacío.`)
    if (!urlImage) errors.push(`Fila ${excelRow} — campo "urlImage": vacío.`)
    if (!categoryRaw) errors.push(`Fila ${excelRow} — campo "category": vacío.`)
    if (!startDate) errors.push(`Fila ${excelRow} — campo "startDate": vacío o inválido.`)
    if (!endDate) errors.push(`Fila ${excelRow} — campo "endDate": vacío o inválido.`)

    categoryRaw.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean).forEach((cat) => {
      if (!validCategories.has(cat)) {
        errors.push(
          `Fila ${excelRow} — campo "category": "${cat}" no es una categoría válida. Válidas: ${[...validCategories].join(', ')}.`,
        )
      }
    })

    const state = offerStateRaw.toUpperCase()
    if (state && !state.includes('SOLO X') && !validStates.has(state)) {
      errors.push(
        `Fila ${excelRow} — campo "offerState": "${offerStateRaw}" no es un estado válido. Válidos: ${Object.keys(states).join(', ')} o un texto que contenga "SOLO X".`,
      )
    }

    products.push({
      title,
      urlProduct,
      urlImage,
      category: categoryRaw,
      ...(offerStateRaw ? { offerState: offerStateRaw } : {}),
      startDate,
      endDate,
      isProductHidden,
      ...(orderSellout !== undefined ? { orderSellout } : {}),
    })
  })

  if (errors.length > 0) {
    console.error(`Se encontraron ${errors.length} error(es):`)
    errors.forEach((e) => console.error(`  - ${e}`))
    process.exit(1)
  }

  const outPath = path.join(__dirname, '..', 'data.json')
  fs.writeFileSync(outPath, JSON.stringify(products, null, 2) + '\n')
  console.log(`OK: ${products.length} producto(s) → data.json`)
}

main()