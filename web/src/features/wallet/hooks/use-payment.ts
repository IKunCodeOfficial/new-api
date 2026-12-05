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
import i18next from 'i18next'
import { useState, useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'

import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import {
  calculateAmount,
  calculateStripeAmount,
  calculateWaffoAmount,
  calculateWaffoPancakeAmount,
  calculateWooshpayAmount,
  requestPayment,
  requestStripePayment,
  requestWooshpayPayment,
  isApiSuccess,
} from '../api'
import {
  getWooshpayAmountError,
  isSafeHttpCheckoutUrl,
  isStripePayment,
  isWaffoPayment,
  isWaffoPancakePayment,
  isWooshpayPayment,
  submitPaymentForm,
} from '../lib'
import type {
  AmountRequest,
  AmountResponse,
  PaymentQuote,
  WooshpayAmountResponse,
} from '../types'

// ============================================================================
// Payment Hook
// ============================================================================

type AmountCalculator = (request: AmountRequest) => Promise<AmountResponse>

export interface PaymentAmountCalculators {
  regular: AmountCalculator
  stripe: AmountCalculator
  wooshpay: (request: AmountRequest) => Promise<WooshpayAmountResponse>
  waffo: AmountCalculator
  waffoPancake: AmountCalculator
}

const EMPTY_QUOTE: PaymentQuote = { amount: 0 }

/**
 * How long processing stays set after a same-page redirect starts. If the
 * page is still here by then, the navigation was cancelled or failed.
 */
export const REDIRECT_PROCESSING_TIMEOUT_MS = 15_000

const defaultPaymentAmountCalculators: PaymentAmountCalculators = {
  regular: calculateAmount,
  stripe: calculateStripeAmount,
  wooshpay: calculateWooshpayAmount,
  waffo: calculateWaffoAmount,
  waffoPancake: calculateWaffoPancakeAmount,
}

/**
 * Asks the server what paymentType charges for topupAmount. WooshPay answers
 * with the amount in CNY. A failed request throws the server's error; it is
 * never a zero amount.
 */
export async function requestPaymentAmount(
  topupAmount: number,
  paymentType: string,
  calculators: PaymentAmountCalculators = defaultPaymentAmountCalculators
): Promise<PaymentQuote> {
  const fallback = i18next.t('Failed to calculate the payment amount')
  if (isWooshpayPayment(paymentType)) {
    const response = await calculators.wooshpay({ amount: topupAmount })
    const amount = Number.parseFloat(response.data?.amount ?? '')
    if (!isApiSuccess(response) || !response.data || !Number.isFinite(amount)) {
      throw createServerError(response, fallback)
    }
    return { amount, inCny: true }
  }

  let calculator = calculators.regular
  if (isStripePayment(paymentType)) {
    calculator = calculators.stripe
  } else if (isWaffoPayment(paymentType)) {
    calculator = calculators.waffo
  } else if (isWaffoPancakePayment(paymentType)) {
    calculator = calculators.waffoPancake
  }

  const response = await calculator({ amount: topupAmount })
  if (!isApiSuccess(response) || !response.data) {
    throw createServerError(response, fallback)
  }
  return { amount: Number.parseFloat(response.data) }
}

/**
 * Outcome of one calculatePaymentAmount call. A call is superseded once a
 * later call starts: its answer is not the one shown, so the caller must not
 * act on it (for example open the confirm dialog).
 */
export type PaymentQuoteResult =
  | { status: 'quoted'; quote: PaymentQuote }
  | { status: 'failed' }
  | { status: 'superseded' }

export interface CalculatePaymentAmountOptions {
  /** Units of the Tokens display, which WooshPay amounts must be multiples of */
  tokensPerUnit?: number
  /** Show why the amount cannot be paid (on choosing a payment method) */
  notifyFailure?: boolean
}

export function usePayment() {
  const [quote, setQuote] = useState<PaymentQuote>(EMPTY_QUOTE)
  const [calculating, setCalculating] = useState(false)
  const [processing, setProcessing] = useState(false)
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearRedirectTimer = useCallback(() => {
    if (redirectTimerRef.current !== null) {
      clearTimeout(redirectTimerRef.current)
      redirectTimerRef.current = null
    }
  }, [])

  // Clear the redirect fallback timer on unmount.
  useEffect(() => clearRedirectTimer, [clearRedirectTimer])

  // Pressing Back on the checkout page can restore this page from the
  // back/forward cache with processing still true; release it then.
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        clearRedirectTimer()
        setProcessing(false)
      }
    }
    window.addEventListener('pageshow', handlePageShow)
    return () => window.removeEventListener('pageshow', handlePageShow)
  }, [clearRedirectTimer])

  // Every call takes a number; only the latest call may write quote and
  // calculating, so a slower earlier request cannot overwrite a newer answer.
  const latestQuoteRequestRef = useRef(0)

  // Calculate payment amount. Resolves to failed when the amount cannot be
  // paid with paymentType; the shown amount then falls back to 0. A call
  // that a later call has replaced by the time it ends resolves to
  // superseded, whatever its own answer was.
  const calculatePaymentAmount = useCallback(
    async (
      topupAmount: number,
      paymentType: string,
      options: CalculatePaymentAmountOptions = {}
    ): Promise<PaymentQuoteResult> => {
      latestQuoteRequestRef.current += 1
      const requestId = latestQuoteRequestRef.current
      const isLatest = () => requestId === latestQuoteRequestRef.current

      if (isWooshpayPayment(paymentType)) {
        // The server gives the same answers; checking first spares the
        // request and explains the refusal right away.
        const amountError = getWooshpayAmountError(
          topupAmount,
          options.tokensPerUnit
        )
        if (amountError) {
          // Taking the number above already invalidated any request in
          // flight, whose finally block will no longer reset calculating.
          setQuote(EMPTY_QUOTE)
          setCalculating(false)
          if (options.notifyFailure) {
            toast.error(i18next.t(amountError.key, amountError.params))
          }
          return { status: 'failed' }
        }
      }
      try {
        setCalculating(true)
        const calculated = await requestPaymentAmount(topupAmount, paymentType)
        if (!isLatest()) {
          return { status: 'superseded' }
        }
        setQuote(calculated)
        return { status: 'quoted', quote: calculated }
      } catch (error) {
        if (!isLatest()) {
          return { status: 'superseded' }
        }
        setQuote(EMPTY_QUOTE)
        if (options.notifyFailure) {
          handleServerError(
            error,
            i18next.t('Failed to calculate the payment amount')
          )
        }
        return { status: 'failed' }
      } finally {
        if (isLatest()) {
          setCalculating(false)
        }
      }
    },
    []
  )

  // Process payment
  const processPayment = useCallback(
    async (topupAmount: number, paymentType: string) => {
      // Set once the browser is told to leave the page: processing then
      // stays true so the payment cannot be submitted again before unload.
      let leavingPage = false
      try {
        setProcessing(true)

        const isStripe = isStripePayment(paymentType)
        const isWooshpay = isWooshpayPayment(paymentType)
        const isPayLinkGateway = isStripe || isWooshpay
        const amount = Math.floor(topupAmount)

        let response
        if (isStripe) {
          response = await requestStripePayment({
            amount,
            payment_method: 'stripe',
          })
        } else if (isWooshpay) {
          response = await requestWooshpayPayment({
            amount,
            payment_method: 'wooshpay',
          })
        } else {
          response = await requestPayment({
            amount,
            payment_method: paymentType,
          })
        }

        if (!isApiSuccess(response)) {
          handleServerError(response, i18next.t('Payment request failed'))
          return false
        }

        // Stripe and WooshPay return a hosted checkout link. WooshPay
        // redirects in the same tab like Waffo Pancake: the user gesture is
        // lost across the await, so a new window would be popup-blocked.
        if (isPayLinkGateway && response.data?.pay_link) {
          const payLink = response.data.pay_link as string
          if (isWooshpay) {
            if (!isSafeHttpCheckoutUrl(payLink)) {
              toast.error(i18next.t('Invalid payment redirect URL'))
              return false
            }
            // Marked only once the assignment has not thrown: a navigation
            // refused on the spot must release processing in finally.
            window.location.href = payLink
            leavingPage = true
            toast.success(i18next.t('Redirecting to payment page...'))
            // Fallback for a navigation that never happens (cancelled,
            // blocked or failed): release processing if still here.
            clearRedirectTimer()
            redirectTimerRef.current = setTimeout(() => {
              redirectTimerRef.current = null
              setProcessing(false)
            }, REDIRECT_PROCESSING_TIMEOUT_MS)
          } else {
            toast.success(i18next.t('Redirecting to payment page...'))
            window.open(payLink, '_blank')
          }
          return true
        }

        // Handle epay form payment
        if (!isPayLinkGateway && response.data) {
          const url = (response as unknown as { url?: string }).url
          if (url) {
            submitPaymentForm(url, response.data)
            toast.success(i18next.t('Redirecting to payment page...'))
            return true
          }
        }

        return false
      } catch (error) {
        handleServerError(error, i18next.t('Payment request failed'))
        return false
      } finally {
        if (!leavingPage) {
          setProcessing(false)
        }
      }
    },
    [clearRedirectTimer]
  )

  return {
    amount: quote.amount,
    paymentInCny: quote.inCny === true,
    /** Whether the latest request ended with a quote (the amount is not a fallback 0) */
    hasQuote: quote !== EMPTY_QUOTE,
    calculating,
    processing,
    calculatePaymentAmount,
    processPayment,
  }
}
