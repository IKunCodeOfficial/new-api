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
import {
  AxiosError,
  AxiosHeaders,
  type InternalAxiosRequestConfig,
} from 'axios'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

function rejectWith(status: number, data: unknown) {
  return async (config: InternalAxiosRequestConfig) => {
    throw new AxiosError('rejected', undefined, config, undefined, {
      status,
      statusText: String(status),
      headers: {},
      config: { ...config, headers: new AxiosHeaders() },
      data,
    })
  }
}

beforeEach(() => {
  useAuthStore.getState().auth.setUser({ id: 3, username: 'user', role: 1 })
})

afterEach(() => {
  useAuthStore.getState().auth.reset('idle')
})

it('shows the password change screen when the server requires a password change', async () => {
  await expect(
    api.get('/api/token/', {
      skipErrorHandler: true,
      adapter: rejectWith(403, {
        success: false,
        code: 'AUTH_PASSWORD_CHANGE_REQUIRED',
        message:
          'For your account security, change your password before continuing',
      }),
    })
  ).rejects.toThrow()

  expect(useAuthStore.getState().auth.user?.password_change_required).toBe(true)
})

it('leaves the user unchanged for other permission errors', async () => {
  await expect(
    api.get('/api/token/', {
      skipErrorHandler: true,
      adapter: rejectWith(403, {
        success: false,
        code: 'AUTH_INSUFFICIENT_PRIVILEGE',
      }),
    })
  ).rejects.toThrow()

  expect(
    useAuthStore.getState().auth.user?.password_change_required
  ).toBeUndefined()
})
