import { imageTypeOf } from '../../model/types.js'

/** One file: text, or bytes for the images under `<media_path>/images/`. */
export type FileContent = string | Uint8Array

/** The file set that makes up a project on disk. Keys are project-relative paths. */
export type ProjectFiles = Record<string, FileContent>

/** Whether a path holds bytes rather than text: an image file. */
export function isBinaryPath(path: string): boolean {
  return imageTypeOf(path) !== undefined && !path.endsWith('.svg')
}

/** A file's text. Bytes are decoded as UTF-8 (an SVG, or an adapter that read everything raw). */
export function fileText(content: FileContent | undefined): string | undefined {
  if (content === undefined || typeof content === 'string') return content
  return new TextDecoder().decode(content)
}

/** A file's bytes. Text is encoded as UTF-8. */
export function fileBytes(content: FileContent): Uint8Array {
  return typeof content === 'string' ? new TextEncoder().encode(content) : content
}

export function sameContent(a: FileContent | undefined, b: FileContent | undefined): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  if (typeof a === 'string' && typeof b === 'string') return false
  const x = fileBytes(a)
  const y = fileBytes(b)
  if (x.length !== y.length) return false
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
  return true
}
