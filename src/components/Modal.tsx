import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  size?: 'md' | 'lg' | 'xl' | '2xl';
  resizable?: boolean;
  defaultFullscreen?: boolean;
  children: React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<ModalProps['size']>, string> = {
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
  '2xl': 'max-w-6xl',
};

const SIZE_CYCLE: Array<NonNullable<ModalProps['size']>> = ['md', 'lg', 'xl', '2xl'];
const SIZE_LABELS: Record<NonNullable<ModalProps['size']>, string> = {
  md: 'متوسط',
  lg: 'بزرگ',
  xl: 'عریض',
  '2xl': 'خیلی عریض',
};

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  resizable = true,
  defaultFullscreen = false,
  children,
}) => {
  const [isFullscreen, setIsFullscreen] = useState(defaultFullscreen);
  const [currentSize, setCurrentSize] = useState<NonNullable<ModalProps['size']>>(size);
  const [customSize, setCustomSize] = useState<{ width: number; height: number } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setIsFullscreen(defaultFullscreen);
      setCurrentSize(size);
      setCustomSize(null);
    }
  }, [open, defaultFullscreen, size]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isFullscreen) {
          setIsFullscreen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, isFullscreen]);

  const handleCycleSize = () => {
    setCustomSize(null);
    setIsFullscreen(false);
    const idx = SIZE_CYCLE.indexOf(currentSize);
    setCurrentSize(SIZE_CYCLE[(idx + 1) % SIZE_CYCLE.length]);
  };

  const handleStartResize = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const el = dialogRef.current;
    if (!el || isFullscreen) return;

    const rect = el.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startWidth = rect.width;
    const startHeight = rect.height;

    const onMove = (moveEvent: PointerEvent) => {
      // In RTL modal is centered; dragging the bottom-left corner outward (negative deltaX) widens it
      const deltaX = startX - moveEvent.clientX;
      const deltaY = moveEvent.clientY - startY;
      const nextWidth = Math.min(
        window.innerWidth - 24,
        Math.max(420, Math.round(startWidth + deltaX * 2))
      );
      const nextHeight = Math.min(
        window.innerHeight - 24,
        Math.max(320, Math.round(startHeight + deltaY * 2))
      );
      setCustomSize({ width: nextWidth, height: nextHeight });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  if (!open) return null;

  const dialogStyle: React.CSSProperties | undefined =
    !isFullscreen && customSize
      ? {
          width: `${customSize.width}px`,
          height: `${customSize.height}px`,
          maxWidth: 'calc(100vw - 24px)',
          maxHeight: 'calc(100vh - 24px)',
        }
      : undefined;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[1px] ${
        isFullscreen ? 'p-0' : 'p-3 sm:p-4'
      }`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isFullscreen) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        ref={dialogRef}
        style={dialogStyle}
        className={`relative flex flex-col bg-white border border-slate-200 shadow-xl overflow-hidden transition-[width,height,border-radius] duration-150 ${
          isFullscreen
            ? 'w-screen h-screen rounded-none border-0'
            : customSize
              ? 'rounded-xl'
              : `w-full ${SIZE_CLASSES[currentSize]} max-h-[92vh] rounded-xl`
        }`}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-3.5 border-b border-slate-200 bg-white shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">{title}</h2>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {resizable && !isFullscreen && (
              <button
                type="button"
                onClick={handleCycleSize}
                className="px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-teal-800 hover:bg-teal-50 rounded-md transition-colors border border-transparent hover:border-teal-200"
                title="تغییر اندازه پنجره"
                aria-label="تغییر اندازه پنجره"
              >
                {customSize ? 'بازنشانی اندازه' : `اندازه: ${SIZE_LABELS[currentSize]}`}
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-teal-700 hover:bg-teal-50 transition-colors"
              title={isFullscreen ? 'خروج از حالت تمام‌صفحه' : 'تمام‌صفحه'}
              aria-label={isFullscreen ? 'خروج از حالت تمام‌صفحه' : 'تمام‌صفحه'}
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
              aria-label="بستن پنجره"
              title="بستن پنجره"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 sm:p-6">{children}</div>

        {/* Bottom-left drag resize corner (natural inline-end in RTL) */}
        {resizable && !isFullscreen && (
          <button
            type="button"
            onPointerDown={handleStartResize}
            className="hidden sm:flex items-end justify-start absolute bottom-0 left-0 w-5 h-5 p-0.5 text-slate-300 hover:text-teal-700 cursor-nesw-resize transition-colors"
            title="برای تغییر اندازه بکشید"
            aria-label="تغییر اندازه پنجره با کشیدن"
          >
            <svg viewBox="0 0 12 12" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="1.5">
              <path d="M2 5L7 10M2 9L3 10" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
};
