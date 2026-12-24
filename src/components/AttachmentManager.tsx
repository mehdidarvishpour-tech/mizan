import React, { useRef, useState } from 'react';
import { Download, Eye, FileText, Image as ImageIcon, Paperclip, Trash2, Upload, X } from 'lucide-react';
import type { DocumentAttachment } from '../types/store';
import { formatJalaliDate, formatNumber } from '../utils/format';

interface AttachmentManagerProps {
  attachments: DocumentAttachment[];
  onChange?: (next: DocumentAttachment[]) => void;
  readOnly?: boolean;
  uploadedBy?: string;
  compact?: boolean;
  title?: string;
}

const MAX_FILE_BYTES = 450 * 1024; // ~450KB limit for safe localStorage/SQL storage

function formatFileSizeFa(bytes: number): string {
  if (bytes < 1024) return `${formatNumber(bytes)} بایت`;
  const kb = Math.round(bytes / 1024);
  if (kb < 1024) return `${formatNumber(kb)} کیلوبایت`;
  return `${formatNumber(Math.round((kb / 1024) * 10) / 10)} مگابایت`;
}

async function compressImageToDataUrl(file: File): Promise<{ dataUrl: string; sizeBytes: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('خطا در خواندن تصویر'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve({ dataUrl: String(reader.result), sizeBytes: file.size });
      img.onload = () => {
        const maxDim = 1024;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: String(reader.result), sizeBytes: file.size });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.72);
        const estBytes = Math.round((compressed.length * 3) / 4);
        resolve({ dataUrl: compressed, sizeBytes: estBytes });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function readRawDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('خطا در خواندن فایل'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

export const AttachmentManager: React.FC<AttachmentManagerProps> = ({
  attachments,
  onChange,
  readOnly = false,
  uploadedBy = 'کاربر سیستم',
  compact = false,
  title = 'پیوست‌های تصویری و فایلی',
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [previewItem, setPreviewItem] = useState<DocumentAttachment | null>(null);

  const handleFiles = async (files: FileList | null) => {
    if (!files || !onChange) return;
    setErrorMsg('');
    setBusy(true);
    const added: DocumentAttachment[] = [];

    try {
      for (const file of Array.from(files)) {
        const isImage = file.type.startsWith('image/');
        let dataUrl = '';
        let sizeBytes = file.size;

        if (isImage) {
          const compressed = await compressImageToDataUrl(file);
          dataUrl = compressed.dataUrl;
          sizeBytes = compressed.sizeBytes;
        } else {
          if (file.size > MAX_FILE_BYTES) {
            setErrorMsg(
              `فایل «${file.name}» بزرگ‌تر از حد مجاز (${formatFileSizeFa(MAX_FILE_BYTES)}) است.`
            );
            continue;
          }
          dataUrl = await readRawDataUrl(file);
        }

        if (sizeBytes > 650 * 1024) {
          setErrorMsg(`حجم تصویر «${file.name}» پس از فشرده‌سازی هنوز زیاد است. تصویر سبک‌تری انتخاب کنید.`);
          continue;
        }

        added.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          mimeType: isImage ? 'image/jpeg' : file.type || 'application/octet-stream',
          sizeBytes,
          dataUrl,
          uploadedAt: new Date().toISOString(),
          uploadedBy,
        });
      }

      if (added.length > 0) {
        onChange([...attachments, ...added]);
      }
    } catch {
      setErrorMsg('بارگذاری فایل با خطا مواجه شد.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleDownload = (att: DocumentAttachment) => {
    const a = document.createElement('a');
    a.href = att.dataUrl;
    a.download = att.name;
    a.click();
  };

  const handleRemove = (id: string) => {
    if (!onChange) return;
    onChange(attachments.filter((a) => a.id !== id));
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Paperclip className="w-3.5 h-3.5 text-teal-700" />
          <span>{title}</span>
          <span className="text-slate-400 font-normal tabular-nums">
            ({formatNumber(attachments.length)})
          </span>
        </div>

        {!readOnly && onChange && (
          <>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.json"
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{busy ? 'در حال پردازش...' : 'افزودن تصویر یا فایل'}</span>
            </button>
          </>
        )}
      </div>

      {errorMsg && (
        <div className="px-3 py-2 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg">
          {errorMsg}
        </div>
      )}

      {attachments.length === 0 ? (
        !compact && (
          <div className="border border-dashed border-slate-200 rounded-lg px-4 py-3.5 text-center text-xs text-slate-400">
            هنوز پیوستی (تصویر رسید، عکس کالا، PDF یا فایل) اضافه نشده است.
          </div>
        )
      ) : (
        <div className={`grid ${compact ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'} gap-2`}>
          {attachments.map((att) => {
            const isImg = att.mimeType.startsWith('image/');
            return (
              <div
                key={att.id}
                className="flex items-center gap-2.5 p-2 bg-slate-50 border border-slate-200 rounded-lg"
              >
                <button
                  type="button"
                  onClick={() => (isImg ? setPreviewItem(att) : handleDownload(att))}
                  className="w-11 h-11 rounded-md bg-white border border-slate-200 overflow-hidden flex items-center justify-center shrink-0 hover:border-teal-500 transition-colors"
                  title={isImg ? 'بزرگ‌نمایی تصویر' : 'دانلود فایل'}
                >
                  {isImg ? (
                    <img
                      src={att.dataUrl}
                      alt={att.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <FileText className="w-5 h-5 text-slate-500" />
                  )}
                </button>

                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-slate-900 truncate" title={att.name}>
                    {att.name}
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums mt-0.5 flex items-center gap-1">
                    {isImg ? <ImageIcon className="w-3 h-3 shrink-0" /> : null}
                    <span>{formatFileSizeFa(att.sizeBytes)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatJalaliDate(att.uploadedAt.slice(0, 10))}</span>
                  </div>
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  {isImg && (
                    <button
                      type="button"
                      onClick={() => setPreviewItem(att)}
                      className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-white rounded transition-colors"
                      title="مشاهده"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDownload(att)}
                    className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-white rounded transition-colors"
                    title="دانلود"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  {!readOnly && onChange && (
                    <button
                      type="button"
                      onClick={() => handleRemove(att.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-white rounded transition-colors"
                      title="حذف پیوست"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Lightbox Image Preview */}
      {previewItem && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/80 backdrop-blur-[2px] flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPreviewItem(null);
          }}
        >
          <div className="bg-white rounded-xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col border border-slate-200">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="text-sm font-bold text-slate-900 truncate">{previewItem.name}</div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownload(previewItem)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-md"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>دانلود</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewItem(null)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
                  aria-label="بستن"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 overflow-auto flex items-center justify-center bg-slate-100">
              <img
                src={previewItem.dataUrl}
                alt={previewItem.name}
                className="max-h-[70vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
