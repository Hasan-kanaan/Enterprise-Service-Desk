import { useSearchParams } from 'react-router-dom'

/** List filters in the URL. Any filter or search change goes back to page 1. */
export function useListFilters() {
  const [params, setParams] = useSearchParams()
  const get = (name: string) => params.get(name) ?? ''
  const getMany = (name: string) => params.getAll(name).flatMap(value => value.split(',')).filter(Boolean)
  const set = (name: string, value: string) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (value) next.set(name, value)
        else next.delete(name)
        next.delete('page')
        return next
      },
      { replace: name === 'search' },
    )
  const setMany = (name: string, values: string[]) =>
    setParams(previous => {
      const next = new URLSearchParams(previous)
      next.delete(name)
      values.forEach(value => next.append(name, value))
      next.delete('page')
      return next
    })
  /** Replaces the listed params in one navigation (e.g. applying a saved view). */
  const replace = (names: string[], values: Record<string, string | string[] | undefined>) =>
    setParams(previous => {
      const next = new URLSearchParams(previous)
      names.forEach(name => next.delete(name))
      for (const [name, value] of Object.entries(values)) {
        if (Array.isArray(value)) value.forEach(item => next.append(name, item))
        else if (value) next.set(name, value)
      }
      next.delete('page')
      return next
    })
  return { get, set, getMany, setMany, replace }
}
