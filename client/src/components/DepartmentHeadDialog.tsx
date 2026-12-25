import { useState } from 'react'
import api from '@/services/api'
import { AdminDialog } from './AdminDialog'
import { PersonSearch, PickedPerson, type FoundPerson } from './patterns/PersonSearch'

type Person = { id: number; displayName: string; jobTitle?: string | null }
export type DepartmentWithHead = {
  id: number
  name: string
  head?: Person | null
}

const asFound = ({ id, displayName, jobTitle }: Person): FoundPerson => ({ id, displayName, detail: jobTitle })

async function findActivePeople(search: string, signal: AbortSignal) {
  const { data } = await api.get<{ items: Person[] }>('/users', {
    params: { search, status: 'ACTIVE', pageSize: 8 },
    signal,
  })
  return data.items.map(asFound)
}

export function DepartmentHeadDialog({
  department,
  onClose,
  onDone,
  onReload,
}: {
  department: DepartmentWithHead
  onClose: () => void
  onDone: () => void
  onReload: () => void
}) {
  const [head, setHead] = useState<FoundPerson | null>(department.head ? asFound(department.head) : null)
  const changed = (head?.id ?? null) !== (department.head?.id ?? null)
  return (
    <AdminDialog
      title={`Head of ${department.name}`}
      description="Approves when no line manager can. Gives no other access."
      submitLabel="Save"
      valid={changed}
      missing="No changes yet."
      submit={() =>
        api.put(`/organization/departments/${department.id}/head`, {
          userId: head?.id ?? null,
        })
      }
      onClose={onClose}
      onDone={onDone}
      onReload={onReload}
    >
      {head && (
        <PickedPerson
          person={head}
          removeLabel={`Remove ${head.displayName} as department head`}
          onRemove={() => setHead(null)}
        />
      )}
      <div className="field">
        <span>{head ? 'Choose someone else' : 'Choose a person'}</span>
        <PersonSearch
          label="Find a department head"
          placeholder="Search by name or email"
          find={findActivePeople}
          exclude={head ? [head.id] : []}
          onPick={setHead}
        />
      </div>
    </AdminDialog>
  )
}
