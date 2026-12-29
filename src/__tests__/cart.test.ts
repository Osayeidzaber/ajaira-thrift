import { describe, it, expect, vi, beforeEach } from 'vitest'
import { addToCart, dropSoldOut, formatMoney, getCart, overStock, SoldOutError } from '../cart'

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})

describe('addToCart', () => {
  it('POSTs to /cart/add.js and returns the cart', async () => {
    const cart = { item_count: 1, total_price: 12990, items: [] }
    ;(fetch as any)
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, json: async () => cart })
    const res = await addToCart(42, 1)
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      '/cart/add.js',
      expect.objectContaining({ method: 'POST' }),
    )
    expect(res.item_count).toBe(1)
  })

  it('throws on a non-ok response', async () => {
    ;(fetch as any).mockResolvedValueOnce({
      ok: false,
      status: 422,
      json: async () => ({ description: 'sold out' }),
    })
    await expect(addToCart(42)).rejects.toThrow('sold out')
  })
})

describe('stock cap', () => {
  const line = (key: string, id: number, quantity: number) => ({ key, id, quantity, title: '', final_line_price: 0, url: '' })

  it('counts stock across lines of the same item, and skips untracked and sold-out ones', () => {
    const items = [line('a', 1, 1), line('b', 1, 1), line('c', 2, 3), line('d', 3, 5), line('e', 4, 2)]
    expect(overStock(items, { 1: 1, 2: 2, 3: null, 4: 0 }).map(([l, keep]) => [l.key, keep])).toEqual([['b', 0], ['c', 2]])
  })

  it('takes sold-out items out of the cart and names them', async () => {
    ;(fetch as any)
      .mockResolvedValueOnce({ text: async () => '<script>{"1": 0, "2": 1}</script>' })
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) })
    const items = [{ ...line('a', 1, 1), title: 'Vest' }, line('b', 2, 1)]
    await expect(dropSoldOut(items)).rejects.toThrow(new SoldOutError('Vest'))
    expect(JSON.parse((fetch as any).mock.calls[1][1].body)).toMatchObject({ id: 'a', quantity: 0 })
  })

  it('does not block a sale when stock cannot be read', async () => {
    ;(fetch as any).mockRejectedValueOnce(new TypeError('offline'))
    await expect(dropSoldOut([line('a', 1, 1)])).resolves.toBeUndefined()
  })

  it('repairs a doubled one-off item when the cart is read', async () => {
    const fixed = { item_count: 1, items: [line('a', 1, 1)] }
    ;(fetch as any)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ item_count: 2, items: [line('a', 1, 2)] }) })
      .mockResolvedValueOnce({ text: async () => '<div><script type="application/json">{"1": 1}</script></div>' })
      .mockResolvedValueOnce({ ok: true, json: async () => fixed })
    expect(await getCart()).toEqual(fixed)
    expect(JSON.parse((fetch as any).mock.calls[2][1].body)).toMatchObject({ id: 'a', quantity: 1 })
  })
})

describe('formatMoney', () => {
  it('formats cents using a money format', () => {
    expect(formatMoney(12990, '€{{amount}}')).toBe('€129.90')
  })
  it("handles Tk, thousands and other Shopify formats", () => {
    expect(formatMoney(70000, "Tk {{amount}}")).toBe("Tk 700.00")
    expect(formatMoney(123456, "Tk {{amount}}")).toBe("Tk 1,234.56")
    expect(formatMoney(123400, "Tk {{ amount_no_decimals }}")).toBe("Tk 1,234")
    expect(formatMoney(123456, "{{amount_with_comma_separator}} €")).toBe("1.234,56 €")
  })
})