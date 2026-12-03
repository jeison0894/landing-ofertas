#!/usr/bin/env node
'use strict'

const fs = require('fs')
const path = require('path')
const XLSX = require('xlsx')

// Exact format required by the landing contract. script.js does
// `new Date(startDate)` / `new Date(endDate)`; it must NOT be changed to ISO.
const DATE_FORMAT = 'm/d/yyyy h:mm:ss AM/PM'
const CONTRACT_DATE_REGEX =
  /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) (AM|PM)$/i

// Fields that must be present in the header AND filled in every data row.
// offerState is intentionally optional: an empty value means "no badge".
const REQUIRED_FIELDS = [
  'title',
  'urlProduct',
  'urlImage',
  'category',
  'startDate',
  'endDate',
  'isProductHidden',
  'orderSellout',
]

// "id" is an internal tracking column: it must be a known header so it is not
// reported as unknown, but it is not part of the landing output.
const OPTIONAL_FIELDS = ['offerState', 'id']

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
  id: 'id',
}

const KNOWN_FIELDS = new Set([...REQUIRED_FIELDS, ...OPTIONAL_FIELDS])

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

function loadContract(campaignId) {
  const scriptPath = path.join(__dirname, '..', 'src', 'script.js')
  const source = fs.readFileSync(scriptPath, 'utf8')
  const defaults = {
    categories: extractObjectLiteral(source, 'DEFAULT_CATEGORY_LABELS'),
    states: extractObjectLiteral(source, 'DEFAULT_PRODUCT_STATES'),
  }

  const campaignPath = path.join(
    __dirname,
    '..',
    'campaigns',
    campaignId,
    'campaign.json',
  )
  const campaign = JSON.parse(fs.readFileSync(campaignPath, 'utf8'))
  const categories = Object.fromEntries(
    campaign.menu.items.map((item) => [
      String(item.key).toUpperCase(),
      item.label,
    ]),
  )

  return {
    categories: { ...defaults.categories, ...categories },
    states: { ...defaults.states, ...(campaign.states || {}) },
  }
}

function normalizeHeader(header) {
  if (typeof header !== 'string') return null
  const key = header.trim().toLowerCase().replace(/[\s_\-./()]+/g, '')
  return HEADER_ALIASES[key] || null
}

// Validates the "m/d/yyyy h:mm:ss AM/PM" contract and rejects impossible
// calendar dates (e.g. 2/30/2026), which JS would otherwise roll over.
function isValidContractDate(text) {
  const match = CONTRACT_DATE_REGEX.exec(text)
  if (!match) return false

  const month = Number(match[1])
  const day = Number(match[2])
  const year = Number(match[3])
  const hour12 = Number(match[4])
  const minutes = Number(match[5])
  const seconds = Number(match[6])
  const meridiem = match[7].toUpperCase()

  if (hour12 < 1 || hour12 > 12) return false

  let hour = hour12 % 12
  if (meridiem === 'PM') hour += 12

  // UTC parts avoid any timezone/DST shift while checking the wall clock.
  const date = new Date(Date.UTC(year, month - 1, day, hour, minutes, seconds))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minutes &&
    date.getUTCSeconds() === seconds
  )
}

// Returns { status: 'ok' | 'empty' | 'invalid', value? }. Only native Excel
// dates or text that already matches the contract are accepted; anything else
// is reported instead of being copied blindly into data.json.
function parseExcelDate(value) {
  if (value === '' || value == null) return { status: 'empty' }

  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value <= 0) return { status: 'invalid' }
    const formatted = XLSX.SSF.format(DATE_FORMAT, value)
    return isValidContractDate(formatted)
      ? { status: 'ok', value: formatted }
      : { status: 'invalid' }
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return { status: 'invalid' }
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
    return { status: 'ok', value: XLSX.SSF.format(DATE_FORMAT, serial) }
  }

  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return { status: 'empty' }
    return isValidContractDate(text)
      ? { status: 'ok', value: text }
      : { status: 'invalid' }
  }

  return { status: 'invalid' }
}

// Strict boolean: typos such as "flase" must fail instead of silently
// becoming false. Only TRUE/FALSE (or 1/0) are accepted.
function parseBoolean(value) {
  if (value === true || value === 1) return true
  if (value === false || value === 0) return false
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (text === 'true' || text === '1') return true
    if (text === 'false' || text === '0') return false
  }
  return null
}

// orderSellout drives the catalog order, so it must be a positive integer.
function parseOrderSellout(value) {
  if (value === '' || value == null) return null
  const number = typeof value === 'number' ? value : Number(String(value).trim())
  if (!Number.isInteger(number) || number < 1) return null
  return number
}

