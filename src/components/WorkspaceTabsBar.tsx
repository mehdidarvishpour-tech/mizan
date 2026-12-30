import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { ReportCategory, ViewTab } from '../types/store';
import type { CheckTabFilter } from './ChecksView';
import type { SettingsTab } from './SettingsView';
import { formatNumber } from '../utils/format';

export interface WorkspaceTabMeta {
  label: string;
  icon: React.FC<{ className?: string }>;
}

export interface OpenWorkspaceTab {
  key: string;
  view: ViewTab;
  label: string;
  reportCategory?: ReportCategory;
  reportId?: string;
  checkTab?: CheckTabFilter;
  settingsTab?: SettingsTab;
  settingsJumpKey?: number;
}

interface WorkspaceTabsBarProps {
  openTabs: OpenWorkspaceTab[];
  activeTabKey: string;
  tabMeta: Record<ViewTab, WorkspaceTabMeta>;
  onSelect: (tabKey: string) => void;
  onClose: (tabKey: string) => void;
  onCloseOthers: () => void;
  onReorder?: (fromKey: string, toKey: string) => void;
  isMobileLayout?: boolean;
  dirtyTabKeys?: Set<string>;
}

export const WorkspaceTabsBar: React.FC<WorkspaceTabsBarProps> = ({
  openTabs,
  activeTabKey,
  tabMeta,
  onSelect,
  onClose,
  onCloseOthers,
  onReorder,
  isMobileLayout = false,
  dirtyTabKeys,
}) => {
  const activeRef = useRef<HTMLDivElement | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'nearest',
      block: 'nearest',
    });
  }, [activeTabKey, openTabs.length]);

  if (openTabs.length === 0) return null;

  const canClose = openTabs.length > 1;

  return (
    <div
      className="sticky top-16 z-10 bg-white border-b border-slate-200 flex items-stretch justify-between gap-2 px-2 sm:px-4 no-print"
      aria-label="تب‌های صفحات باز شده"
    >
      <div
        role="tablist"
        aria-orientation="horizontal"
        className="flex items-stretch overflow-x-auto min-w-0 flex-1 scrollbar-thin"
      >
        {openTabs.map((tab) => {
          const meta = tabMeta[tab.view];
          if (!meta) return null;
          const Icon = meta.icon;
          const isActive = tab.key === activeTabKey;
          const isDirty = Boolean(dirtyTabKeys?.has(tab.key));
          const isDragOver = dragOverKey === tab.key && draggingKey !== null && draggingKey !== tab.key;
          const displayLabel = tab.label || meta.label;
          const tabTitle = isDirty ? `${displayLabel} (دارای تغییرات ذخیره‌نشده)` : displayLabel;

          return (
            <div
              key={tab.key}
              ref={isActive ? activeRef : null}
              draggable={Boolean(onReorder) && openTabs.length > 1 && !isMobileLayout}
              onDragStart={(e) => {
                if (!onReorder || openTabs.length <= 1) return;
                setDraggingKey(tab.key);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', tab.key);
              }}
              onDragOver={(e) => {
                if (!draggingKey || draggingKey === tab.key) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                setDragOverKey(tab.key);
              }}
              onDragLeave={() => {
                if (dragOverKey === tab.key) setDragOverKey(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const from = e.dataTransfer.getData('text/plain') || draggingKey || '';
                setDraggingKey(null);
                setDragOverKey(null);
                if (from && from !== tab.key && onReorder) {
                  onReorder(from, tab.key);
                }
              }}
              onDragEnd={() => {
                setDraggingKey(null);
                setDragOverKey(null);
              }}
              onAuxClick={(e) => {
                if (e.button === 1 && canClose) {
                  e.preventDefault();
                  onClose(tab.key);
                }
              }}
              className={`group relative flex items-center shrink-0 border-l border-slate-100 transition-colors ${
                isActive
                  ? 'bg-teal-50/45 text-teal-900 border-b-2 border-b-teal-700'
                  : 'bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 border-b-2 border-b-transparent'
              } ${isDragOver ? 'ring-2 ring-inset ring-teal-500/40 bg-teal-50/70' : ''} ${
                draggingKey === tab.key ? 'opacity-50' : ''
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelect(tab.key)}
                className={`flex items-center gap-1.5 h-10 ${
                  canClose ? 'pr-3 pl-1.5' : 'px-3.5'
                } text-xs whitespace-nowrap focus:outline-none focus-visible:bg-teal-50 ${
                  isActive ? 'font-bold' : 'font-medium'
                }`}
                title={tabTitle}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive ? 'text-teal-700' : 'text-slate-400 group-hover:text-slate-600'
                  }`}
                />
                <span className="max-w-[165px] truncate">{displayLabel}</span>
                {isDirty && (
                  <span
                    className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                    title="دارای تغییرات ذخیره‌نشده"
                    aria-label="دارای تغییرات ذخیره‌نشده"
                  />
                )}
              </button>

              {canClose && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose(tab.key);
                  }}
                  aria-label={`بستن تب ${tabTitle}`}
                  title={`بستن ${tabTitle}`}
                  className={`ml-1.5 p-1 rounded transition-colors ${
                    isActive
                      ? 'text-teal-700/70 hover:text-teal-950 hover:bg-teal-100/80'
                      : 'text-slate-400 hover:text-slate-800 hover:bg-slate-200/70'
                  }`}
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {openTabs.length > 1 && (
        <div className="flex items-center gap-2 shrink-0 pr-2 border-r border-slate-100">
          {!isMobileLayout && (
            <span className="hidden md:inline text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
              {formatNumber(openTabs.length)} تب باز
            </span>
          )}
          <button
            type="button"
            onClick={onCloseOthers}
            className="px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded transition-colors whitespace-nowrap"
            title="بستن سایر تب‌ها به‌جز تب فعال"
          >
            {isMobileLayout ? 'بستن سایر' : 'بستن سایر تب‌ها'}
          </button>
        </div>
      )}
    </div>
  );
};
