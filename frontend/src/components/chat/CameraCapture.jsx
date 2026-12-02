import { Camera, RefreshCcw, SwitchCamera, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

/**
 * Take one photo for the chat. The camera starts only after this dialog opens (the user's click), shows a red
 * "Camera on" indicator, and stops the moment the dialog closes. Nothing is recorded or uploaded here.
 */
export function CameraCapture({ open, onClose, onPhoto }) {
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const [error, setError] = useState('')
  const [facing, setFacing] = useState('environment')
  const [shot, setShot] = useState(null)

  useEffect(() => {
    if (!open) return undefined
    let cancelled = false
    setError('')
    setShot(null)
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((stream) => {
        if (cancelled) return stream.getTracks().forEach((t) => t.stop())
        streamRef.current = stream
        if (videoRef.current) videoRef.current.srcObject = stream
      })
      .catch((e) =>
        setError(
          e?.name === 'NotAllowedError'
            ? 'Camera permission was refused. Allow the camera for this site in the browser settings, then try again.'
            : e?.name === 'NotFoundError'
              ? 'No camera was found on this device.'
              : 'The camera could not start.',
        ),
      )
    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }, [open, facing])

  if (!open) return null
  const capture = () => {
    const v = videoRef.current
    if (!v?.videoWidth) return
    const c = document.createElement('canvas')
    c.width = v.videoWidth
    c.height = v.videoHeight
    c.getContext('2d').drawImage(v, 0, 0)
    setShot(c.toDataURL('image/jpeg', 0.9))
  }
  return (
    <div className="cam-modal" role="dialog" aria-modal="true" aria-label="Take a photo">
      <div className="cam-card">
        <div className="cam-head">
          <b>
            <Camera size={16} /> Take a photo
          </b>
          {!shot && !error && (
            <span className="cam-live" aria-live="polite">
              <i /> Camera on
            </span>
          )}
          <button className="icon-btn" aria-label="Close camera" onClick={onClose}>
            <X size={17} />
          </button>
        </div>
        {error ? (
          <div className="alert">{error}</div>
        ) : shot ? (
          <img className="cam-view" src={shot} alt="Captured photo" />
        ) : (
          <video ref={videoRef} className="cam-view" autoPlay playsInline muted />
        )}
        <div className="cam-actions">
          {shot ? (
            <>
              <button className="btn ghost" onClick={() => setShot(null)}>
                <RefreshCcw size={15} /> Retake
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  onPhoto(shot)
                  onClose()
                }}
              >
                Use photo
              </button>
            </>
          ) : (
            <>
              <button
                className="btn ghost"
                onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}
                disabled={Boolean(error)}
              >
                <SwitchCamera size={15} /> Switch camera
              </button>
              <button className="btn primary" onClick={capture} disabled={Boolean(error)}>
                <Camera size={15} /> Capture
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
