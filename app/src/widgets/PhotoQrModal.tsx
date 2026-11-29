import { useEffect, useState } from 'react'
import { adminHeaders } from '../lib/admin'

const AUTO_CLOSE_MS = 2 * 60_000  // so a forgotten QR code can't burn in

type Link = { url: string; svg: string }

export default function PhotoQrModal({ onClose }: { onClose: () => void }) {
  const [link, setLink] = useState<Link | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let mounted = true
    async function load() {
      try {
        const res = await fetch('/api/upload-link', { headers: adminHeaders() })
        if (!res.ok) {
          if (mounted) setError(res.status === 401
            ? 'Open this on the dashboard screen.'
            : 'The QR code is unavailable. Check that the dashboard is on the network.')
          return
        }
        const data = await res.json() as Link
        if (mounted) setLink(data)
      } catch {
        if (mounted) setError('Could not reach the dashboard server.')
      }
    }
    load()
    return () => { mounted = false }
  }, [])

  useEffect(() => {
    const id = setTimeout(onClose, AUTO_CLOSE_MS)
    return () => clearTimeout(id)
  }, [onClose])

  return (
    <div className="qr-modal" onClick={onClose}>
      <div className="qr-modal-card" role="dialog" aria-label="Add photos from your phone">
        <button className="qr-modal-close" aria-label="Close">✕</button>
        <div className="qr-modal-title">Scan with your phone camera to add photos</div>
        {link ? (
          <>
            <img
              className="qr-modal-code"
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(link.svg)}`}
              alt="QR code for the photo upload page"
            />
            <div className="qr-modal-note">Your phone must be on the home Wi-Fi</div>
            <div className="qr-modal-url">{link.url}</div>
          </>
        ) : (
          <div className="qr-modal-note">{error || 'Loading…'}</div>
        )}
      </div>
    </div>
  )
}
