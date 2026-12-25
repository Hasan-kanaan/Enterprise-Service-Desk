import { useState } from 'react'
import {
  companyKnowledgeAudienceEffects,
  companyKnowledgeAudiences,
} from '@/company-knowledge-audience'
import { setCompanyKnowledgeAudience } from '@/services/company-knowledge.service'
import type { CompanyKnowledgeDocument } from '@/types/companyKnowledge'
import { OperationDialog } from './OperationDialog'
import { Notice } from './patterns/Notice'
import { RadioCards } from './patterns/RadioCards'

export function CompanyKnowledgeAudienceDialog({
  document,
  onClose,
  onDone,
}: {
  document: Pick<CompanyKnowledgeDocument, 'id' | 'title' | 'audience'>
  onClose: () => void
  onDone: () => void
}) {
  const [audience, setAudience] = useState(document.audience)
  const effects = companyKnowledgeAudienceEffects(document.audience, audience)
  return (
    <OperationDialog
      title="Who may read this"
      description={document.title}
      submitLabel="Save"
      recordName="document"
      valid={effects.length > 0}
      missing="Pick another choice to change it."
      onClose={onClose}
      onDone={onDone}
      submit={() => setCompanyKnowledgeAudience(document.id, audience)}
    >
      <RadioCards legend="Who may read this?" value={audience} onChange={setAudience} options={companyKnowledgeAudiences} />
      {effects.length > 0 && (
        <Notice tone={audience === 'EVERYONE' ? 'warning' : 'info'} title="What changes">
          <ul className="m-0 grid gap-1 pl-4">
            {effects.map((effect) => <li key={effect}>{effect}</li>)}
          </ul>
        </Notice>
      )}
    </OperationDialog>
  )
}
