import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, X, ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import { upgradePresetSvgUrl } from '../utils/canvasLayers';
import { triggerHaptic } from '../utils/haptics';

function getLocalTodayStr() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export default function RepStickerFullscreenModal({
  isOpen,
  onClose,
  date,
  selectedWeather,
  onSelect,
  onClear,
  decorations = [],
  myStickers = [],
  repStickerCategories = [],
}) {
  const todayStr = getLocalTodayStr();

  // 작성 날짜와 오늘 날짜 비교 (오늘 / 과거 / 미래)
  const dateStatus = useMemo(() => {
    const target = String(date || todayStr).slice(0, 10);
    if (target === todayStr) return 'today';
    if (target < todayStr) return 'past';
    return 'future';
  }, [date, todayStr]);

  // 날짜 상태별 타이틀 문구
  const titleLines = useMemo(() => {
    if (dateStatus === 'today') {
      return ['오늘,', '하루는 어땠나요?'];
    }
    if (dateStatus === 'past') {
      return ['지난날,', '하루는 어땠나요?'];
    }
    return ['다가올 하루,', '어떨까요?'];
  }, [dateStatus]);

  // 날짜 상태별 제공 카테고리 (미래 날짜는 표정/날씨 미제공)
  const availableCategories = useMemo(() => {
    if (dateStatus === 'future') {
      return [
        { id: 'anniversary', label: '기념일 하루' },
        { id: 'sticker', label: '하루 스티커' },
      ];
    }
    return [
      { id: 'emotion', label: '하루 표정' },
      { id: 'weather', label: '하루 날씨' },
      { id: 'anniversary', label: '기념일 하루' },
      { id: 'sticker', label: '하루 스티커' },
    ];
  }, [dateStatus]);

  const [activeTabId, setActiveTabId] = useState(availableCategories[0].id);
  const [stickerSubCat, setStickerSubCat] = useState('all');

  // 좌우 스와이프 제스처 추적용 ref
  const touchStartXRef = useRef(0);
  const touchStartYRef = useRef(0);
  const touchIgnoreSwipeRef = useRef(false);
  const wasSwipingRef = useRef(false);
  const subCatButtonRefs = useRef({});

  // 하루 스티커 하위 카테고리 목록 ('전체' + 기존 하위 카테고리)
  const stickerSubCategories = useMemo(() => {
    return [{ id: 'all', label: '전체' }, ...(repStickerCategories || [])];
  }, [repStickerCategories]);

  // 모달이 열리거나 날짜 상태(과거/오늘/미래)가 바뀔 때 유효한 첫 카테고리로 동기화
  useEffect(() => {
    if (isOpen) {
      setActiveTabId(availableCategories[0].id);
      setStickerSubCat('all');
    }
  }, [isOpen, dateStatus]);

  // availableCategories 변경 시 현재 탭이 유효하지 않으면 안전 폴백
  useEffect(() => {
    if (!availableCategories.some((c) => c.id === activeTabId)) {
      setActiveTabId(availableCategories[0].id);
    }
  }, [availableCategories, activeTabId]);

  // 하루 스티커 하위 카테고리 변경 시 활성 필 버튼을 중앙으로 부드럽게 스크롤
  useEffect(() => {
    if (!isOpen || activeTabId !== 'sticker') return;
    const btn = subCatButtonRefs.current?.[stickerSubCat];
    if (btn && typeof btn.scrollIntoView === 'function') {
      btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [isOpen, activeTabId, stickerSubCat]);

  // 다음 카테고리/하위 카테고리로 이동 (하루 스티커에서는 하위 카테고리 순회 후 마지막에서 하루 표정으로 순환)
  const goNext = () => {
    triggerHaptic('light');
    if (activeTabId === 'sticker' && stickerSubCategories.length > 0) {
      const subIdx = stickerSubCategories.findIndex((s) => s.id === stickerSubCat);
      if (subIdx >= 0 && subIdx < stickerSubCategories.length - 1) {
        setStickerSubCat(stickerSubCategories[subIdx + 1].id);
        return;
      }
      // 마지막 하위 카테고리에서 스와이프 시 첫 카테고리(오늘/과거: 하루 표정, 미래: 기념일 하루)로 이동
      setActiveTabId(availableCategories[0].id);
      setStickerSubCat(stickerSubCategories[0].id);
      return;
    }

    const idx = availableCategories.findIndex((c) => c.id === activeTabId);
    const nextIdx = (idx + 1) % availableCategories.length;
    const nextTab = availableCategories[nextIdx].id;
    setActiveTabId(nextTab);
    if (nextTab === 'sticker' && stickerSubCategories.length > 0) {
      setStickerSubCat(stickerSubCategories[0].id);
    }
  };

  // 이전 카테고리/하위 카테고리로 이동 (하루 스티커 하위 카테고리 역순회 및 순환)
  const goPrev = () => {
    triggerHaptic('light');
    if (activeTabId === 'sticker' && stickerSubCategories.length > 0) {
      const subIdx = stickerSubCategories.findIndex((s) => s.id === stickerSubCat);
      if (subIdx > 0) {
        setStickerSubCat(stickerSubCategories[subIdx - 1].id);
        return;
      }
      const idx = availableCategories.findIndex((c) => c.id === activeTabId);
      const prevIdx = idx > 0 ? idx - 1 : availableCategories.length - 1;
      setActiveTabId(availableCategories[prevIdx].id);
      return;
    }

    const idx = availableCategories.findIndex((c) => c.id === activeTabId);
    const prevIdx = idx > 0 ? idx - 1 : availableCategories.length - 1;
    const prevTab = availableCategories[prevIdx].id;
    setActiveTabId(prevTab);
    if (prevTab === 'sticker' && stickerSubCategories.length > 0) {
      setStickerSubCat(stickerSubCategories[stickerSubCategories.length - 1].id);
    }
  };

  // ESC 및 방향키 지원
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight') {
        goNext();
      } else if (e.key === 'ArrowLeft') {
        goPrev();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, availableCategories, activeTabId, stickerSubCategories, stickerSubCat]);

  // 현재 활성 카테고리에 표시할 어드민 등록 이미지 목록
  const currentItems = useMemo(() => {
    if (activeTabId === 'emotion') {
      return decorations.filter((item) => item.category === 'emotion');
    }
    if (activeTabId === 'weather') {
      return decorations.filter((item) => item.category === 'weather');
    }
    if (activeTabId === 'anniversary') {
      return decorations.filter((item) => item.category === 'anniversary');
    }
    // 'sticker' (하루 스티커)
    if (stickerSubCat === 'all') {
      const excluded = new Set(['emotion', 'weather', 'anniversary', 'tape']);
      const map = new Map();
      decorations
        .filter((d) => !excluded.has(d.category))
        .forEach((d) => map.set(d.id, d));
      myStickers.forEach((s) => {
        if (!map.has(s.id)) map.set(s.id, s);
      });
      return Array.from(map.values());
    }
    if (stickerSubCat === 'my') {
      const cloudMy = decorations.filter((d) => d.category === 'my' || d.isPersonal);
      const map = new Map();
      myStickers.forEach((s) => map.set(s.id, s));
      cloudMy.forEach((s) => {
        if (!map.has(s.id)) map.set(s.id, s);
      });
      return Array.from(map.values());
    }
    if (stickerSubCat === 'sticker') {
      return decorations.filter(
        (d) =>
          d.category === 'sticker' ||
          (!d.category && !d.isPersonal && d.category !== 'weather' && d.category !== 'emotion' && d.category !== 'anniversary')
      );
    }
    return decorations.filter((d) => d.category === stickerSubCat);
  }, [activeTabId, stickerSubCat, decorations, myStickers]);

  if (!isOpen) return null;

  const activeIndex = Math.max(
    0,
    availableCategories.findIndex((c) => c.id === activeTabId)
  );
  const activeCategory = availableCategories[activeIndex] || availableCategories[0];

  const handlePrevCategory = (e) => {
    e?.stopPropagation();
    goPrev();
  };

  const handleNextCategory = (e) => {
    e?.stopPropagation();
    goNext();
  };

  const handleTouchStart = (e) => {
    if (e.touches && e.touches[0]) {
      // 하위 카테고리 가로 스크롤 바 내부 터치는 전체 화면 스와이프에서 제외
      touchIgnoreSwipeRef.current = Boolean(e.target?.closest?.('[data-subcat-scroll="true"]'));
      touchStartXRef.current = e.touches[0].clientX;
      touchStartYRef.current = e.touches[0].clientY;
      wasSwipingRef.current = false;
    }
  };

  const handleTouchEnd = (e) => {
    if (touchIgnoreSwipeRef.current) {
      touchIgnoreSwipeRef.current = false;
      return;
    }
    if (!e.changedTouches || !e.changedTouches[0]) return;
    const deltaX = e.changedTouches[0].clientX - touchStartXRef.current;
    const deltaY = e.changedTouches[0].clientY - touchStartYRef.current;

    if (Math.abs(deltaX) > 45 && Math.abs(deltaX) > Math.abs(deltaY) * 1.2) {
      wasSwipingRef.current = true;
      if (deltaX < 0) {
        goNext();
      } else if (deltaX > 0) {
        goPrev();
      }
      setTimeout(() => {
        wasSwipingRef.current = false;
      }, 200);
    }
  };

  const handleBackdropClick = (e) => {
    if (wasSwipingRef.current) return;
    // 인터랙티브 요소(버튼, 스티커 아이템, 카테고리 전환 영역) 외의 빈 배경 클릭 시 닫기
    if (e.target.closest('[data-rep-interactive="true"]')) return;
    triggerHaptic('light');
    onClose();
  };

  const normalizedSelected = upgradePresetSvgUrl(selectedWeather || '');

  const modalContent = (
    <div
      className="rep-sticker-fullscreen-overlay fixed inset-0 z-[100] flex flex-col bg-neutral-900/80 backdrop-blur-xl animate-fadeIn select-none overflow-hidden"
      style={{
        backgroundColor: 'rgba(24, 24, 27, 0.82)',
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
      }}
      onClick={handleBackdropClick}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      role="dialog"
      aria-modal="true"
      aria-label="대표 스티커 선택"
    >
      {/* 1. 상단 네비게이션 영역: 기존 앱 상단 이전/취소 영역과 동일한 위치에 닫기 버튼 배치 */}
      <div className="w-full px-6 pt-[calc(1.25rem+env(safe-area-inset-top,0px))] pb-2 shrink-0 flex items-center justify-between">
        <button
          type="button"
          data-rep-interactive="true"
          onClick={(e) => {
            e.stopPropagation();
            triggerHaptic('light');
            onClose();
          }}
          className="rep-sticker-fullscreen-back-btn text-white/90 hover:text-white transition p-1.5 -ml-1.5 rounded-full hover:bg-white/10 active:scale-95 cursor-pointer flex items-center justify-center"
          title="이전으로"
          aria-label="이전으로 닫기"
        >
          <ArrowLeft size={22} strokeWidth={2.5} />
        </button>

        <div className="flex items-center gap-2">
          {Boolean(normalizedSelected) && onClear && (
            <button
              type="button"
              data-rep-interactive="true"
              onClick={(e) => {
                e.stopPropagation();
                triggerHaptic('light');
                onClear();
              }}
              className="rep-sticker-fullscreen-delete-btn h-10 px-3.5 rounded-full bg-white/10 hover:bg-red-500/85 text-white/90 hover:text-white text-xs font-bold transition flex items-center gap-1.5 active:scale-95 cursor-pointer"
              title="대표 스티커 삭제"
              aria-label="대표 스티커 삭제"
            >
              <Trash2 size={14} strokeWidth={2.3} />
              <span>삭제</span>
            </button>
          )}
          <button
            type="button"
            data-rep-interactive="true"
            onClick={(e) => {
              e.stopPropagation();
              triggerHaptic('light');
              onClose();
            }}
            className="rep-sticker-fullscreen-close-btn w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white/90 hover:text-white transition flex items-center justify-center active:scale-95 cursor-pointer"
            title="닫기"
            aria-label="닫기"
          >
            <X size={20} strokeWidth={2.4} />
          </button>
        </div>
      </div>

      {/* 2. 중앙 타이틀 + 페이지네이션 점 + 카테고리명 */}
      <div className="w-full max-w-md mx-auto px-4 sm:px-6 pt-4 sm:pt-8 pb-2 flex flex-col items-center shrink-0">
        {/* 날짜 조건별 타이틀 문구 (weight 600, 1.3배 확대) */}
        <h2
          style={{ fontWeight: 600 }}
          className="rep-sticker-fullscreen-title text-[36px] sm:text-[42px] font-semibold text-white text-center leading-[1.3] tracking-tight pointer-events-none"
        >
          {titleLines[0]}
          <br />
          {titleLines[1]}
        </h2>

        {/* 페이지네이션 도트 인디케이터 (클릭 가능) */}
        <div
          data-rep-interactive="true"
          className="rep-sticker-fullscreen-dots flex items-center justify-center gap-2 mt-6"
        >
          {availableCategories.map((cat) => {
            const isCurrent = cat.id === activeTabId;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerHaptic('light');
                  setActiveTabId(cat.id);
                }}
                className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                  isCurrent
                    ? 'w-7 bg-[#38bdf8]'
                    : 'w-1.5 bg-white/35 hover:bg-white/60'
                }`}
                title={cat.label}
                aria-label={`${cat.label} 카테고리`}
                aria-current={isCurrent ? 'step' : undefined}
              />
            );
          })}
        </div>

        {/* 현재 카테고리 명칭 (하늘색 포인트 + 좌우 전환 화살표) */}
        <div
          data-rep-interactive="true"
          className="rep-sticker-fullscreen-category flex items-center justify-center gap-3 mt-5"
        >
          <button
            type="button"
            onClick={handlePrevCategory}
            className="p-1 rounded-full transition text-white/50 hover:text-white hover:bg-white/10 active:scale-90 cursor-pointer"
            aria-label="이전 카테고리"
          >
            <ChevronLeft size={18} strokeWidth={2.5} />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            className="text-[15px] sm:text-base font-bold text-[#38bdf8] tracking-tight px-2 py-0.5 rounded-lg hover:bg-white/5 transition cursor-pointer"
            title="탭하여 다음 카테고리 보기"
          >
            {activeCategory.label}
          </button>

          <button
            type="button"
            onClick={handleNextCategory}
            className="p-1 rounded-full transition text-white/50 hover:text-white hover:bg-white/10 active:scale-90 cursor-pointer"
            aria-label="다음 카테고리"
          >
            <ChevronRight size={18} strokeWidth={2.5} />
          </button>
        </div>

        {/* 하루 스티커 탭일 때만 하위 카테고리 필터 바 표시 */}
        {activeTabId === 'sticker' && stickerSubCategories.length > 1 && (
          <div
            data-rep-interactive="true"
            data-subcat-scroll="true"
            className="w-full max-w-[340px] flex items-center justify-start sm:justify-center gap-1.5 overflow-x-auto no-scrollbar mt-4 py-0.5 px-1"
          >
            {stickerSubCategories.map((sub) => (
              <button
                key={sub.id}
                ref={(el) => {
                  if (el) subCatButtonRefs.current[sub.id] = el;
                  else delete subCatButtonRefs.current[sub.id];
                }}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerHaptic('light');
                  setStickerSubCat(sub.id);
                }}
                className={`shrink-0 px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                  stickerSubCat === sub.id
                    ? 'bg-[#38bdf8] text-neutral-950 font-bold shadow-xs'
                    : 'bg-white/10 text-white/70 hover:bg-white/20 hover:text-white'
                }`}
              >
                {sub.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 3. 가로 4개씩 어드민 등록 이미지 그리드 영역 */}
      <div className="flex-1 w-full max-w-[390px] mx-auto px-4 sm:px-5 pt-5 pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))] overflow-y-auto no-scrollbar flex flex-col items-center">
        {currentItems.length === 0 ? (
          <div className="my-auto py-12 text-center text-sm text-white/55 leading-relaxed pointer-events-none">
            등록된 {activeCategory.label} 이미지가 없습니다.
            <br />
            <span className="text-xs text-white/40 mt-1 block">
              관리자 페이지(/admin)에서 이미지를 등록해 주세요.
            </span>
          </div>
        ) : (
          <div className="rep-sticker-fullscreen-grid grid grid-cols-4 gap-x-2 gap-y-3 sm:gap-x-3 sm:gap-y-4 w-full">
            {currentItems.map((item) => {
              const upgradedUrl = upgradePresetSvgUrl(item.imageUrl);
              const isSelected = normalizedSelected === upgradedUrl;
              const isGifItem =
                item.category === 'gif' ||
                item.isGif ||
                item.fileName?.toLowerCase().endsWith('.gif') ||
                (typeof item.imageUrl === 'string' &&
                  (item.imageUrl.includes('@keyframes') ||
                    item.imageUrl.includes('heartbeat') ||
                    item.imageUrl.includes('twinkle')));

              return (
                <button
                  key={item.id}
                  type="button"
                  data-rep-interactive="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerHaptic('light');
                    if (isSelected && onClear) {
                      onClear();
                    } else {
                      onSelect(upgradedUrl);
                    }
                  }}
                  className={`rep-sticker-item rep-sticker-category-${
                    item.category || activeTabId
                  } ${
                    isGifItem ? 'rep-sticker-type-gif' : 'rep-sticker-type-image'
                  } aspect-square flex items-center justify-center rounded-2xl p-1 transition-all duration-150 active:scale-90 hover:scale-105 cursor-pointer relative ${
                    isSelected
                      ? 'bg-white/20 ring-2 ring-[#38bdf8] shadow-lg'
                      : 'hover:bg-white/10'
                  }`}
                  title={item.name || item.fileName || activeCategory.label}
                  aria-label={item.name || item.fileName || activeCategory.label}
                >
                  {isGifItem && (
                    <span className="absolute top-1 right-1 text-[8px] px-1 py-0.2 bg-black/70 text-white rounded font-bold pointer-events-none">
                      GIF
                    </span>
                  )}
                  <img
                    src={upgradedUrl}
                    alt={item.name || activeCategory.label}
                    draggable={false}
                    style={{ imageRendering: '-webkit-optimize-contrast' }}
                    className="w-[72px] h-[72px] sm:w-[78px] sm:h-[78px] max-w-full max-h-full object-contain block select-none drop-shadow-sm"
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
