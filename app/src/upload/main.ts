// Phone upload page, opened from the dashboard's QR code. Plain DOM (no React)
// so it loads quickly on a phone.
import './upload.css'
import { fitWithin, jpegName } from './resize'

const MAX_EDGE = 2560   // plenty for a 1080p portrait display
const JPEG_QUALITY = 0.88
const UPLOAD_TIMEOUT_MS = 2 * 60_000
const EXPIRED = 'This link no longer works. Scan the QR code on the dashboard again.'

const token = new URLSearchParams(window.location.search).get('t') ?? ''

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const picker = el('picker')
const pickerLabel = el('picker-label')
const input = el<HTMLInputElement>('files')
const status = el('status')
const list = el('list')

class UploadError extends Error {}

let queue: Promise<void> = Promise.resolve()
let pending = 0
let added = 0
let failed = 0
let count = 0
let expired = false

function showExpired() {
  expired = true
  picker.hidden = true
  el('intro').hidden = true
  status.textContent = EXPIRED
}

/** Shrinks the photo to a screen-sized JPEG; returns the original if the browser can't. */
async function prepare(file: File): Promise<{ body: Blob; name: string }> {
  const original = { body: file, name: file.name || 'photo.jpg' }
  if (file.type === 'image/gif') return original  // re-encoding would drop the animation
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const { width, height } = fitWithin(bitmap.width, bitmap.height, MAX_EDGE)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return original
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', JPEG_QUALITY))
    return blob ? { body: blob, name: jpegName(file.name) } : original
  } catch {
    return original  // e.g. HEIC in a browser that can't decode it — the server converts it
  }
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

function summarize() {
  if (expired) return
  if (pending > 0) {
    status.textContent = 'Uploading… keep this page open'
    return
  }
  const parts: string[] = []
  if (added > 0) parts.push(`Added ${added} photo${added === 1 ? '' : 's'} to the dashboard 🎉`)
  if (failed > 0) parts.push(`${failed} didn’t upload`)
  status.textContent = parts.join(' · ')
  pickerLabel.textContent = 'Add more photos'
}

function addFile(file: File) {
  const row = document.createElement('li')
  const title = document.createElement('span')
  const state = document.createElement('span')
  const bar = document.createElement('progress')
  const retry = document.createElement('button')
  title.textContent = `Photo ${++count}`  // iPhones name every pick "image.jpg"
  state.className = 'state'
  bar.max = 1
  retry.type = 'button'
  retry.textContent = 'Try again'
  row.append(title, state, bar)
  list.prepend(row)

  // One at a time: large photos are memory-hungry on phones
  function enqueue() {
    pending++
    row.className = ''
    retry.remove()
    bar.value = 0
    state.textContent = 'Waiting…'
    summarize()
    queue = queue.then(async () => {
      try {
        if (expired) throw new UploadError('Link expired')
        state.textContent = 'Preparing…'
        const { body, name } = await prepare(file)
        state.textContent = 'Uploading…'
        await send(body, name, f => { bar.value = f })
        added++
        row.className = 'done'
        state.textContent = '✓ Added'
      } catch (err) {
        failed++
        row.className = 'failed'
        state.textContent = err instanceof UploadError ? err.message : 'Failed'
        if (!expired) row.append(retry)
      }
      pending--
      summarize()
    })
  }

  retry.addEventListener('click', () => { failed--; enqueue() })
  enqueue()
}

input.addEventListener('change', () => {
  Array.from(input.files ?? []).forEach(addFile)
  input.value = ''  // so picking the same photo again still fires
})

window.addEventListener('beforeunload', e => { if (pending > 0) e.preventDefault() })

if (!token) showExpired()
