import * as Y from 'yjs'
import type { ProjectImage } from '../../model/types.js'
import { uniqueImageId } from '../../model/types.js'
import { conceptFromY, conceptToY, imageToY } from '../codec.js'
import { designationText, withDesignationText } from '../../text/designation.js'
import { retargetImage } from '../../text/render.js'

/** Project images and the references to them. */

export function imagesY(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>('images')
}

export function addImage(doc: Y.Doc, image: ProjectImage, opts: { unique?: boolean } = {}): string {
  const taken = new Set(imagesY(doc).keys())
  if (taken.has(image.id) && !opts.unique) throw new Error(`image already exists: ${image.id}`)
  const id = uniqueImageId(image.id, taken)
  imagesY(doc).set(id, imageToY({ ...image, id }))
  return id
}

export function replaceImage(doc: Y.Doc, image: ProjectImage): void {
  if (!imagesY(doc).has(image.id)) throw new Error(`no such image: ${image.id}`)
  imagesY(doc).set(image.id, imageToY(image))
}

export function renameImage(doc: Y.Doc, from: string, to: string): void {
  if (from === to) return
  const m = imagesY(doc).get(from)
  if (!m) throw new Error(`no such image: ${from}`)
  if (imagesY(doc).has(to)) throw new Error(`image already exists: ${to}`)
  const image = { id: to, contentType: m.get('contentType'), data: m.get('data') } as ProjectImage
  imagesY(doc).delete(from)
  imagesY(doc).set(to, imageToY(image))
  retargetImages(doc, from, to)
}

export function removeImage(doc: Y.Doc, id: string): void {
  imagesY(doc).delete(id)
  retargetImages(doc, id, undefined)
}

export function retargetImages(doc: Y.Doc, from: string, to: string | undefined): void {
  for (const cs of doc.getMap<Y.Map<unknown>>('codeSystems').values()) {
    const concepts = cs.get('concepts') as Y.Map<Y.Map<unknown>>
    for (const [code, cm] of [...concepts.entries()]) {
      const concept = conceptFromY(cm)
      let changed = false
      const designations = concept.designations.map((d) => {
        const text = designationText(d)
        const next = retargetImage(text, from, to)
        if (next === text) return d
        changed = true
        return withDesignationText(d, next)
      })
      if (changed) concepts.set(code, conceptToY({ ...concept, designations }))
    }
  }
}
