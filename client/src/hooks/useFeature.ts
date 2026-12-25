import { useEffect, useEffectEvent } from 'react'
import { useResource } from './useResource'
import { getFeatures, onFeaturesSaved, type FeatureKey } from '@/services/settings.service'

export function useFeatures() {
  const features = useResource(getFeatures)
  const saved = useEffectEvent(() => void features.refresh())
  useEffect(() => onFeaturesSaved(() => saved()), [])
  return features
}

/**
 * Whether an administrator has this feature switched on. Unknown (still
 * loading, or the check failed) counts as on; the server still enforces it.
 */
export function useFeature(key: FeatureKey) {
  const features = useFeatures()
  return features.data ? features.data[key] : true
}
