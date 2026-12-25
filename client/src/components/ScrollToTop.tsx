import { useEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

export function ScrollToTop() {
  const { pathname, hash } = useLocation()
  const back = useNavigationType() === 'POP'
  useEffect(() => {
    if (!back && !hash) window.scrollTo(0, 0)
  }, [pathname, hash, back])
  return null
}
