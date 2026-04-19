// Visual metadata extraction for image items — computed at Phase 2 embed time.
//
// Produces:
//   dominant_color — named HSL bucket (e.g. "blue", "green")
//   clip_labels    — top-3 zero-shot scene/object labels using CLIP similarity
//
// Results are merged into items.metadata_json before the SQLite commit.

// import { RawImage } from '@huggingface/transformers'
import { computeClipLabels } from './clip-labels'

// ─── Public API ───────────────────────────────────────────────────────────────

export type ImageVisualMetadata = {
  dominant_color: string
  clip_labels: string[]
}

/**
 * Extract dominant color and zero-shot CLIP labels for an image.
 * Requires CLIP to be loaded (loadClip() must have been called first).
 */
export async function extractImageVisualMetadata(
  _imageUrl: string,
  imageEmbedding: Float32Array
): Promise<ImageVisualMetadata> {
  const [dominant_color, clip_labels] = await Promise.all([
    // TODO: Fix dominant color sampling logic (currently disabled due to inaccuracy)
    Promise.resolve('unknown'),
    computeClipLabels(imageEmbedding),
  ])
  return { dominant_color, clip_labels }
}

// ─── Dominant color ───────────────────────────────────────────────────────────

/*
async function _extractDominantColor(imageUrl: string): Promise<string> {
  try {
    const image = await RawImage.read(imageUrl)
    // Resize to tiny thumbnail — fast color sampling, no need for full resolution.
    const small = await image.resize(32, 32)
// ... (rest of the commented code)
*/

// TODO: Fix and uncomment the sampling logic below when ready
/*
async function _extractDominantColor(imageUrl: string): Promise<string> {
  try {
    const image = await RawImage.read(imageUrl)
    const small = await image.resize(32, 32)
    const rgb = small.rgb()
    const { data, width, height } = rgb

    const x0 = Math.floor(width * 0.25)
    const x1 = Math.floor(width * 0.75)
    const y0 = Math.floor(height * 0.25)
    const y1 = Math.floor(height * 0.75)

    let rSum = 0, gSum = 0, bSum = 0, count = 0
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 3
        rSum += data[i]
        gSum += data[i + 1]
        bSum += data[i + 2]
        count++
      }
    }

    if (count === 0) return 'unknown'
    const r = rSum / count / 255
    const g = gSum / count / 255
    const b = bSum / count / 255

    return rgbToColorBucket(r, g, b)
  } catch {
    return 'unknown'
  }
}

function rgbToColorBucket(r: number, g: number, b: number): string {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const s = max === min ? 0 : l < 0.5 ? (max - min) / (max + min) : (max - min) / (2 - max - min)

  if (l < 0.15) return 'black'
  if (l > 0.85) return 'white'
  if (s < 0.12) return 'gray'

  let h = 0
  if (max !== min) {
    const d = max - min
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6
    else if (max === g) h = ((b - r) / d + 2) / 6
    else h = ((r - g) / d + 4) / 6
  }
  const hDeg = h * 360

  if (s < 0.3 && hDeg >= 20 && hDeg < 45) return 'brown'
  if (hDeg < 15 || hDeg >= 345) return 'red'
  if (hDeg < 45) return 'orange'
  if (hDeg < 70) return 'yellow'
  if (hDeg < 150) return 'green'
  if (hDeg < 195) return 'teal'
  if (hDeg < 255) return 'blue'
  if (hDeg < 285) return 'indigo'
  if (hDeg < 345) return 'purple'
  return 'red'
}
*/
