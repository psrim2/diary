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
  onOpenFilterTuner,
  isThumbnailView,
  onSelectListMode,
  editorPrefs,
  onUpdateEditorPrefs,
}) {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const headerRef = useRef(null);

  // 상단 스티키 헤더(타이틀 + 3탭)의 실제 높이를 CSS 변수(--app-header-height)에 동기화
  // -> 모바일 목록/썸네일 뷰(window 스크롤)에서 월 스티키 헤더가 상단 헤더 바로 아래에 정확히 고정되도록 보장
  useEffect(() => {
    const el = headerRef.current;
    if (!el || typeof document === 'undefined') return;
    const syncHeaderHeight = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) {
        document.documentElement.style.setProperty('--app-header-height', `${h}px`);
      }
    };
    syncHeaderHeight();
    const ro = new ResizeObserver(syncHeaderHeight);
    ro.observe(el);
    window.addEventListener('resize', syncHeaderHeight);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncHeaderHeight);
    };
  }, [currentView, diaryName]);

  const handleChangeDiaryName = (nextName) => {
    const trimmed = String(nextName || '').trim();
    if (!trimmed) return;
    setDiaryName(trimmed);
    localStorage.setItem('analog_diary_name', trimmed);
  };

  return (
    <header
      ref={headerRef}
      className={`app-main-header relative px-6 pt-[calc(0.375rem+env(safe-area-inset-top,0px))] pb-2 shrink-0 ${
        currentView === 'list' ? 'sticky top-0 z-40 app-paper-bg' : 'bg-transparent'
      }`}
    >
      {/* 상단 인디케이터와 종이 질감 배경 경계를 부드럽게 녹이는 배경 전용 페더링 (텍스트 뒤 z-0) */}
      <div
        aria-hidden="true"
        className="ios-indicator-bg-feather absolute top-0 left-0 right-0 z-0 pointer-events-none lg:hidden"
        style={{
          height: 'calc(env(safe-area-inset-top, 0px) + 32px)',
          background:
            'linear-gradient(to bottom, #f7f7f7 0%, #f7f7f7 env(safe-area-inset-top, 0px), rgba(247, 247, 247, 0.78) calc(env(safe-area-inset-top, 0px) + 8px), rgba(247, 247, 247, 0.36) calc(env(safe-area-inset-top, 0px) + 18px), rgba(247, 247, 247, 0) 100%)',
        }}
      />

      {/* 1. 최상단 타이틀 바: [3선(☰) 메뉴 버튼] ── [다이어리 타이틀] */}
      <div className="app-header-top-row relative z-10 flex items-center justify-between">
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

      {/* 2. 상단 3탭 네비게이션 줄: 달력 · 목록 · 썸네일 ───── [오늘] */}
      <div className="app-header-nav-bar relative z-10 mt-2.5">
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
              썸네일
            </button>
          </div>

          {/* 우측 [오늘] 버튼: 달력·목록·썸네일 라인 맨 우측에 고정 */}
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
      </div>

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
        onOpenFilterTuner={onOpenFilterTuner}
        editorPrefs={editorPrefs}
        onUpdateEditorPrefs={onUpdateEditorPrefs}
      />
    </header>
  );
}
