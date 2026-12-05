/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { act, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { PAYMENT_TYPES } from '../constants'
import {
  REDIRECT_PROCESSING_TIMEOUT_MS,
  requestPaymentAmount,
  usePayment,
} from './use-payment'

describe('payment amount routing', () => {
  test('uses the dedicated Waffo amount calculator', async () => {
    const calls: string[] = []
    const amount = await requestPaymentAmount(120, PAYMENT_TYPES.WAFFO, {
      regular: async () => {
        calls.push('regular')
        return { success: true, data: '1' }
      },
      stripe: async () => {
        calls.push('stripe')
        return { success: true, data: '2' }
      },
      wooshpay: async () => {
        calls.push('wooshpay')
        return {
          success: true,
          data: { amount: '3.00' },
        }
      },
      waffo: async (request) => {
        calls.push(`waffo:${request.amount}`)
        return { success: true, data: '18.75' }
      },
      waffoPancake: async () => {
        calls.push('pancake')
        return { success: true, data: '4' }
      },
    })

    expect(amount).toEqual({ amount: 18.75 })
    expect(calls).toEqual(['waffo:120'])
  })

  test('uses the dedicated WooshPay amount calculator', async () => {
    const calls: string[] = []
    const amount = await requestPaymentAmount(10, PAYMENT_TYPES.WOOSHPAY, {
      regular: async () => {
        calls.push('regular')
        return { success: true, data: '1' }
      },
      stripe: async () => {
        calls.push('stripe')
        return { success: true, data: '2' }
      },
      wooshpay: async (request) => {
        calls.push(`wooshpay:${request.amount}`)
        return {
          success: true,
          data: { amount: '73.00' },
        }
      },
      waffo: async () => {
        calls.push('waffo')
        return { success: true, data: '4' }
      },
      waffoPancake: async () => {
        calls.push('pancake')
        return { success: true, data: '5' }
      },
    })

    expect(amount).toEqual({ amount: 73, inCny: true })
    expect(calls).toEqual(['wooshpay:10'])
  })
})

describe('payment amount failures', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function renderPayment() {
    return renderHook(() => usePayment())
  }

  test('a refused WooshPay quote resolves to failed with the server message, never to 0', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        message: 'error',
        data: 'Payment amount is too high',
        message_key: 'Payment amount is too high',
      },
    })
    const error = vi.spyOn(toast, 'error').mockReturnValue('shown')
    const { result } = renderPayment()
    let quote: unknown = 'unset'
    await act(async () => {
      quote = await result.current.calculatePaymentAmount(
        10,
        PAYMENT_TYPES.WOOSHPAY,
        { notifyFailure: true }
      )
    })

    expect(quote).toEqual({ status: 'failed' })
    expect(result.current.amount).toBe(0)
    expect(result.current.paymentInCny).toBe(false)
    expect(result.current.hasQuote).toBe(false)
    expect(error).toHaveBeenCalledWith('Payment amount is too high')
  })

  test.each([
    { amount: 10001, tokensPerUnit: undefined },
    { amount: 1_250_000, tokensPerUnit: 500000 },
  ])(
    'a WooshPay amount of $amount is refused before asking the server',
    async ({ amount, tokensPerUnit }) => {
      const post = vi.spyOn(api, 'post')
      const error = vi.spyOn(toast, 'error').mockReturnValue('shown')
      const { result } = renderPayment()
      let quote: unknown = 'unset'
      await act(async () => {
        quote = await result.current.calculatePaymentAmount(
          amount,
          PAYMENT_TYPES.WOOSHPAY,
          { tokensPerUnit, notifyFailure: true }
        )
      })

      expect(quote).toEqual({ status: 'failed' })
      expect(post).not.toHaveBeenCalled()
      expect(error).toHaveBeenCalledTimes(1)
    }
  )

  test('a WooshPay quote is marked as a CNY amount', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        message: 'success',
        data: { amount: '7.30' },
      },
    })
    const { result } = renderPayment()
    await act(async () => {
      await result.current.calculatePaymentAmount(1, PAYMENT_TYPES.WOOSHPAY)
    })

    expect(result.current.amount).toBe(7.3)
    expect(result.current.paymentInCny).toBe(true)
    expect(result.current.hasQuote).toBe(true)
  })
})

