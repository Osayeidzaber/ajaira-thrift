import type { CartLine, CartState } from './types'

async function json(res: Response) {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.description ?? `Cart error ${res.status}`)
  }
  return res.json()
}

export async function getCart(): Promise<CartState> {
  return capToStock(await json(await fetch('/cart.js')))
}

/** Lines holding more than is in stock, with the quantity each may keep. */
export function overStock(items: CartLine[], stock: Record<string, number | null>): [CartLine, number][] {
  const left = { ...stock }
  return items.flatMap((line): [CartLine, number][] => {
    const available = left[line.id]
    // Sold out is dropSoldOut's job: the shopper has to be told.
    if (available == null || stock[line.id]! <= 0) return []
    const keep = Math.min(line.quantity, available)
    left[line.id] = available - keep
    return keep < line.quantity ? [[line, keep]] : []
  })
}

async function fetchStock(): Promise<Record<string, number | null>> {
  const html = await (await fetch('/cart?section_id=cart-stock')).text()
  return JSON.parse(html.slice(html.indexOf('{'), html.lastIndexOf('}') + 1))
}

export class SoldOutError extends Error {}

/** Shopify accepts sold-out items into the cart, then blocks checkout. Take them out and say which. */
export async function dropSoldOut(items: CartLine[]) {
  if (!items.length) return
  const stock = await fetchStock().catch((error) => {
    console.error(error) // Unknown stock must not stop a sale.
    return {} as Record<string, number | null>
  })
  const sold = items.filter((line) => (stock[line.id] ?? 1) <= 0)
  for (const line of sold) await changeCart(line.key, 0)
  if (sold.length) throw new SoldOutError(sold.map((line) => line.title).join(', '))
}

/** Shopify lets a cart exceed stock, then offers no delivery at checkout, so the order cannot be placed. */
async function capToStock(cart: CartState): Promise<CartState> {
  const ids = cart.items.map((line) => line.id)
  if (new Set(ids).size === ids.length && cart.items.every((line) => line.quantity === 1)) return cart
  try {
    for (const [line, keep] of overStock(cart.items, await fetchStock())) cart = await changeCart(line.key, keep)
  } catch (error) {
    console.error(error)
  }
  return cart
}

export async function addToCart(
  id: number,
  quantity = 1,
  properties?: Record<string, string>,
): Promise<CartState> {
  await json(
    await fetch('/cart/add.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, quantity, properties }),
    }),
  )
  const cart = await getCart()
  await dropSoldOut(cart.items.filter((line) => line.id === id))
  return cart
}

export async function changeLine(
  key: string,
  quantity: number,
  properties?: Record<string, string>,
): Promise<CartState> {
  return capToStock(await changeCart(key, quantity, properties))
}

async function changeCart(
  key: string,
  quantity: number,
  properties?: Record<string, string>,
): Promise<CartState> {
  return json(
    await fetch('/cart/change.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: key, quantity, properties }),
    }),
  )
}

export function formatMoney(cents: number, format: string): string {
  const fixed = (cents / 100).toFixed(2)
  const whole = Math.round(cents / 100).toString()
  const group = (n: string, sep: string, dec: string) => {
    const [i, d] = n.split('.')
    const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, sep)
    return d ? g + dec + d : g
  }
  return format.replace(/\{\{\s*(\w+)\s*\}\}/, (_m, key: string) => {
    switch (key) {
      case 'amount_no_decimals':
        return group(whole, ',', '.')
      case 'amount_with_comma_separator':
        return group(fixed, '.', ',')
      case 'amount_no_decimals_with_comma_separator':
        return group(whole, '.', ',')
      case 'amount_with_apostrophe_separator':
        return group(fixed, "'", '.')
      default:
        return group(fixed, ',', '.')
    }
  })
}