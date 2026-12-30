import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Compass,
  ExternalLink,
  History,
  Layers,
  Lock,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
  Zap,
} from 'lucide-react';
import guideHeroImg from '../assets/images/mizan_guide_hero_1798620125024.jpg';
import {
  APP_GUIDE_SECTIONS,
  GUIDE_CATEGORIES,
  GUIDE_CHANGELOG,
  GUIDE_LAST_UPDATED,
  GUIDE_VERSION,
  QUICK_START_STEPS,
  type GuideCategoryId,
  type GuideHotspot,
  type GuideSectionEntry,
} from '../data/appUserGuide';
import type { PermissionMap, ViewTab } from '../types/store';
import { canAccessTab } from '../utils/accessControl';
import { toPersianDigits } from '../utils/format';

const GUIDE_PROGRESS_STORAGE_KEY = 'mizan_guide_progress_v1';

type GuideSubTab = 'sections' | 'quickstart' | 'changelog';

interface AppUserGuideViewProps {
  onNavigate: (tab: ViewTab) => void;
  permissions: PermissionMap;
}

type ProgressMap = Record<string, boolean>;

function loadGuideProgress(): ProgressMap {
  try {
    const raw = localStorage.getItem(GUIDE_PROGRESS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as ProgressMap;
    return {};
  } catch {
    return {};
  }
}

function saveGuideProgress(progress: ProgressMap) {
  try {
    localStorage.setItem(GUIDE_PROGRESS_STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // ignore storage errors
  }
}

function getCategoryTitle(catId: GuideCategoryId): string {
  return GUIDE_CATEGORIES.find((c) => c.id === catId)?.title ?? '';
}

function getCategoryBadgeClasses(accent: string): string {
  switch (accent) {
    case 'teal':
      return 'bg-teal-50 text-teal-800 border-teal-200';
    case 'sky':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'emerald':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'indigo':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    case 'amber':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'rose':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-slate-50 text-slate-700 border-slate-200';
  }
}

function getSectionBadgeClasses(badge?: GuideSectionEntry['badge']): string {
  if (badge === 'جدید') return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  if (badge === 'به‌روز شده') return 'bg-sky-100 text-sky-800 border-sky-200';
  if (badge === 'کلیدی') return 'bg-amber-100 text-amber-800 border-amber-200';
  return '';
}

interface CalloutPinProps {
  hotspot: GuideHotspot;
  active: boolean;
  onSelect: (num: 1 | 2 | 3 | 4) => void;
  className?: string;
}

const CalloutPin: React.FC<CalloutPinProps> = ({ hotspot, active, onSelect, className = '' }) => (
  <button
    type="button"
    onClick={() => onSelect(hotspot.number)}
    title={hotspot.title}
    aria-label={`نقطه راهنما ${toPersianDigits(hotspot.number)}: ${hotspot.title}`}
    className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-extrabold transition-all shadow-md border-2 cursor-pointer ${
      active
        ? 'bg-teal-700 text-white border-white ring-4 ring-teal-500/30 scale-110 z-20'
        : 'bg-white text-teal-800 border-teal-600 hover:bg-teal-600 hover:text-white z-10'
    } ${className}`}
  >
    {toPersianDigits(hotspot.number)}
  </button>
);

interface AnnotatedScreenPreviewProps {
  entry: GuideSectionEntry;
  activePin: 1 | 2 | 3 | 4;
  onSelectPin: (pin: 1 | 2 | 3 | 4) => void;
}

const AnnotatedScreenPreview: React.FC<AnnotatedScreenPreviewProps> = ({
  entry,
  activePin,
  onSelectPin,
}) => {
  const byRegion = (region: GuideHotspot['region']) =>
    entry.hotspots.find((h) => h.region === region) ?? entry.hotspots[0];

  const headerPin = byRegion('header');
  const toolbarPin = byRegion('toolbar');
  const mainPin = byRegion('main');
  const sidePin = byRegion('side');
  const activeHotspot = entry.hotspots.find((h) => h.number === activePin) ?? entry.hotspots[0];

  const highlight = (pinNum: number) =>
    activePin === pinNum
      ? 'ring-2 ring-teal-600 bg-teal-50/70 border-teal-400'
      : 'border-slate-200 bg-white';

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-slate-200 bg-slate-100/90 p-3 sm:p-4 overflow-hidden">
        {/* Browser/App frame header */}
        <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-200/80">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-400/80" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400/80" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/80" />
            <span className="mr-2 text-[11px] font-semibold text-slate-500 truncate">
              نمای شماتیک صفحه: {entry.mockupTitle}
            </span>
          </div>
          <span className="text-[10px] font-medium text-slate-500 hidden sm:inline">
            روی شماره‌های ۱ تا ۴ کلیک کنید
          </span>
        </div>

        {/* Region 1: Header */}
        <div
          onClick={() => onSelectPin(headerPin.number)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') onSelectPin(headerPin.number);
          }}
          className={`relative rounded-xl border p-2.5 mb-2.5 flex flex-wrap items-center justify-between gap-2 transition-all cursor-pointer ${highlight(
            headerPin.number
          )}`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <CalloutPin hotspot={headerPin} active={activePin === headerPin.number} onSelect={onSelectPin} />
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-800 truncate">{entry.mockupTitle}</div>
              <div className="text-[10px] text-slate-500 truncate">نوار عنوان، فیلتر سریع و وضعیت</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="px-2 py-1 rounded-lg bg-slate-100 text-[10px] font-semibold text-slate-600">
              جستجو / تاریخ
            </span>
            <span className="px-2 py-1 rounded-lg bg-teal-600 text-[10px] font-semibold text-white">
              {entry.mockupActions[0]}
            </span>
          </div>
        </div>

        {/* Region 2: Toolbar / KPI strip */}
        <div
          onClick={() => onSelectPin(toolbarPin.number)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') onSelectPin(toolbarPin.number);
          }}
          className={`relative rounded-xl border p-2.5 mb-2.5 transition-all cursor-pointer ${highlight(
            toolbarPin.number
          )}`}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <CalloutPin hotspot={toolbarPin} active={activePin === toolbarPin.number} onSelect={onSelectPin} />
              <span className="text-[11px] font-bold text-slate-700">{toolbarPin.title}</span>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-600">
              {entry.mockupActions[1]}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {entry.mockupStats.map((stat, idx) => (
              <div
                key={stat}
                className="rounded-lg bg-slate-50 border border-slate-200/80 p-2 text-center"
              >
                <div className="text-[10px] text-slate-500 truncate">{stat}</div>
                <div className="h-2.5 w-14 mx-auto mt-1.5 rounded-full bg-slate-200/90 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      idx === 0 ? 'w-3/4 bg-teal-500' : idx === 1 ? 'w-1/2 bg-sky-500' : 'w-2/3 bg-amber-500'
                    }`}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Lower Split: Main area (3) + Side panel (4) */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          {/* Region 3: Main */}
          <div
            onClick={() => onSelectPin(mainPin.number)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') onSelectPin(mainPin.number);
            }}
            className={`md:col-span-8 relative rounded-xl border p-3 transition-all cursor-pointer ${highlight(
              mainPin.number
            )}`}
          >
            <div className="flex items-center gap-2 mb-2.5">
              <CalloutPin hotspot={mainPin} active={activePin === mainPin.number} onSelect={onSelectPin} />
              <span className="text-[11px] font-bold text-slate-800">{mainPin.title}</span>
            </div>

            {entry.layoutKind === 'dashboard' || entry.layoutKind === 'reports' ? (
              <div className="space-y-2">
                <div className="flex items-end gap-1.5 h-20 p-2 rounded-lg bg-slate-50 border border-slate-100">
                  {[38, 62, 48, 82, 56, 94, 72, 66].map((h, i) => (
                    <div
                      key={i}
                      className={`flex-1 rounded-t-md ${
                        i === 5 ? 'bg-teal-600' : i % 2 === 0 ? 'bg-teal-300' : 'bg-sky-300'
                      }`}
                      style={{ height: `${h}%` }}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <div className="h-3 rounded bg-slate-100" />
                  <div className="h-3 rounded bg-slate-100" />
                </div>
              </div>
            ) : entry.layoutKind === 'settings_grid' ? (
              <div className="grid grid-cols-2 gap-2">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="rounded-lg border border-slate-200 bg-slate-50 p-2 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="h-2.5 w-16 rounded bg-slate-300" />
                      <div className="w-6 h-3 rounded-full bg-teal-500/80" />
                    </div>
                    <div className="h-2 w-full rounded bg-slate-200" />
                  </div>
                ))}
              </div>
            ) : entry.layoutKind === 'pos_mobile' ? (
              <div className="max-w-[240px] mx-auto rounded-2xl border-2 border-slate-300 bg-white p-2.5 space-y-2">
                <div className="h-3 w-20 mx-auto rounded-full bg-slate-200" />
                <div className="grid grid-cols-2 gap-1.5">
                  {[1, 2, 3, 4].map((n) => (
                    <div key={n} className="h-10 rounded-lg bg-teal-50 border border-teal-100" />
                  ))}
                </div>
                <div className="h-7 rounded-lg bg-teal-600" />
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="grid grid-cols-4 gap-2 px-2 py-1.5 rounded-lg bg-slate-100 text-[10px] font-bold text-slate-500">
                  <span>ردیف / کد</span>
                  <span>شرح / عنوان</span>
                  <span>مقدار / مبلغ</span>
                  <span>وضعیت</span>
                </div>
                {[1, 2, 3].map((row) => (
                  <div
                    key={row}
                    className="grid grid-cols-4 gap-2 items-center px-2 py-2 rounded-lg bg-slate-50 border border-slate-100"
                  >
                    <div className="h-2.5 w-10 rounded bg-slate-300" />
                    <div className="h-2.5 w-full rounded bg-slate-200" />
                    <div className="h-2.5 w-12 rounded bg-teal-200" />
                    <div
                      className={`h-4 w-12 rounded-md ${
                        row === 1
                          ? 'bg-emerald-100 border border-emerald-200'
                          : row === 2
                            ? 'bg-amber-100 border border-amber-200'
                            : 'bg-sky-100 border border-sky-200'
                      }`}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Region 4: Side */}
          <div
            onClick={() => onSelectPin(sidePin.number)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') onSelectPin(sidePin.number);
            }}
            className={`md:col-span-4 relative rounded-xl border p-3 flex flex-col justify-between transition-all cursor-pointer ${highlight(
              sidePin.number
            )}`}
          >
            <div>
              <div className="flex items-center gap-2 mb-2.5">
                <CalloutPin hotspot={sidePin} active={activePin === sidePin.number} onSelect={onSelectPin} />
                <span className="text-[11px] font-bold text-slate-800">{sidePin.title}</span>
              </div>
              <div className="space-y-1.5">
                <div className="h-2.5 w-full rounded bg-slate-200" />
                <div className="h-2.5 w-4/5 rounded bg-slate-100" />
                <div className="h-2.5 w-3/5 rounded bg-slate-100" />
              </div>
            </div>
            <div className="mt-3 pt-2 border-t border-slate-100 space-y-1.5">
              <div className="h-7 rounded-lg bg-teal-600/90 flex items-center justify-center text-[10px] font-bold text-white">
                {entry.mockupActions[0]}
              </div>
              <div className="h-6 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-[10px] font-semibold text-slate-600">
                {entry.mockupActions[1]}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Active Hotspot Detail Strip */}
      <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3.5 flex items-start gap-3">
        <div className="w-8 h-8 rounded-full bg-teal-700 text-white font-extrabold text-sm flex items-center justify-center shrink-0">
          {toPersianDigits(activeHotspot.number)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold text-teal-950">{activeHotspot.title}</div>
          <p className="text-xs sm:text-sm text-teal-900/90 leading-relaxed mt-0.5">
            {activeHotspot.description}
          </p>
        </div>
      </div>

      {/* Quick selector buttons for all 4 pins */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        {entry.hotspots.map((hs) => (
          <button
            key={hs.number}
            type="button"
            onClick={() => onSelectPin(hs.number)}
            className={`text-right rounded-xl border p-2.5 transition-all flex items-start gap-2 cursor-pointer ${
              activePin === hs.number
                ? 'border-teal-500 bg-white shadow-sm ring-1 ring-teal-500/30'
                : 'border-slate-200 bg-white hover:border-teal-300'
            }`}
          >
            <span
              className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                activePin === hs.number ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {toPersianDigits(hs.number)}
            </span>
            <span className="text-xs font-semibold text-slate-800 leading-snug">{hs.title}</span>
          </button>
        ))}
      </div>
    </div>
  );
};

export const AppUserGuideView: React.FC<AppUserGuideViewProps> = ({ onNavigate, permissions }) => {
  const [subTab, setSubTab] = useState<GuideSubTab>('sections');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<GuideCategoryId | 'all'>('all');
  const [selectedSectionId, setSelectedSectionId] = useState<GuideSectionEntry['id']>('dashboard');
  const [activePin, setActivePin] = useState<1 | 2 | 3 | 4>(1);
  const [progress, setProgress] = useState<ProgressMap>(() => loadGuideProgress());

  useEffect(() => {
    saveGuideProgress(progress);
  }, [progress]);

  useEffect(() => {
    setActivePin(1);
  }, [selectedSectionId]);

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return APP_GUIDE_SECTIONS.filter((sec) => {
      if (selectedCategory !== 'all' && sec.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        sec.title.toLowerCase().includes(q) ||
        sec.summary.toLowerCase().includes(q) ||
        sec.keywords.some((k) => k.toLowerCase().includes(q)) ||
        getCategoryTitle(sec.category).toLowerCase().includes(q)
      );
    });
  }, [searchQuery, selectedCategory]);

  const activeSection = useMemo(() => {
    const found = filteredSections.find((s) => s.id === selectedSectionId);
    return found ?? filteredSections[0] ?? APP_GUIDE_SECTIONS[0];
  }, [filteredSections, selectedSectionId]);

  const activeIndexInAll = APP_GUIDE_SECTIONS.findIndex((s) => s.id === activeSection.id);
  const prevSection = activeIndexInAll > 0 ? APP_GUIDE_SECTIONS[activeIndexInAll - 1] : null;
  const nextSection =
    activeIndexInAll >= 0 && activeIndexInAll < APP_GUIDE_SECTIONS.length - 1
      ? APP_GUIDE_SECTIONS[activeIndexInAll + 1]
      : null;

  const totalChecklistItems = useMemo(
    () => APP_GUIDE_SECTIONS.reduce((sum, s) => sum + s.checklist.length, 0),
    []
  );
  const completedChecklistItems = useMemo(
    () => Object.values(progress).filter(Boolean).length,
    [progress]
  );
  const progressPct =
    totalChecklistItems > 0 ? Math.round((completedChecklistItems / totalChecklistItems) * 100) : 0;

  const getSectionCompletion = (sec: GuideSectionEntry) => {
    const done = sec.checklist.filter((_, idx) => progress[`${sec.id}:${idx}`]).length;
    return { done, total: sec.checklist.length, isComplete: done === sec.checklist.length };
  };

  const toggleChecklistItem = (secId: string, idx: number) => {
    const key = `${secId}:${idx}`;
    setProgress((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const resetProgress = () => {
    setProgress({});
  };

  const activeCategoryObj = GUIDE_CATEGORIES.find((c) => c.id === activeSection.category);
  const canOpenActive = canAccessTab(activeSection.id, permissions);
  const activeCompletion = getSectionCompletion(activeSection);

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto pb-8">
      {/* Hero Banner */}
      <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-7 p-5 sm:p-7 flex flex-col justify-between gap-5">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-50 text-teal-800 border border-teal-200 text-xs font-bold">
                  <BookOpen className="w-3.5 h-3.5" />
                  راهنمای تصویری جامع میزان
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 text-xs font-medium">
                  نسخه {toPersianDigits(GUIDE_VERSION)} · به‌روزرسانی: {GUIDE_LAST_UPDATED}
                </span>
              </div>

              <h2 className="text-xl sm:text-2xl font-black text-slate-900 leading-snug">
                آموزش گام‌به‌گام و تصویری تمامی {toPersianDigits(APP_GUIDE_SECTIONS.length)} بخش نرم‌افزار
              </h2>

              <p className="text-sm text-slate-600 leading-relaxed max-w-2xl">
                در این مرکز برای هر بخش از سامانه میزان یک نمودار جریان کار، نمای شماتیک تعاملی صفحه با
                شماره‌گذاری قابل کلیک، چک‌لیست تمرینی و نکات امنیتی مهم قرار دارد. با هر تغییر جدید در
                برنامه، این راهنما و بخش تاریخچه تغییرات نیز به‌روز می‌شوند.
              </p>
            </div>

            {/* Learning progress */}
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-800 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-teal-700" />
                  پیشرفت یادگیری شما: {toPersianDigits(completedChecklistItems)} از{' '}
                  {toPersianDigits(totalChecklistItems)} گام عملی ({toPersianDigits(progressPct)}٪)
                </span>
                {completedChecklistItems > 0 && (
                  <button
                    type="button"
                    onClick={resetProgress}
                    className="inline-flex items-center gap-1 text-slate-500 hover:text-rose-700 font-medium cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    شروع مجدد
                  </button>
                )}
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-l from-teal-600 to-emerald-500 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 relative min-h-[200px] lg:min-h-full bg-slate-50 border-t lg:border-t-0 lg:border-r border-slate-200">
            <img
              src={guideHeroImg}
              alt="تصویر راهنمای جامع سامانه حسابداری و انبارداری میزان"
              className="w-full h-full object-cover object-center"
            />
          </div>
        </div>

        {/* Sub-navigation bar */}
        <div className="px-4 sm:px-6 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-2">
          {[
            {
              id: 'sections' as const,
              label: `آموزش تصویری همه بخش‌ها (${toPersianDigits(APP_GUIDE_SECTIONS.length)})`,
              icon: Layers,
            },
            {
              id: 'quickstart' as const,
              label: 'تور شروع سریع ۵ دقیقه‌ای',
              icon: Zap,
            },
            {
              id: 'changelog' as const,
              label: `تغییرات و آپدیت‌های راهنما (${toPersianDigits(GUIDE_CHANGELOG.length)})`,
              icon: History,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                  active
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* SUB-TAB 1: QUICK START */}
      {subTab === 'quickstart' && (
        <section className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
                  <Compass className="w-5 h-5 text-teal-700" />
                  مسیر سریع شروع کار با میزان (در ۵ دقیقه)
                </h3>
                <p className="text-xs sm:text-sm text-slate-500 mt-1">
                  اگر تازه وارد برنامه شده‌اید، این ۵ گام را به ترتیب انجام دهید تا فروشگاه شما آماده
                  بهره‌برداری امن باشد.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {QUICK_START_STEPS.map((qs) => {
                const allowed = canAccessTab(qs.targetTab, permissions);
                return (
                  <div
                    key={qs.step}
                    className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-4 hover:border-teal-300 transition-colors"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="w-8 h-8 rounded-xl bg-teal-700 text-white font-black text-sm flex items-center justify-center">
                          {toPersianDigits(qs.step)}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-semibold text-slate-600">
                          <Clock className="w-3 h-3 text-teal-600" />
                          {qs.duration}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-slate-900">{qs.title}</h4>
                      <p className="text-xs text-slate-600 leading-relaxed">{qs.description}</p>
                      <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-[11px] text-amber-900">
                        <strong className="font-bold">نکته مهم:</strong> {qs.tip}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSectionId(qs.targetTab);
                          setSelectedCategory('all');
                          setSubTab('sections');
                        }}
                        className="text-xs font-bold text-teal-700 hover:text-teal-900 cursor-pointer"
                      >
                        مشاهده آموزش تصویری
                      </button>
                      {allowed ? (
                        <button
                          type="button"
                          onClick={() => onNavigate(qs.targetTab)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold cursor-pointer"
                        >
                          باز کردن
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                          <Lock className="w-3 h-3" />
                          نیازمند مجوز
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* SUB-TAB 2: CHANGELOG */}
      {subTab === 'changelog' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-teal-700" />
                تازه‌ترین تغییرات و آموزش‌های اضافه‌شده به راهنما
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                تمام قابلیت‌های جدید و اصلاحات مهم نرم‌افزار در این بخش ثبت و به صفحات آموزشی مرتبط
                پیوند داده می‌شوند.
              </p>
            </div>
            <span className="px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-xs font-bold text-teal-800">
              آخرین نسخه راهنما: {toPersianDigits(GUIDE_VERSION)}
            </span>
          </div>

          <div className="space-y-3">
            {GUIDE_CHANGELOG.map((item) => (
              <div
                key={`${item.version}-${item.title}`}
                className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                        item.type === 'security'
                          ? 'bg-rose-50 text-rose-800 border-rose-200'
                          : item.type === 'update'
                            ? 'bg-sky-50 text-sky-800 border-sky-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}
                    >
                      {item.type === 'security'
                        ? 'امنیت و حفاظت داده'
                        : item.type === 'update'
                          ? 'به‌روزرسانی سیستم'
                          : 'قابلیت جدید'}
                    </span>
                    <h4 className="text-sm font-bold text-slate-900">{item.title}</h4>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {item.date} · نسخه {toPersianDigits(item.version)}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{item.description}</p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[11px] text-slate-500">آموزش‌های مرتبط:</span>
                  {item.relatedTabs.map((tabId) => {
                    const sec = APP_GUIDE_SECTIONS.find((s) => s.id === tabId);
                    if (!sec) return null;
                    return (
                      <button
                        key={tabId}
                        type="button"
                        onClick={() => {
                          setSelectedSectionId(tabId);
                          setSelectedCategory('all');
                          setSubTab('sections');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-teal-400 text-[11px] font-bold text-teal-800 cursor-pointer"
                      >
                        {sec.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* SUB-TAB 3: ALL SECTIONS INTERACTIVE VISUAL GUIDE */}
      {subTab === 'sections' && (
        <section className="space-y-4">
          {/* Search & Category Chips */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجو در راهنمای تمام بخش‌ها (مثلاً: چک دیجیتال، قیمت‌گذاری، حذف دو‌مرحله‌ای، درایو C، بکاپ)..."
                className="w-full pr-10 pl-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-teal-500 focus:outline-none text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  selectedCategory === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                همه بخش‌ها ({toPersianDigits(APP_GUIDE_SECTIONS.length)})
              </button>
              {GUIDE_CATEGORIES.map((cat) => {
                const count = APP_GUIDE_SECTIONS.filter((s) => s.category === cat.id).length;
                const active = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-teal-300'
                    }`}
                  >
                    {cat.shortTitle} ({toPersianDigits(count)})
                  </button>
                );
              })}
            </div>
          </div>

          {/* Main 2-column layout */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Sidebar list of sections */}
            <aside className="lg:col-span-4 xl:col-span-3 rounded-2xl border border-slate-200 bg-white overflow-hidden lg:sticky lg:top-20">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">
                  فهرست آموزش‌ها ({toPersianDigits(filteredSections.length)})
                </span>
                <span className="text-[11px] text-slate-500">انتخاب کنید</span>
              </div>
              <div className="max-h-[340px] lg:max-h-[calc(100vh-220px)] overflow-y-auto divide-y divide-slate-100">
                {filteredSections.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    بخشی با این عبارت پیدا نشد.
                  </div>
                ) : (
                  filteredSections.map((sec) => {
                    const active = sec.id === activeSection.id;
                    const comp = getSectionCompletion(sec);
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        onClick={() => setSelectedSectionId(sec.id)}
                        className={`w-full text-right p-3 transition-colors flex items-start justify-between gap-2 cursor-pointer ${
                          active
                            ? 'bg-teal-50/90 border-r-4 border-teal-700'
                            : 'hover:bg-slate-50 border-r-4 border-transparent'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-xs font-bold leading-snug ${
                                active ? 'text-teal-950' : 'text-slate-800'
                              }`}
                            >
                              {sec.title}
                            </span>
                            {sec.badge && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${getSectionBadgeClasses(
                                  sec.badge
                                )}`}
                              >
                                {sec.badge}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[10px] text-slate-500">
                            <span>{getCategoryTitle(sec.category)}</span>
                            <span>·</span>
                            <span>
                              {toPersianDigits(comp.done)}/{toPersianDigits(comp.total)} گام
                            </span>
                          </div>
                        </div>
                        <div className="shrink-0 mt-0.5">
                          {comp.isComplete ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          ) : (
                            <ChevronLeft
                              className={`w-4 h-4 ${active ? 'text-teal-700' : 'text-slate-300'}`}
                            />
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Detail Visual Guide Panel */}
            <div className="lg:col-span-8 xl:col-span-9 space-y-5">
              <article className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-6 shadow-sm">
                {/* Header */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-200">
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {activeCategoryObj && (
                        <span
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${getCategoryBadgeClasses(
                            activeCategoryObj.accent
                          )}`}
                        >
                          {activeCategoryObj.title}
                        </span>
                      )}
                      {activeSection.badge && (
                        <span
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${getSectionBadgeClasses(
                            activeSection.badge
                          )}`}
                        >
                          {activeSection.badge}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 font-medium">
                        <Clock className="w-3.5 h-3.5" />
                        زمان یادگیری: {toPersianDigits(activeSection.estimatedMinutes)} دقیقه
                      </span>
                    </div>

                    <h3 className="text-xl font-black text-slate-900">{activeSection.title}</h3>
                    <p className="text-sm text-slate-600 leading-relaxed">{activeSection.summary}</p>
                    <div className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                      <Users className="w-3.5 h-3.5 text-teal-600" />
                      <span>کاربران اصلی: {activeSection.whoUsesIt}</span>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {canOpenActive ? (
                      <button
                        type="button"
                        onClick={() => onNavigate(activeSection.id)}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-bold shadow-sm transition-colors cursor-pointer whitespace-nowrap"
                      >
                        باز کردن این بخش
                        <ExternalLink className="w-4 h-4" />
                      </button>
                    ) : (
                      <div
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 text-slate-500 border border-slate-200 text-xs font-bold whitespace-nowrap"
                        title="دسترسی به این بخش در گروه کاربری شما فعال نیست"
                      >
                        <Lock className="w-4 h-4" />
                        نیازمند مجوز دسترسی
                      </div>
                    )}
                  </div>
                </div>

                {/* 1. Visual Process Flow Diagram */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-teal-100 text-teal-800 text-xs flex items-center justify-center">
                        ۱
                      </span>
                      نمودار تصویری جریان کار
                    </h4>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {activeSection.flowSteps.map((step, idx) => (
                      <div key={step.label} className="relative flex items-stretch">
                        <div className="flex-1 rounded-xl border border-slate-200 bg-gradient-to-b from-white to-slate-50 p-3 flex flex-col gap-1">
                          <div className="flex items-center gap-2">
                            <span className="w-6 h-6 rounded-full bg-teal-700 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                              {toPersianDigits(idx + 1)}
                            </span>
                            <span className="text-xs font-bold text-slate-900">{step.label}</span>
                          </div>
                          <span className="text-[11px] text-slate-500 pr-8">{step.detail}</span>
                        </div>
                        {idx < activeSection.flowSteps.length - 1 && (
                          <ChevronLeft className="hidden lg:block w-4 h-4 text-teal-600 self-center shrink-0 -mx-1.5 z-10" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* 2. Interactive Annotated Screen Blueprint */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-sky-100 text-sky-800 text-xs flex items-center justify-center">
                        ۲
                      </span>
                      راهنمای تصویری اجزای صفحه (تعاملی)
                    </h4>
                    <span className="text-[11px] text-slate-500">
                      با کلیک روی هر بخش، توضیح آن نمایش داده می‌شود
                    </span>
                  </div>

                  <AnnotatedScreenPreview
                    entry={activeSection}
                    activePin={activePin}
                    onSelectPin={setActivePin}
                  />
                </div>

                {/* 3. Checkable Step-by-Step Guide */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-emerald-100 text-emerald-800 text-xs flex items-center justify-center">
                        ۳
                      </span>
                      چک‌لیست عملی گام‌به‌گام
                    </h4>
                    <span className="text-xs font-bold text-emerald-700">
                      {toPersianDigits(activeCompletion.done)} از{' '}
                      {toPersianDigits(activeCompletion.total)} انجام شده
                    </span>
                  </div>

                  <div className="space-y-2">
                    {activeSection.checklist.map((stepText, idx) => {
                      const checked = !!progress[`${activeSection.id}:${idx}`];
                      return (
                        <button
                          key={stepText}
                          type="button"
                          onClick={() => toggleChecklistItem(activeSection.id, idx)}
                          className={`w-full text-right rounded-xl border p-3 flex items-start gap-3 transition-all cursor-pointer ${
                            checked
                              ? 'bg-emerald-50/70 border-emerald-200'
                              : 'bg-white border-slate-200 hover:border-teal-300'
                          }`}
                        >
                          <span
                            className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                              checked
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'border-slate-300 bg-white'
                            }`}
                          >
                            {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                          </span>
                          <span
                            className={`text-xs sm:text-sm leading-relaxed ${
                              checked ? 'text-emerald-950 line-through opacity-80' : 'text-slate-700'
                            }`}
                          >
                            {stepText}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 4. Important Safety Rules */}
                {activeSection.safetyNotes.length > 0 && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-2">
                    <div className="text-xs sm:text-sm font-black text-amber-950 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      نکات مهم، قوانین کنترلی و امنیت داده
                    </div>
                    <ul className="space-y-1.5 pr-5 list-disc text-xs sm:text-sm text-amber-900 leading-relaxed">
                      {activeSection.safetyNotes.map((note) => (
                        <li key={note}>{note}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Prev / Next Navigation */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
                  {prevSection ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSectionId(prevSection.id);
                        setSelectedCategory('all');
                      }}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      <ArrowRight className="w-4 h-4" />
                      بخش قبلی: {prevSection.title}
                    </button>
                  ) : (
                    <span />
                  )}

                  {nextSection && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSectionId(nextSection.id);
                        setSelectedCategory('all');
                      }}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      بخش بعدی: {nextSection.title}
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </article>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
