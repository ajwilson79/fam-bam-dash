import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchGooglePhotosAlbum, getGooglePhotosToken, loadLocalPhotos, loadUploadedPhotos, shuffle, type PhotoItem } from '../lib/photos'
import { loadSettings, subscribeSettings } from '../lib/settings'
import { setBackdropPhoto } from '../lib/backdrop'

function useLocalAndGooglePhotos() {
  const [photos, setPhotos] = useState<PhotoItem[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    let latest = 0
    // Reloads keep the current photo on screen; only the first load shows a placeholder
    async function load() {
      const mine = ++latest
      try {
        const [local, uploaded] = await Promise.all([loadLocalPhotos(), loadUploadedPhotos()])
        let merged = [...local, ...uploaded]
        const s = loadSettings()
        const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
        const albumId = import.meta.env.VITE_GOOGLE_PHOTOS_ALBUM_ID as string | undefined
        if (s.slideshow.useGooglePhotos && clientId && albumId) {
          try {
            const token = await getGooglePhotosToken(clientId)
            const remote = await fetchGooglePhotosAlbum(token, albumId, 200)
            merged = [...merged, ...remote]
          } catch (e) {
            console.warn('Google Photos load failed', e)
          }
        }
        // An older, slower load must not overwrite a newer list
        if (mounted && mine === latest) { setPhotos(merged); setLoading(false) }
      } catch (e) {
        if (mounted) { setError(e instanceof Error ? e.message : 'Photo load failed'); setLoading(false) }
      }
    }
    load()
    const unsub = subscribeSettings(() => load())
    window.addEventListener('photos-changed', load)
    return () => {
      mounted = false
      unsub()
      window.removeEventListener('photos-changed', load)
    }
  }, [])

  return { photos, error, loading }
}

const KB_VARIANTS = ['kb-1', 'kb-2', 'kb-3', 'kb-4']

export default function PhotoSlideshow({ intervalMs, shuffleOn, publishBackdrop }: {
  intervalMs?: number
  shuffleOn?: boolean
  /** Report the current photo to the page backdrop (dashboard instance only). */
  publishBackdrop?: boolean
}) {
  const { photos, error, loading } = useLocalAndGooglePhotos()
  const [idx, setIdx] = useState(0)
  const listRef = useRef<PhotoItem[]>([])

  const s = loadSettings()
  const resolvedInterval = intervalMs ?? s.slideshow.intervalMs
  const resolvedShuffle = shuffleOn ?? s.slideshow.shuffle

  const list = useMemo(
    () => (resolvedShuffle ? shuffle(photos) : photos),
    [photos, resolvedShuffle]
  )
  listRef.current = list

  // Newly uploaded photos wait here and are shown ahead of the normal rotation
  const pendingRef = useRef<string[]>([])
  const justAddedRef = useRef<string | null>(null)
  const [justAdded, setJustAdded] = useState<string | null>(null)
  const [jumpNonce, setJumpNonce] = useState(0)  // restarts the interval after a jump

  const showNextNew = useCallback(() => {
    for (let q = 0; q < pendingRef.current.length; q++) {
      const src = pendingRef.current[q]
      const at = listRef.current.findIndex(p => p.src === src)
      if (at === -1) continue  // not loaded yet
      pendingRef.current.splice(q, 1)
      justAddedRef.current = src
      setJustAdded(src)
      setIdx(at)
      setJumpNonce(n => n + 1)
      return true
    }
    return false
  }, [])

  useEffect(() => {
    const onAdded = (e: Event) => { pendingRef.current.push((e as CustomEvent<string>).detail) }
    window.addEventListener('photo-added', onAdded)
    return () => window.removeEventListener('photo-added', onAdded)
  }, [])

  // The list changed (and may be reshuffled): keep a new photo that is on screen
  // there for its turn, otherwise jump to the next waiting one.
  useEffect(() => {
    const at = list.findIndex(p => p.src === justAddedRef.current)
    if (at !== -1) setIdx(at)
    else showNextNew()
  }, [list, showNextNew])

  const hasPhotos = list.length > 0
  useEffect(() => {
    if (!hasPhotos) return
    const id = setInterval(() => {
      if (showNextNew()) return
      justAddedRef.current = null
      setJustAdded(null)
      setIdx(prev => {
        const len = listRef.current.length
        return len === 0 ? 0 : (prev + 1) % len
      })
    }, resolvedInterval)
    return () => clearInterval(id)
  }, [hasPhotos, resolvedInterval, jumpNonce, showNextNew])

  const currentSrc = list.length > 0 ? list[idx % list.length].src : null
  useEffect(() => {
    if (!publishBackdrop) return
    setBackdropPhoto(currentSrc)
  }, [publishBackdrop, currentSrc])

  if (error) return (
    <div className="w-full h-full bg-slate-800 rounded-xl flex items-center justify-center">
      <div className="text-red-400">{error}</div>
    </div>
  )

  if (loading) return (
    <div className="w-full h-full bg-slate-800 rounded-xl animate-pulse" />
  )

  if (list.length === 0) return (
    <div className="w-full h-full bg-slate-800 rounded-xl flex items-center justify-center">
      <div className="text-slate-400 text-center p-6">
        <div className="text-4xl mb-2">🖼️</div>
        <div>Add images in Settings → Photos</div>
      </div>
    </div>
  )

  const safeIdx = idx % list.length
  const photo = list[safeIdx]
  const kbVariant = KB_VARIANTS[safeIdx % KB_VARIANTS.length]

  return (
    <div className="relative w-full h-full overflow-hidden bg-black">
      {/* Blurred backdrop fills letterbox areas */}
      <img
        src={photo.src}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 w-full h-full object-cover"
        style={{ transform: 'scale(1.15)', filter: 'blur(18px) brightness(0.45)' }}
      />
      {/* Foreground — full image with Ken Burns zoom/pan. Key restarts animation on change. */}
      <img
        key={`${safeIdx}-${photo.src}`}
        src={photo.src}
        alt=""
        className="absolute inset-0 w-full h-full object-contain"
        style={{ animation: `${kbVariant} ${resolvedInterval}ms linear forwards` }}
      />
      {photo.src === justAdded && <div className="photo-just-added">✨ Just added</div>}
    </div>
  )
}