describe('payment quote request ordering', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((r) => {
      resolve = r
    })
    return { promise, resolve }
  }

  const regularReply = (amount: string) => ({
    data: { message: 'success', data: amount },
  })
  const wooshpayReply = (amount: string) => ({
    data: { message: 'success', data: { amount } },
  })

  test('an older request that resolves last does not overwrite the latest quote', async () => {
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    vi.spyOn(api, 'post')
      .mockReturnValueOnce(first.promise as never)
      .mockReturnValueOnce(second.promise as never)
    const { result } = renderHook(() => usePayment())

    let alipayQuote: unknown
    let wooshpayQuote: unknown
    let pending: Promise<unknown>[] = []
    act(() => {
      pending = [
        result.current
          .calculatePaymentAmount(1, 'alipay')
          .then((q) => (alipayQuote = q)),
        result.current
          .calculatePaymentAmount(1, PAYMENT_TYPES.WOOSHPAY)
          .then((q) => (wooshpayQuote = q)),
      ]
    })
    await act(async () => {
      second.resolve(wooshpayReply('7.30'))
      await pending[1]
    })

    expect(result.current.amount).toBe(7.3)
    expect(result.current.paymentInCny).toBe(true)
    expect(result.current.calculating).toBe(false)

    await act(async () => {
      first.resolve(regularReply('1.00'))
      await pending[0]
    })

    expect(result.current.amount).toBe(7.3)
    expect(result.current.paymentInCny).toBe(true)
    expect(result.current.calculating).toBe(false)
    // Only the latest call resolves to its answer; the replaced one says so.
    expect(alipayQuote).toEqual({ status: 'superseded' })
    expect(wooshpayQuote).toEqual({
      status: 'quoted',
      quote: { amount: 7.3, inCny: true },
    })
  })

  test('calculating stays true until the latest request finishes, even if an older one ends first', async () => {
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    vi.spyOn(api, 'post')
      .mockReturnValueOnce(first.promise as never)
      .mockReturnValueOnce(second.promise as never)
    const { result } = renderHook(() => usePayment())

    let pending: Promise<unknown>[] = []
    act(() => {
      pending = [
        result.current.calculatePaymentAmount(1, 'alipay'),
        result.current.calculatePaymentAmount(2, 'alipay'),
      ]
    })
    await act(async () => {
      first.resolve(regularReply('1.00'))
      await pending[0]
    })

    expect(result.current.calculating).toBe(true)
    expect(result.current.amount).toBe(0)

    await act(async () => {
      second.resolve(regularReply('2.00'))
      await pending[1]
    })

    expect(result.current.calculating).toBe(false)
    expect(result.current.amount).toBe(2)
  })

  test('a request in flight when the local WooshPay check clears the quote no longer writes it', async () => {
    const stale = deferred<unknown>()
    vi.spyOn(api, 'post').mockReturnValueOnce(stale.promise as never)
    const { result } = renderHook(() => usePayment())

    let pending: Promise<unknown> = Promise.resolve()
    act(() => {
      pending = result.current.calculatePaymentAmount(
        10,
        PAYMENT_TYPES.WOOSHPAY
      )
    })
    expect(result.current.calculating).toBe(true)

    await act(async () => {
      await result.current.calculatePaymentAmount(10001, PAYMENT_TYPES.WOOSHPAY)
    })
    expect(result.current.amount).toBe(0)
    expect(result.current.calculating).toBe(false)

    await act(async () => {
      stale.resolve(wooshpayReply('73.00'))
      await pending
    })

    expect(result.current.amount).toBe(0)
    expect(result.current.paymentInCny).toBe(false)
    expect(result.current.calculating).toBe(false)
  })

  test('a quote that succeeds after another amount was chosen resolves to superseded while the new quote is pending', async () => {
    // Choosing WooshPay quotes amount 10; a preset of 20 is chosen before
    // that answer arrives.
    const chosen = deferred<unknown>()
    const preset = deferred<unknown>()
    vi.spyOn(api, 'post')
      .mockReturnValueOnce(chosen.promise as never)
      .mockReturnValueOnce(preset.promise as never)
    const { result } = renderHook(() => usePayment())

    let pending: Promise<unknown>[] = []
    act(() => {
      pending = [
        result.current.calculatePaymentAmount(10, PAYMENT_TYPES.WOOSHPAY, {
          notifyFailure: true,
        }),
        result.current.calculatePaymentAmount(20, PAYMENT_TYPES.WOOSHPAY),
      ]
    })
    let chosenResult: unknown
    await act(async () => {
      chosen.resolve(wooshpayReply('73.00'))
      chosenResult = await pending[0]
    })

    expect(chosenResult).toEqual({ status: 'superseded' })
    expect(result.current.calculating).toBe(true)
    expect(result.current.hasQuote).toBe(false)
  })

  test('a replaced quote that fails resolves to superseded without an error toast', async () => {
    const chosen = deferred<unknown>()
    const preset = deferred<unknown>()
    vi.spyOn(api, 'post')
      .mockReturnValueOnce(chosen.promise as never)
      .mockReturnValueOnce(preset.promise as never)
    const error = vi.spyOn(toast, 'error').mockReturnValue('shown')
    const { result } = renderHook(() => usePayment())

    let pending: Promise<unknown>[] = []
    act(() => {
      pending = [
        result.current.calculatePaymentAmount(10, PAYMENT_TYPES.WOOSHPAY, {
          notifyFailure: true,
        }),
        result.current.calculatePaymentAmount(20, PAYMENT_TYPES.WOOSHPAY),
      ]
    })
    let chosenResult: unknown
    await act(async () => {
      chosen.resolve({
        data: { message: 'error', data: 'Payment amount is too high' },
      })
      chosenResult = await pending[0]
    })

    expect(chosenResult).toEqual({ status: 'superseded' })
    expect(error).not.toHaveBeenCalled()
  })

  test('the latest quote failing leaves no quote even after an older one succeeded', async () => {
    const chosen = deferred<unknown>()
    const preset = deferred<unknown>()
    vi.spyOn(api, 'post')
      .mockReturnValueOnce(chosen.promise as never)
      .mockReturnValueOnce(preset.promise as never)
    const { result } = renderHook(() => usePayment())

    let pending: Promise<unknown>[] = []
    act(() => {
      pending = [
        result.current.calculatePaymentAmount(10, PAYMENT_TYPES.WOOSHPAY),
        result.current.calculatePaymentAmount(20, PAYMENT_TYPES.WOOSHPAY),
      ]
    })
    await act(async () => {
      chosen.resolve(wooshpayReply('73.00'))
      await pending[0]
    })
    let presetResult: unknown
    await act(async () => {
      preset.resolve({
        data: { message: 'error', data: 'Payment amount is too high' },
      })
      presetResult = await pending[1]
    })

    expect(presetResult).toEqual({ status: 'failed' })
    expect(result.current.hasQuote).toBe(false)
    expect(result.current.amount).toBe(0)
    expect(result.current.calculating).toBe(false)
  })
})