// Excel files usually carry full-size media URLs (e.g. w=1200,h=1200). The
// landing only renders small thumbnails, so the width/height parameters are
// rewritten right before writing data.json to keep the page light.
const IMAGE_SIZE = 200

function resizeImageUrl(value) {
  return value
    .replace(/([^A-Za-z0-9_])w=\d+/g, `$1w=${IMAGE_SIZE}`)
    .replace(/([^A-Za-z0-9_])h=\d+/g, `$1h=${IMAGE_SIZE}`)
}

function isValidHttpUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return false
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function cellAddress(rowIndex, columnIndex) {
  return XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex })
}

function main() {
  const campaignId = process.argv[2]
  if (!campaignId) {
    console.error('Uso: node tools/excel-to-json.js <campaña> [archivo.xlsx]')
    process.exit(1)
  }

  const file =
    process.argv[3] ||
    path.join(__dirname, '..', 'staging', campaignId, 'ofertas.xlsx')

  if (!fs.existsSync(file)) {
    console.error(`El archivo no existe: ${file}`)
    process.exit(1)
  }

  const { categories, states } = loadContract(campaignId)
  const validCategories = new Set(Object.keys(categories))
  const validStates = new Set(Object.keys(states))

  const wb = XLSX.readFile(file, { cellDates: false })
  const sheetName = wb.SheetNames[0]
  if (!sheetName) {
    console.error('El archivo Excel no contiene hojas.')
    process.exit(1)
  }
  const ws = wb.Sheets[sheetName]

  // header:1 keeps the real column positions so out-of-range cells can be
  // reported (and ignored) instead of leaking into the mapping.
  const matrix = XLSX.utils.sheet_to_json(ws, {
    header: 1,
    defval: '',
    blankrows: true,
  })
  if (matrix.length === 0) {
    console.error('No se encontraron filas en la primera hoja.')
    process.exit(1)
  }

  const headerRow = matrix[0] || []
  const headerErrors = []
  const columns = new Map() // field -> column index
  const headerLabels = []

  let definedWidth = 0
  headerRow.forEach((rawHeader, index) => {
    const text = typeof rawHeader === 'string' ? rawHeader.trim() : ''
    if (text !== '' || (typeof rawHeader === 'number' && Number.isFinite(rawHeader))) {
      definedWidth = index + 1
    }
    if (text === '' && !(typeof rawHeader === 'number' && Number.isFinite(rawHeader))) {
      return
    }
    headerLabels.push(`${cellAddress(0, index)}=${JSON.stringify(rawHeader)}`)

    const field = normalizeHeader(rawHeader)
    if (!field) {
      headerErrors.push(
        `Encabezado desconocido en ${cellAddress(0, index)}: ${JSON.stringify(rawHeader)}.`,
      )
      return
    }
    if (field === 'id') return
    if (columns.has(field)) {
      headerErrors.push(
        `Columna duplicada en ${cellAddress(0, index)}: "${field}" ya existe en ${cellAddress(0, columns.get(field))}.`,
      )
      return
    }
    columns.set(field, index)
  })

  const missing = REQUIRED_FIELDS.filter((field) => !columns.has(field))
  if (missing.length > 0) {
    headerErrors.push(`Columnas requeridas no encontradas: ${missing.join(', ')}.`)
  }

  if (headerErrors.length > 0) {
    console.error('La hoja de cálculo no tiene la estructura esperada:')
    headerErrors.forEach((message) => console.error(`  - ${message}`))
    console.error(`Encabezados detectados: ${headerLabels.join(', ') || '(ninguno)'}`)
    process.exit(1)
  }

  const products = []
  const errors = []
  const warnings = []

  for (let rowIndex = 1; rowIndex < matrix.length; rowIndex++) {
    const row = matrix[rowIndex] || []
    const excelRow = rowIndex + 1

    const hasDefinedData = row
      .slice(0, definedWidth)
      .some((value) => String(value ?? '').trim() !== '')

    // Anything past the last header column is outside the contract: it is
    // ignored, but reported so the author can clean it up.
    const extraCells = []
    for (let columnIndex = definedWidth; columnIndex < row.length; columnIndex++) {
      const value = row[columnIndex]
      if (String(value ?? '').trim() !== '') {
        extraCells.push(
          `${cellAddress(rowIndex, columnIndex)}=${JSON.stringify(value)}`,
        )
      }
    }
    if (extraCells.length > 0) {
      warnings.push(
        `Fila ${excelRow} — dato(s) fuera de las columnas definidas (${extraCells.join(', ')}); se ignoran.`,
      )
    }

    if (!hasDefinedData) continue

    const valueOf = (field) => {
      const columnIndex = columns.get(field)
      return columnIndex === undefined ? '' : row[columnIndex]
    }
    const textOf = (field) => {
      const value = valueOf(field)
      return value == null ? '' : String(value).trim()
    }

    const rowErrors = []

    const title = textOf('title')
    if (!title) rowErrors.push('campo "title": vacío.')

    const urlProduct = textOf('urlProduct')
    if (!urlProduct) rowErrors.push('campo "urlProduct": vacío.')
    else if (!isValidHttpUrl(urlProduct))
      rowErrors.push(
        `campo "urlProduct": no es una URL http(s) válida (${JSON.stringify(urlProduct)}).`,
      )

    const urlImage = textOf('urlImage')
    if (!urlImage) rowErrors.push('campo "urlImage": vacío.')
    else if (!isValidHttpUrl(urlImage))
      rowErrors.push(
        `campo "urlImage": no es una URL http(s) válida (${JSON.stringify(urlImage)}).`,
      )

    const categoryRaw = textOf('category')
    if (!categoryRaw) {
      rowErrors.push('campo "category": vacío.')
    } else {
      const categoryParts = categoryRaw.split(',').map((part) => part.trim())
      if (categoryParts.some((part) => part === '')) {
        rowErrors.push(
          `campo "category": contiene una categoría vacía (${JSON.stringify(categoryRaw)}).`,
        )
      }
      categoryParts
        .filter(Boolean)
        .map((part) => part.toUpperCase())
        .forEach((category) => {
          if (!validCategories.has(category)) {
            rowErrors.push(
              `campo "category": "${category}" no es una categoría válida. Válidas: ${Object.keys(categories).join(', ')}.`,
            )
          }
        })
    }

    const startDate = parseExcelDate(valueOf('startDate'))
    if (startDate.status === 'empty')
      rowErrors.push('campo "startDate": vacío.')
    else if (startDate.status === 'invalid')
      rowErrors.push(
        `campo "startDate": valor inválido (${JSON.stringify(valueOf('startDate'))}); se espera ${DATE_FORMAT}.`,
      )

    const endDate = parseExcelDate(valueOf('endDate'))
    if (endDate.status === 'empty')
      rowErrors.push('campo "endDate": vacío.')
    else if (endDate.status === 'invalid')
      rowErrors.push(
        `campo "endDate": valor inválido (${JSON.stringify(valueOf('endDate'))}); se espera ${DATE_FORMAT}.`,
      )

    const isProductHidden = parseBoolean(valueOf('isProductHidden'))
    if (isProductHidden === null) {
      rowErrors.push(
        `campo "isProductHidden": valor inválido (${JSON.stringify(valueOf('isProductHidden'))}); use TRUE o FALSE.`,
      )
    }

    const orderSellout = parseOrderSellout(valueOf('orderSellout'))
    if (orderSellout === null) {
      rowErrors.push(
        `campo "orderSellout": debe ser un entero mayor o igual a 1 (valor: ${JSON.stringify(valueOf('orderSellout'))}).`,
      )
    }

    const offerStateRaw = textOf('offerState')
    if (offerStateRaw) {
      const state = offerStateRaw.toUpperCase()
      if (!state.includes('SOLO X') && !validStates.has(state)) {
        rowErrors.push(
          `campo "offerState": "${offerStateRaw}" no es un estado válido. Válidos: ${Object.keys(states).join(', ')} o un texto que contenga "SOLO X".`,
        )
      }
    }

    if (rowErrors.length > 0) {
      rowErrors.forEach((reason) => errors.push(`Fila ${excelRow} — ${reason}`))
      continue
    }

    products.push({
      title,
      urlProduct,
      urlImage: resizeImageUrl(urlImage),
      category: categoryRaw,
      ...(offerStateRaw ? { offerState: offerStateRaw } : {}),
      startDate: startDate.value,
      endDate: endDate.value,
      isProductHidden,
      orderSellout,
    })
  }

  if (warnings.length > 0) {
    console.warn(`Advertencias (${warnings.length}):`)
    warnings.forEach((warning) => console.warn(`  - ${warning}`))
  }

  if (errors.length > 0) {
    console.error(`Se encontraron ${errors.length} error(es); no se generó data.json:`)
    errors.forEach((error) => console.error(`  - ${error}`))
    process.exit(1)
  }

  if (products.length === 0) {
    console.error('No se encontraron filas de datos válidas.')
    process.exit(1)
  }

  const outDir = path.join(__dirname, '..', 'staging', campaignId)
  fs.mkdirSync(outDir, { recursive: true })
  const outPath = path.join(outDir, 'data.json')
  fs.writeFileSync(outPath, JSON.stringify(products, null, 2) + '\n')
  console.log(
    `OK: ${products.length} producto(s) → staging/${campaignId}/data.json`,
  )
}

main()
