/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Central feature switches for Imbris.
 * Flip any switch back to `true` to restore the feature cleanly without losing code.
 */
export const FEATURE_FLAGS = {
  /** AI Image Studio & Code-to-Image generation */
  IMAGE_STUDIO_ENABLED: false,
  /** AI Video Studio & 8s Video generation */
  VIDEO_STUDIO_ENABLED: false,
} as const;

export const IMAGE_VIDEO_STUDIO_ENABLED =
  FEATURE_FLAGS.IMAGE_STUDIO_ENABLED || FEATURE_FLAGS.VIDEO_STUDIO_ENABLED;
