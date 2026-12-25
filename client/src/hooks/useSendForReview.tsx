import { useConfirm } from '@/components/ConfirmDialog'
import { getContactDetails } from '@/services/articleRequests.service'
import { runHelpAction } from '@/services/help.service'

export function useSendForReview() {
  const [confirm, dialog] = useConfirm()
  const send = async (articleId: number) => {
    const found = await getContactDetails(articleId)
    if (
      found.length &&
      !(await confirm({
        title: 'Send it with contact details?',
        body: 'Everyone can read this article after it’s published. It has something that looks like an email address or phone number:',
        effects: found,
        confirmLabel: 'Send anyway',
        cancelLabel: 'Go back',
      }))
    )
      return false
    await runHelpAction(articleId, 'submit')
    return true
  }
  return [send, dialog] as const
}
