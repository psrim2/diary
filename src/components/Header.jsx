import React, { useState, useEffect, useRef } from 'react';
import { Menu } from 'lucide-react';
import { triggerHaptic } from '../utils/haptics';
import SideMenuDrawer from './SideMenuDrawer';

export default function Header({ 
  currentView, 
  setCurrentView, 
  onNewDiary,
  onGoToToday,
  diaryName,
  setDiaryName,
  user,
  isAuthLoading,
  isSyncing,
  authError,
  onLogin,
  onLogout,
  onOpenAdmin,
  isThumbnailView,
  onSelectListMode,
}) {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const stickyNavRef = useRef(null);

  // 상단 스티키 네비게이션 줄(달력/목록 ... 오늘)의 실제 하단 오프셋을 CSS 변수(--app-header-height)에 동기화
  // -> 타이틀(☰ 다이어리명)은 스크롤 시 자연스럽게 사라지고, 탭 줄과 월 헤더만 상단에 슬림하게 고정
  useEffect(() => {
    const el = stickyNavRef.current;
    if (!el || typeof document === 'undefined') return;
    const syncStickyBottom = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      const stickyTop = parseFloat(window.getComputedStyle(el).top) || 0;
      if (h > 0) {
        document.documentElement.style.setProperty('--app-header-height', `${Math.round(stickyTop + h)}px`);
      }
    };
    syncStickyBottom();
    const ro = new ResizeObserver(syncStickyBottom);
    ro.observe(el);
    window.addEventListener('resize', syncStickyBottom);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncStickyBottom);
    };
  }, [currentView, diaryName]);

  const handleChangeDiaryName = (nextName) => {
    const trimmed = String(nextName || '').trim();
    if (!trimmed) return;
    setDiaryName(trimmed);
    localStorage.setItem('analog_diary_name', trimmed);
  };

  return (
    <>
      {/* 1. 최상단 타이틀 바: [3선(☰) 메뉴 버튼] ── [다이어리 타이틀] (목록 스크롤 시 답답하지 않도록 고정 제외, 상단 패딩 슬림화) */}
      <header className="app-main-header px-6 pt-[calc(0.375rem+env(safe-area-inset-top,0px))] pb-0.5 shrink-0 bg-transparent">
        <div className="app-header-top-row flex items-center justify-between">
          <div className="app-header-brand flex items-center flex-1 min-w-0">
            {/* 삼선버튼: 맨 왼쪽, 타이틀 시작 왼쪽에 배치 */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setIsDrawerOpen(true);
              }}
              className="app-header-menu-btn -ml-1.5 mr-2.5 p-1.5 rounded-xl text-neutral-900 hover:bg-neutral-200/70 active:scale-95 transition cursor-pointer shrink-0 flex items-center justify-center relative z-20"
              title="메뉴 열기"
              aria-label="메뉴 열기"
            >
              <Menu size={24} strokeWidth={2.4} />
            </button>

            <h1 className="app-header-title text-2xl sm:text-3xl font-black text-[#000000] tracking-tight leading-normal select-none truncate">
              {diaryName}
            </h1>
          </div>
        </div>
      </header>

      {/* 2. 상단 3탭 네비게이션 줄: 달력 · 목록 · 모아보기 ───── [오늘] (목록/모아보기에서는 이 라인만 상단 Sticky 고정) */}
      <nav
        ref={stickyNavRef}
        style={currentView === 'list' ? { top: 'env(safe-area-inset-top, 0px)' } : undefined}
        className={`app-header-nav-bar px-6 pt-2 pb-2 shrink-0 ${
          currentView === 'list' ? 'sticky z-40 app-paper-bg' : 'bg-transparent'
        }`}
      >
        <div className="app-header-nav-row flex items-center justify-between">
          <div className="app-header-tabs flex items-center space-x-4">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setCurrentView('calendar');
              }}
              className={`app-header-tab-btn tab-calendar text-base pb-1 transition-all select-none cursor-pointer ${
                currentView === 'calendar'
                  ? 'is-active font-black text-black border-b-2 border-black'
                  : 'font-semibold text-neutral-400 hover:text-neutral-700 border-b-2 border-transparent'
              }`}
            >
              달력
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                if (onSelectListMode) {
                  onSelectListMode(false);
                } else {
                  setCurrentView('list');
                }
              }}
              className={`app-header-tab-btn tab-list text-base pb-1 transition-all select-none cursor-pointer ${
                currentView === 'list' && !isThumbnailView
                  ? 'is-active font-black text-black border-b-2 border-black'
                  : 'font-semibold text-neutral-400 hover:text-neutral-700 border-b-2 border-transparent'
              }`}
            >
              목록
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                if (onSelectListMode) {
                  onSelectListMode(true);
                } else {
                  setCurrentView('list');
                }
              }}
              className={`app-header-tab-btn tab-gallery text-base pb-1 transition-all select-none cursor-pointer ${
                currentView === 'list' && isThumbnailView
                  ? 'is-active font-black text-black border-b-2 border-black'
                  : 'font-semibold text-neutral-400 hover:text-neutral-700 border-b-2 border-transparent'
              }`}
            >
              모아보기
            </button>
          </div>

          {/* 우측 [오늘] 버튼: 달력·목록·모아보기 라인 맨 우측에 고정 */}
          <div className="app-header-actions flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onGoToToday();
              }}
              className="app-header-today-btn h-7 px-3.5 rounded-full bg-white border border-neutral-200/80 shadow-2xs hover:bg-neutral-50 active:scale-95 transition-all flex items-center justify-center font-bold text-xs text-neutral-800 cursor-pointer select-none shrink-0"
              title="오늘 날짜로 이동"
            >
              오늘
            </button>
          </div>
        </div>
      </nav>

      {/* 3선 버튼 사이드 메뉴 드로어 */}
      <SideMenuDrawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        user={user}
        diaryName={diaryName}
        onChangeDiaryName={handleChangeDiaryName}
        onLogin={onLogin}
        onLogout={onLogout}
        onOpenAdmin={onOpenAdmin}
      />
    </>
  );
}
