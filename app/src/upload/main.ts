// Phone upload page, opened from the dashboard's QR code. Plain DOM (no React)
// so it loads quickly on a phone. Picked photos are staged as thumbnails, where
// any can be removed, and nothing is sent until Upload is tapped.
import './upload.css'
import { fitWithin, jpegName } from './resize'

const MAX_EDGE = 2560   // plenty for a 1080p portrait display
const THUMB_EDGE = 400
const JPEG_QUALITY = 0.88
const UPLOAD_TIMEOUT_MS = 2 * 60_000
const EXPIRED = 'This link no longer works. Scan the QR code on the dashboard again.'

const token = new URLSearchParams(window.location.search).get('t') ?? ''

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const picker = el('picker')
const pickerLabel = el('picker-label')
const input = el<HTMLInputElement>('files')
const submit = el<HTMLButtonElement>('submit')
const status = el('status')
const list = el('list')

class UploadError extends Error {}

type State = 'staged' | 'queued' | 'done' | 'failed'
type Item = {
  file: File
  state: State
  tile: HTMLLIElement
  label: HTMLSpanElement
  bar: HTMLProgressElement
  retry: HTMLButtonElement
  previewUrl?: string
  removed?: boolean
}

const items = new Set<Item>()
let uploads: Promise<void> = Promise.resolve()
let previews: Promise<void> = Promise.resolve()
let count = 0
let expired = false

const countOf = (state: State) => [...items].filter(i => i.state === state).length
const photos = (n: number) => `${n} photo${n === 1 ? '' : 's'}`

function showExpired() {
  expired = true
  picker.hidden = true
  submit.hidden = true
  el('intro').hidden = true
  list.classList.add('expired')
  status.textContent = EXPIRED
}

/** Re-encodes an image as a JPEG no larger than `maxEdge`; null if the browser can't. */
async function scaledJpeg(file: File, maxEdge: number): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const { width, height } = fitWithin(bitmap.width, bitmap.height, maxEdge)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    return await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', JPEG_QUALITY))
  } catch {
    return null
  }
}

/** Shrinks the photo to a screen-sized JPEG; returns the original if the browser can't. */
async function prepare(file: File): Promise<{ body: Blob; name: string }> {
  const original = { body: file, name: file.name || 'photo.jpg' }
  if (file.type === 'image/gif') return original  // re-encoding would drop the animation
  // null for e.g. HEIC in a browser that can't decode it — the server converts it
  const blob = await scaledJpeg(file, MAX_EDGE)
  return blob ? { body: blob, name: jpegName(file.name) } : original
}

// XMLHttpRequest rather than fetch, for upload progress
function send(body: Blob, name: string, onProgress: (fraction: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/photos/upload?name=${encodeURIComponent(name)}`)
    xhr.setRequestHeader('X-Upload-Token', token)
    xhr.setRequestHeader('Content-Type', body.type || 'application/octet-stream')
    xhr.timeout = UPLOAD_TIMEOUT_MS
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total) }
    xhr.onload = () => {
      if (xhr.status === 200) { resolve(); return }
      if (xhr.status === 401) showExpired()
      reject(new UploadError(
        xhr.status === 401 ? 'Link expired'
          : xhr.status === 413 ? 'Too large'
          : xhr.status === 400 ? 'Unsupported file type'
          : `Failed (error ${xhr.status})`,
      ))
    }
    xhr.onerror = xhr.ontimeout = () => reject(new UploadError('Connection problem'))
    xhr.send(body)
  })
}

function refresh() {
  if (expired) return
  const staged = countOf('staged')
  const queued = countOf('queued')
  const added = countOf('done')
  const failed = countOf('failed')

  submit.hidden = staged === 0
  submit.textContent = `Upload ${photos(staged)}`
  pickerLabel.textContent = items.size > 0 ? 'Add more photos' : 'Choose photos'
  picker.classList.toggle('secondary', items.size > 0)

  if (queued > 0) {
    status.textContent = 'Uploading… keep this page open'
  } else if (staged > 0) {
    status.textContent = 'Tap ✕ to remove any you don’t want.'
  } else {
    const parts: string[] = []
    if (added > 0) parts.push(`Added ${photos(added)} to the dashboard 🎉`)
    if (failed > 0) parts.push(`${failed} didn’t upload`)
    status.textContent = parts.join(' · ')
  }
}

function setState(item: Item, state: State, label = '') {
  item.state = state
  item.tile.dataset.state = state
  item.label.textContent = label
}

function remove(item: Item) {
  item.removed = true
  items.delete(item)
  item.tile.remove()
  if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  refresh()
}

// One preview at a time, from a small copy: showing full-size camera photos in a
// grid can run a phone out of memory.
function loadPreview(item: Item, img: HTMLImageElement) {
  previews = previews.then(async () => {
    if (item.removed) return
    const thumb = await scaledJpeg(item.file, THUMB_EDGE)
    if (item.removed) return
    // Fall back to the original, which some browsers can show but not re-encode
    item.previewUrl = URL.createObjectURL(thumb ?? item.file)
    img.src = item.previewUrl
  })
}

function upload(item: Item) {
  setState(item, 'queued', 'Waiting…')
  item.bar.value = 0
  refresh()
  // One at a time: large photos are memory-hungry on phones
  uploads = uploads.then(async () => {
    try {
      if (expired) throw new UploadError('Link expired')
      item.label.textContent = 'Preparing…'
      const { body, name } = await prepare(item.file)
      item.label.textContent = 'Uploading…'
      await send(body, name, f => { item.bar.value = f })
      setState(item, 'done', '✓ Added')
    } catch (err) {
      setState(item, 'failed', err instanceof UploadError ? err.message : 'Failed')
    }
    refresh()
  })
}

function stage(file: File) {
  const number = ++count  // iPhones name every pick "image.jpg", so label by number
  const tile = document.createElement('li')
  const img = document.createElement('img')
  const x = document.createElement('button')
  const footer = document.createElement('div')
  const label = document.createElement('span')
  const bar = document.createElement('progress')
  const retry = document.createElement('button')

  img.alt = `Photo ${number}`
  img.addEventListener('error', () => tile.classList.add('no-preview'))
  x.type = 'button'
  x.className = 'remove'
  x.textContent = '✕'
  x.setAttribute('aria-label', `Remove photo ${number}`)
  footer.className = 'footer'
  bar.max = 1
  retry.type = 'button'
  retry.className = 'retry'
  retry.textContent = 'Try again'
  footer.append(label, bar, retry)
  tile.append(img, x, footer)

  const item: Item = { file, state: 'staged', tile, label, bar, retry }
  x.addEventListener('click', () => remove(item))
  retry.addEventListener('click', () => upload(item))

  items.add(item)
  setState(item, 'staged')
  list.append(tile)
  loadPreview(item, img)
}

input.addEventListener('change', () => {
  Array.from(input.files ?? []).forEach(stage)
  input.value = ''  // so picking the same photo again still fires
  refresh()
})

submit.addEventListener('click', () => {
  for (const item of items) if (item.state === 'staged') upload(item)
})

// Leaving now would lose photos that haven't been sent
window.addEventListener('beforeunload', e => {
  if (!expired && countOf('staged') + countOf('queued') > 0) e.preventDefault()
})

if (!token) showExpired()
