import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, RefreshCw, RotateCcw, Upload, X } from 'lucide-react';

interface CameraCaptureModalProps {
  onCapture: (file: File) => void;
  onFallbackNativeCamera: () => void;
  onClose: () => void;
}

export function CameraCaptureModal({
  onCapture,
  onFallbackNativeCamera,
  onClose,
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [starting, setStarting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const [capturedFile, setCapturedFile] = useState<File | null>(null);

  const stopStream = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopStream();
      setStarting(true);
      setError(null);

      if (typeof window !== 'undefined' && !window.isSecureContext) {
        setStarting(false);
        setError(
          'Für den Live-Kamerazugriff benötigt der Browser eine sichere HTTPS-Verbindung (oder localhost). Nutze alternativ die Geräte-Kamera über den Button unten.'
        );
        return;
      }

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setStarting(false);
        setError(
          'Live-Kameravorschau wird von diesem Browser nicht unterstützt. Nutze stattdessen die Geräte-Kamera.'
        );
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: mode },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        } catch {
          // Fallback to any available video device (e.g. desktop webcam without facingMode)
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setStarting(false);
      } catch (err) {
        setStarting(false);
        const name = (err as DOMException)?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setError(
            'Kamerazugriff wurde verweigert. Bitte erlaube die Kamera in den Browser-Einstellungen oder nutze die Geräte-Kamera.'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setError('Keine Kamera an diesem Gerät gefunden.');
        } else {
          setError(
            'Kamera konnte nicht gestartet werden. Bitte prüfen, ob sie bereits von einer anderen App verwendet wird.'
          );
        }
      }
    },
    [stopStream]
  );

  useEffect(() => {
    if (!capturedUrl) {
      void startCamera(facingMode);
    }
    return () => {
      stopStream();
    };
  }, [capturedUrl, facingMode, startCamera, stopStream]);

  useEffect(() => {
    return () => {
      if (capturedUrl) {
        URL.revokeObjectURL(capturedUrl);
      }
    };
  }, [capturedUrl]);

  const handleTakePhoto = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const now = new Date();
        const stamp = [
          now.getFullYear(),
          String(now.getMonth() + 1).padStart(2, '0'),
          String(now.getDate()).padStart(2, '0'),
          '-',
          String(now.getHours()).padStart(2, '0'),
          String(now.getMinutes()).padStart(2, '0'),
          String(now.getSeconds()).padStart(2, '0'),
        ].join('');
        const file = new File([blob], `foto-${stamp}.jpg`, {
          type: 'image/jpeg',
          lastModified: Date.now(),
        });
        const preview = URL.createObjectURL(blob);
        stopStream();
        setCapturedFile(file);
        setCapturedUrl(preview);
      },
      'image/jpeg',
      0.92
    );
  };

  const handleRetake = () => {
    if (capturedUrl) {
      URL.revokeObjectURL(capturedUrl);
    }
    setCapturedUrl(null);
    setCapturedFile(null);
  };

  const handleConfirm = () => {
    if (!capturedFile) return;
    stopStream();
    onCapture(capturedFile);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => {
        stopStream();
        onClose();
      }}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Camera className="w-4 h-4 text-[#6B21A8] dark:text-purple-400" />
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Foto mit Kamera aufnehmen
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              stopStream();
              onClose();
            }}
            aria-label="Schließen"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Camera Viewport / Preview */}
        <div className="relative bg-slate-950 aspect-[4/3] w-full flex items-center justify-center overflow-hidden">
          {capturedUrl ? (
            <img
              src={capturedUrl}
              alt="Aufgenommenes Foto"
              className="w-full h-full object-contain"
            />
          ) : error ? (
            <div className="p-6 text-center max-w-md space-y-3">
              <Camera className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-xs text-slate-200 leading-relaxed">{error}</p>
            </div>
          ) : (
            <>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              {starting && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/70 text-white text-xs gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Kamera wird gestartet…</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-3.5 bg-slate-50 dark:bg-[#111318] border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
          {capturedUrl ? (
            <>
              <button
                type="button"
                onClick={handleRetake}
                className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161922] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Neu aufnehmen</span>
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className="h-9 px-4 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>In Seite einfügen</span>
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1.5">
                {!error && (
                  <button
                    type="button"
                    onClick={() =>
                      setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
                    }
                    title="Kamera wechseln (Front / Rück)"
                    className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161922] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Kamera wechseln</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    stopStream();
                    onClose();
                    onFallbackNativeCamera();
                  }}
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161922] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Geräte-Kamera / Datei</span>
                </button>
              </div>

              {!error && (
                <button
                  type="button"
                  disabled={starting}
                  onClick={handleTakePhoto}
                  className="h-9 px-4 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>Foto auslösen</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
