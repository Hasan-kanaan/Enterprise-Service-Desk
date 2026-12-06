import { useResource } from './useResource'
import { getFeatures, type FeatureKey } from '@/services/settings.service'

/**
 * Whether an administrator has this feature switched on. Unknown (still
 * loading, or the check failed) counts as on; the server still enforces it.
 */
export function useFeature(key: FeatureKey) {
  const features = useResource(getFeatures)
  return features.data ? features.data[key] : true
}
