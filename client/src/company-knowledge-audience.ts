import type { CompanyKnowledgeAudience } from './types/companyKnowledge'

export const COMPANY_KNOWLEDGE_DEFAULT_AUDIENCE: CompanyKnowledgeAudience = 'SUPPORT'

export const companyKnowledgeAudiences: {
  value: CompanyKnowledgeAudience
  label: string
  description: string
  tone: 'info' | 'neutral' | 'warning'
}[] = [
  { value: 'EVERYONE', label: 'Everyone', description: 'All employees, also through the assistant', tone: 'info' },
  { value: 'SUPPORT', label: 'Support staff', description: 'Agents and managers get it in suggested solutions', tone: 'neutral' },
  { value: 'ADMINS', label: 'Admins only', description: 'Never used in AI answers', tone: 'warning' },
]

export const companyKnowledgeAudience = (value: CompanyKnowledgeAudience) =>
  companyKnowledgeAudiences.find((audience) => audience.value === value)

export function companyKnowledgeAudienceEffects(from: CompanyKnowledgeAudience, to: CompanyKnowledgeAudience) {
  if (from === to) return []
  const effects = {
    EVERYONE: ['The assistant can use it to answer all employees. They can’t open the document itself.'],
    SUPPORT: ['Agents and managers get it in suggested solutions.'],
    ADMINS: ['New suggested solutions don’t use it.', 'Saved suggestions that name it as a source are hidden.'],
  }[to]
  return from === 'EVERYONE'
    ? [...effects, 'New assistant answers don’t use it. Answers people already got stay in their chats.']
    : effects
}
