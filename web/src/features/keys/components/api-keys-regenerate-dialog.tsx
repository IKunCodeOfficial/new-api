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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { handleServerError } from '@/lib/handle-server-error'

import { regenerateAllApiKeys } from '../api'
import { ERROR_MESSAGES } from '../constants'
import { useApiKeys } from './api-keys-provider'

export function ApiKeysRegenerateDialog() {
  const { t } = useTranslation()
  const { open, setOpen, triggerRefresh, forgetResolvedKeys } = useApiKeys()
  const queryClient = useQueryClient()
  const [isRegenerating, setIsRegenerating] = useState(false)

  const handleConfirm = async () => {
    setIsRegenerating(true)
    try {
      const result = await regenerateAllApiKeys()
      if (result.success) {
        toast.success(
          t('Regenerated {{count}} API key(s)', {
            count: result.data?.count ?? 0,
          })
        )
        forgetResolvedKeys()
        // Chat links cache the first enabled key's secret.
        void queryClient.invalidateQueries({ queryKey: ['chat-active-key'] })
        triggerRefresh()
        setOpen(null)
      } else {
        handleServerError(result, t(ERROR_MESSAGES.REGENERATE_FAILED))
      }
    } catch (error) {
      handleServerError(error, t(ERROR_MESSAGES.UNEXPECTED))
    } finally {
      setIsRegenerating(false)
    }
  }

  return (
    <ConfirmDialog
      destructive
      open={open === 'regenerate-all'}
      onOpenChange={(isOpen) => !isOpen && setOpen(null)}
      handleConfirm={handleConfirm}
      isLoading={isRegenerating}
      className='max-w-md'
      title={t('Regenerate all API keys?')}
      desc={
        <>
          {t(
            'Every API key gets a new secret. Names, quotas, groups and limits stay the same.'
          )}{' '}
          <br />
          {t(
            'The current secrets stop working immediately, so update every application that uses them.'
          )}
        </>
      }
      confirmText={t('Regenerate all')}
    />
  )
}
