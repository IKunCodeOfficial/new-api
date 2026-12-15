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
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SignOutDialog } from '@/components/sign-out-dialog'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { logout } from '@/features/auth/api'
import { getSelf } from '@/lib/api'
import { clearAuthenticatedClientState } from '@/lib/auth-session'
import { handleServerError } from '@/lib/handle-server-error'
import { useAuthStore } from '@/stores/auth-store'

import { ChangePasswordDialog } from './dialogs/change-password-dialog'

// Accounts whose password was last set before the 2026-12-16 security
// incident must change it before using the console. The server enforces the
// same rule (AUTH_PASSWORD_CHANGE_REQUIRED); this screen only guides the user.
export function PasswordChangeRequiredGate() {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const setUser = useAuthStore((state) => state.auth.setUser)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [changeOpen, setChangeOpen] = useState(false)
  const [signOutOpen, setSignOutOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)

  if (!user) return null
  const resetByEmail = user.password_change_method === 'email'

  // The reset link proves control of the mailbox; the current password may
  // have been cracked from the leaked hash, so it cannot be used here.
  const startEmailReset = async () => {
    setLeaving(true)
    try {
      const response = await logout()
      if (!response.success) {
        handleServerError(response, t('Failed to sign out session'))
        return
      }
      clearAuthenticatedClientState(queryClient)
      void navigate({ to: '/forgot-password', replace: true })
    } catch (error: unknown) {
      handleServerError(error, t('Failed to sign out session'))
    } finally {
      setLeaving(false)
    }
  }

  const handleChanged = async () => {
    try {
      const response = await getSelf()
      if (response?.success && response.data) {
        setUser(response.data)
        return
      }
    } catch {
      // The password is already changed; fall through to unlock locally.
    }
    setUser({ ...user, password_change_required: false })
  }

  return (
    <main
      id='content'
      className='flex min-h-svh items-center justify-center p-4'
    >
      <Card className='w-full max-w-lg'>
        <CardHeader>
          <CardTitle className='flex items-center gap-2'>
            <ShieldAlert
              aria-hidden='true'
              className='size-5 shrink-0 text-amber-500'
            />
            {t('Change your password to continue')}
          </CardTitle>
          <CardDescription>
            {t(
              'We are very sorry. Because system protection has been hardened, API keys created before 2026-12-16 01:00:00 (Beijing time) can no longer be used. The strength of password encryption has also been upgraded. To keep your account secure, please change your password before continuing.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className='text-muted-foreground space-y-2 text-sm'>
          {resetByEmail && (
            <p>
              {t(
                'For your security, reset your password with a link sent to your email {{email}}. You will be signed out first.',
                { email: user.email }
              )}
            </p>
          )}
          <p>
            {t(
              'After changing your password, open the API Keys page and use Regenerate All Keys to get new keys.'
            )}
          </p>
        </CardContent>
        <CardFooter className='flex flex-wrap justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            onClick={() => setSignOutOpen(true)}
          >
            {t('Sign out')}
          </Button>
          {resetByEmail ? (
            <Button
              type='button'
              disabled={leaving}
              onClick={() => void startEmailReset()}
            >
              {t('Reset password by email')}
            </Button>
          ) : (
            <Button type='button' onClick={() => setChangeOpen(true)}>
              {t('Change Password')}
            </Button>
          )}
        </CardFooter>
      </Card>
      <ChangePasswordDialog
        open={changeOpen && !resetByEmail}
        onOpenChange={setChangeOpen}
        username={user.username}
        hasPassword={user.has_password}
        onSuccess={handleChanged}
      />
      <SignOutDialog open={signOutOpen} onOpenChange={setSignOutOpen} />
    </main>
  )
}