describe('hosted checkout redirect', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    window.location.hash = ''
  })

  async function pay(paymentType: string, payLink: string) {
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { message: 'success', data: { pay_link: payLink } },
    })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { result } = renderHook(() => usePayment())
    let succeeded = false
    await act(async () => {
      succeeded = await result.current.processPayment(10, paymentType)
    })
    return { succeeded, open }
  }

  test('WooshPay redirects in the same tab instead of opening a popup', async () => {
    // A fragment-only change keeps jsdom on the page while still recording
    // the navigation in location.href.
    const payLink = `${window.location.origin}${window.location.pathname}#wooshpay-checkout`
    const { succeeded, open } = await pay(PAYMENT_TYPES.WOOSHPAY, payLink)

    expect(succeeded).toBe(true)
    expect(open).not.toHaveBeenCalled()
    expect(window.location.href).toBe(payLink)
  })

  test.each(['javascript:alert(1)', 'data:text/html,x', '/relative/path'])(
    'WooshPay refuses the pay_link %j: no navigation, error toast, returns false',
    async (payLink) => {
      const error = vi.spyOn(toast, 'error').mockReturnValue('shown')
      const before = window.location.href
      const { succeeded, open } = await pay(PAYMENT_TYPES.WOOSHPAY, payLink)

      expect(succeeded).toBe(false)
      expect(open).not.toHaveBeenCalled()
      expect(window.location.href).toBe(before)
      expect(error).toHaveBeenCalledWith('Invalid payment redirect URL')
    }
  )

  test('processing stays true after WooshPay starts the same-page redirect', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        message: 'success',
        data: {
          pay_link: `${window.location.origin}${window.location.pathname}#wooshpay-checkout`,
        },
      },
    })
    const { result } = renderHook(() => usePayment())
    await act(async () => {
      await result.current.processPayment(10, PAYMENT_TYPES.WOOSHPAY)
    })

    expect(result.current.processing).toBe(true)
  })

  test('processing is released when a same-page redirect has not left the page after the timeout', async () => {
    vi.useFakeTimers()
    try {
      vi.spyOn(api, 'post').mockResolvedValue({
        data: {
          message: 'success',
          data: {
            pay_link: `${window.location.origin}${window.location.pathname}#wooshpay-checkout`,
          },
        },
      })
      const { result } = renderHook(() => usePayment())
      await act(async () => {
        await result.current.processPayment(10, PAYMENT_TYPES.WOOSHPAY)
      })
      expect(result.current.processing).toBe(true)

      act(() => {
        vi.advanceTimersByTime(REDIRECT_PROCESSING_TIMEOUT_MS - 1)
      })
      expect(result.current.processing).toBe(true)

      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(result.current.processing).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  test('processing is released when the page is restored from the back/forward cache', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        message: 'success',
        data: {
          pay_link: `${window.location.origin}${window.location.pathname}#wooshpay-checkout`,
        },
      },
    })
    const { result } = renderHook(() => usePayment())
    await act(async () => {
      await result.current.processPayment(10, PAYMENT_TYPES.WOOSHPAY)
    })
    expect(result.current.processing).toBe(true)

    act(() => {
      window.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: false })
      )
    })
    expect(result.current.processing).toBe(true)

    act(() => {
      window.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: true })
      )
    })
    expect(result.current.processing).toBe(false)
  })

  test('processing is released and the payment fails when assigning the WooshPay redirect throws', async () => {
    const error = vi.spyOn(toast, 'error').mockReturnValue('shown')
    const success = vi.spyOn(toast, 'success').mockReturnValue('shown')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        message: 'success',
        data: { pay_link: 'https://checkout.wooshpay.com/pay/cs_test' },
      },
    })
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      set href(_value: string) {
        throw new Error('Navigation refused')
      },
    } as Location)
    const { result } = renderHook(() => usePayment())
    let succeeded = true
    await act(async () => {
      succeeded = await result.current.processPayment(
        10,
        PAYMENT_TYPES.WOOSHPAY
      )
    })

    expect(succeeded).toBe(false)
    expect(result.current.processing).toBe(false)
    expect(error).toHaveBeenCalledTimes(1)
    expect(success).not.toHaveBeenCalled()
  })

  test('processing is released when WooshPay refuses the pay_link', async () => {
    vi.spyOn(toast, 'error').mockReturnValue('shown')
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { message: 'success', data: { pay_link: 'javascript:alert(1)' } },
    })
    const { result } = renderHook(() => usePayment())
    await act(async () => {
      await result.current.processPayment(10, PAYMENT_TYPES.WOOSHPAY)
    })

    expect(result.current.processing).toBe(false)
  })

  test('processing is released after Stripe opens its checkout', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        message: 'success',
        data: { pay_link: 'https://checkout.stripe.com/c/pay/cs_test' },
      },
    })
    vi.spyOn(window, 'open').mockReturnValue(null)
    const { result } = renderHook(() => usePayment())
    await act(async () => {
      await result.current.processPayment(10, PAYMENT_TYPES.STRIPE)
    })

    expect(result.current.processing).toBe(false)
  })

  test('Stripe still opens its checkout in a new tab', async () => {
    const payLink = 'https://checkout.stripe.com/c/pay/cs_test'
    const { succeeded, open } = await pay(PAYMENT_TYPES.STRIPE, payLink)

    expect(succeeded).toBe(true)
    expect(open).toHaveBeenCalledWith(payLink, '_blank')
  })
})
