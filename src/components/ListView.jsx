import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { Search, Trash2, X, Plus, ArrowUp } from 'lucide-react';
import { PAPER_STYLES } from '../constants';
import { normalizeDiaryLayers, buildStrokeBands, StrokeBandCanvas, CANONICAL_WIDTH, CANONICAL_HEIGHT, resolveStickerImage, isEmojiSticker, upgradePresetSvgUrl } from '../utils/canvasLayers';
import DatePickerModal from './DatePickerModal';
import { triggerHaptic } from '../utils/haptics';
import PolaroidPhoto, {
  POLAROID_OUTER_CANONICAL_W,
  POLAROID_OUTER_CANONICAL_H,
  normalizePhotoLayout,
} from './PolaroidPhoto';
import { getKoreanHoliday } from '../utils/holidays';
import { getFontLetterSpacing } from '../constants';

const MONTH_NAMES_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const DAY_NAMES_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

// 낱개 독립 슬라이딩 삭제 카드 컴포넌트
function DiaryCard({ diary, onSelect, onDelete, isSelected, isSwipeOpen, onSwipeOpen, onSwipeClose, showTopDivider = true }) {
  const [translateX, setTranslateX] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const currentDeltaXRef = useRef(0);
  const isHorizontalRef = useRef(false);
  const wasDraggingRef = useRef(false);
  const canvasRef = useRef(null);

  // 외부(스크롤 등)에서 스와이프 닫힘 요청 시 부드럽게 원복
  useEffect(() => {
    if (!isSwipeOpen && translateX !== 0 && !isSwiping) {
      setTranslateX(0);
    } else if (isSwipeOpen && translateX !== -90 && !isSwiping) {
      setTranslateX(-90);
    }
  }, [isSwipeOpen, isSwiping]);

  // 날짜 안전 파싱
  const dateParts = diary?.date ? String(diary.date).split('-') : [];
  const year = dateParts[0] && !isNaN(parseInt(dateParts[0], 10)) ? parseInt(dateParts[0], 10) : 2026;
  const month = dateParts[1] && !isNaN(parseInt(dateParts[1], 10)) ? parseInt(dateParts[1], 10) - 1 : 10;
  const day = dateParts[2] && !isNaN(parseInt(dateParts[2], 10)) ? parseInt(dateParts[2], 10) : 17;

  const dateObj = new Date(year, month, day);
  const dayNum = String(isNaN(day) ? 17 : day).padStart(2, '0');
  const dayEn = DAY_NAMES_EN[isNaN(dateObj.getDay()) ? 0 : dateObj.getDay()] || 'WED';
  const now = new Date();
  const localTodayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const isToday = diary?.date === localTodayStr;
  const rawMood = upgradePresetSvgUrl(diary?.thumbnailMood || diary?.weather || '');
  let mood = '';
  if (typeof rawMood === 'string' || typeof rawMood === 'number') {
    mood = upgradePresetSvgUrl(String(rawMood));
  } else if (rawMood && typeof rawMood === 'object') {
    mood = upgradePresetSvgUrl(rawMood.icon || rawMood.imageUrl || rawMood.content || rawMood.label || '');
  }
  const isMoodImage =
    typeof mood === 'string' &&
    (mood.startsWith('data:') ||
      mood.startsWith('http://') ||
      mood.startsWith('https://') ||
      mood.startsWith('/') ||
      mood.startsWith('blob:'));
  const paperClass = PAPER_STYLES.find(p => p.id === diary.paperStyle)?.class || 'paper-minimal-lined';

  const normalizedLayers = React.useMemo(() => normalizeDiaryLayers(diary), [diary]);
  const strokeBands = React.useMemo(
    () =>
      buildStrokeBands(
        normalizedLayers.strokes,
        normalizedLayers.textBlocks,
        normalizedLayers.stickers
      ),
    [normalizedLayers]
  );

  const innerPaperRef = useRef(null);
  // 실제 DOM에 렌더링된 텍스트 블록들의 정확한 상단/하단 좌표 (추정 오차로 인한 하단 여백 원천 제거)
  const [measuredTextBounds, setMeasuredTextBounds] = useState(null);

  // 작성된 컨텐츠(손글씨, 텍스트, 스티커)의 실제 상단(minY)~하단(maxY) 범위 및 내용 유무 계산
  // - 위/아래 불필요한 빈 종이 여백을 모두 잘라내어 짧은 내용일수록 타이트하게 표시
  const { canonicalContentHeight, visibleCanonicalHeight, contentOffsetY, hasBodyContent } = React.useMemo(() => {
    let nonTextMinY = Infinity;
    let nonTextMaxY = 0;
    let estTextMinY = Infinity;
    let estTextMaxY = 0;
    let hasTextContent = false;
    let hasNonTextContent = false;

    // 1) 텍스트 블록 초기 추정 상단/하단 계산 (실제 DOM 측정 전 첫 페인트용)
    (normalizedLayers.textBlocks || []).forEach((block) => {
      if (block.text && block.text.trim()) {
        hasTextContent = true;
        const fontSz = typeof block.fontSize === 'number' ? block.fontSize : 18;
        const blockW = Math.max(40, (typeof block.width === 'number' ? block.width : CANONICAL_WIDTH) - 14);
        const blockTop = typeof block.y === 'number' ? block.y : 40;
        const paragraphs = (block.text || '').split('\n');
        let totalLines = 0;
        paragraphs.forEach((p) => {
          if (!p) {
            totalLines += 1;
            return;
          }
          let lineWidth = 0;
          let lines = 1;
          for (const ch of p) {
            const charW = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF\u3000-\u9FFF]/.test(ch)
              ? fontSz * 0.9
              : fontSz * 0.52;
            if (lineWidth + charW > blockW && lineWidth > 0) {
              lines += 1;
              lineWidth = charW;
            } else {
              lineWidth += charW;
            }
          }
          totalLines += lines;
        });
        const extraBgPad = block.bgStyle && block.bgStyle !== 'none' ? 12 : 0;
        const approxHeight = (Math.max(fontSz * 1.5, totalLines * fontSz * 1.5) + 12 + extraBgPad) * (block.scale || 1);
        const visualTop = blockTop + 4;
        const bottom = blockTop + approxHeight;
        if (visualTop < estTextMinY) estTextMinY = visualTop;
        if (bottom > estTextMaxY) estTextMaxY = bottom;
      }
    });

    // 2) 스티커/사진 상단/하단 계산 (실제 렌더링 가능한 유효 스티커만 포함하여 미표출 스티커로 인한 여백 방지)
    (normalizedLayers.stickers || []).forEach((sticker) => {
      const resolvedImg = resolveStickerImage(sticker);
      const isTape = sticker.type === 'tape' || sticker.category === 'tape';
      const isEmoji = isEmojiSticker(sticker);
      if (!resolvedImg && !isTape && !isEmoji) return;

      hasNonTextContent = true;
      const isPhoto = sticker.isPhoto || sticker.type === 'photo';
      const photoLayout = isPhoto ? normalizePhotoLayout(sticker, 360) : null;
      const defaultH = isPhoto ? POLAROID_OUTER_CANONICAL_H : isTape ? 24 : 56;
      const baseH = isPhoto
        ? POLAROID_OUTER_CANONICAL_H
        : isTape
        ? Math.min(28, typeof sticker.height === 'number' && sticker.height > 0 ? sticker.height : defaultH)
        : Math.min(56, typeof sticker.height === 'number' && sticker.height > 0 ? sticker.height : defaultH);
      const scale = isPhoto ? photoLayout.effectiveScale : (sticker.scale || 1);
      const visualTop = isPhoto ? photoLayout.visualTop : (sticker.y || 0) + (baseH - baseH * scale) / 2;
      const bottom = isPhoto ? photoLayout.visualBottom : (sticker.y || 0) + (baseH + baseH * scale) / 2;
      if (visualTop < nonTextMinY) nonTextMinY = visualTop;
      if (bottom > nonTextMaxY) nonTextMaxY = bottom;
    });

    // 3) 지우개 획 영역 감지 (지워진 선 아래쪽의 유령 좌표 제외용)
    const eraserStrokes = (normalizedLayers.strokes || []).filter((s) => s.tool === 'eraser');
    const eraserBoxes = eraserStrokes.map((s) => {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, strokeMaxY = -Infinity;
      (s.points || []).forEach((p) => {
        if (typeof p.x === 'number' && typeof p.y === 'number') {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > strokeMaxY) strokeMaxY = p.y;
        }
      });
      const radius = (s.size || 20) + 16;
      return { minX: minX - radius, maxX: maxX + radius, minY: minY - radius, maxY: strokeMaxY + radius };
    });

    // 4) 유효한 손글씨 스트로크 바닥 계산 (지우개 획 및 오작동 팜 터치 점 제외)
    // - 보이지 않는 투명/흰색 잉크 제외
    // - 본문과 동떨어진 팜 터치 노이즈 점 제외
    const validDrawStrokes = (normalizedLayers.strokes || []).filter((s) => {
      if (s.tool === 'eraser') return false;
      const c = (s.color || '').toLowerCase().trim();
      if (c === '#ffffff' || c === '#fff' || c === 'white' || c === 'transparent') return false;
      return Array.isArray(s.points) && s.points.length > 0;
    });

    const analyzedStrokes = validDrawStrokes.map((stroke) => {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, strokeMaxY = -Infinity;
      let pathLen = 0;
      let unErasedPoints = 0;

      for (let i = 0; i < stroke.points.length; i++) {
        const pt = stroke.points[i];
        if (typeof pt.x === 'number' && typeof pt.y === 'number' && !isNaN(pt.y)) {
          const isErased = eraserBoxes.some(
            (b) => pt.x >= b.minX && pt.x <= b.maxX && pt.y >= b.minY && pt.y <= b.maxY
          );
          if (!isErased) {
            unErasedPoints++;
            if (pt.x < minX) minX = pt.x;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.y > strokeMaxY) strokeMaxY = pt.y;
            if (i > 0) {
              const prev = stroke.points[i - 1];
              pathLen += Math.hypot(pt.x - prev.x, pt.y - prev.y);
            }
          }
        }
      }

      const isSubstantial = unErasedPoints >= 3 && (pathLen > 10 || (strokeMaxY - minY) > 6);
      return {
        stroke,
        unErasedPoints,
        pathLen,
        minY,
        strokeMaxY,
        isSubstantial,
      };
    }).filter((s) => s.unErasedPoints > 0 && isFinite(s.minY) && isFinite(s.strokeMaxY));

    // 유의미한 본문 컨텐츠(스티커, 실질적 필기 획)의 최대 바닥선 및 최상단 계산
    let coreMaxY = Math.max(nonTextMaxY, estTextMaxY);
    analyzedStrokes.forEach((s) => {
      if (s.isSubstantial) {
        hasNonTextContent = true;
        if (s.minY < nonTextMinY) nonTextMinY = s.minY;
        if (s.strokeMaxY > coreMaxY) coreMaxY = s.strokeMaxY;
        if (s.strokeMaxY > nonTextMaxY) nonTextMaxY = s.strokeMaxY;
      }
    });

    // 팜 터치 및 고립된 아웃라이어 스트로크 필터링:
    // 본문 컨텐츠(coreMaxY)와 50px 이상 동떨어져 있으면서 점 개수가 적거나 길이가 짧은 획은 팜 터치 노이즈로 간주
    analyzedStrokes.forEach((s) => {
      if (coreMaxY > 0) {
        if (s.minY > coreMaxY + 50 && (s.unErasedPoints <= 8 || s.pathLen < 25)) {
          return;
        }
        if (s.strokeMaxY <= coreMaxY + 45 || s.isSubstantial) {
          hasNonTextContent = true;
          if (s.minY < nonTextMinY) nonTextMinY = s.minY;
          if (s.strokeMaxY > nonTextMaxY) nonTextMaxY = s.strokeMaxY;
        }
      } else {
        hasNonTextContent = true;
        if (s.minY < nonTextMinY) nonTextMinY = s.minY;
        if (s.strokeMaxY > nonTextMaxY) nonTextMaxY = s.strokeMaxY;
      }
    });

    // 레거시 summary만 존재하는 경우도 본문 내용으로 인식
    const hasLegacySummary =
      (!normalizedLayers.textBlocks || normalizedLayers.textBlocks.length === 0) &&
      Boolean(diary?.summary && String(diary.summary).trim() && diary.summary !== '기록된 일기');
    if (hasLegacySummary) {
      hasTextContent = true;
      const summaryLines = Math.max(1, String(diary.summary).split('\n').length);
      const summaryBottom = 40 + summaryLines * 28;
      if (40 < estTextMinY) estTextMinY = 40;
      if (estTextMaxY < summaryBottom) estTextMaxY = summaryBottom;
    }

    const hasContent = hasTextContent || hasNonTextContent;
    // 실제 DOM 측정 결과가 있으면 추정치 대신 정확한 실측값을 사용하여 하단 빈 여백 완벽 제거
    const finalTextMinY = hasTextContent && measuredTextBounds ? measuredTextBounds.minY : estTextMinY;
    const finalTextMaxY = hasTextContent && measuredTextBounds ? measuredTextBounds.maxY : estTextMaxY;

    const minY = Math.min(nonTextMinY, finalTextMinY);
    const maxY = Math.max(nonTextMaxY, finalTextMaxY);

    if (!hasContent || maxY <= 0) {
      // 작성된 본문 내용이 없는 경우: 하단 본문 칸을 렌더링하지 않도록 hasBodyContent: false 반환
      return { canonicalContentHeight: 0, visibleCanonicalHeight: 0, contentOffsetY: 0, hasBodyContent: false };
    }

    // 위쪽 불필요한 빈 여백(최상단 컨텐츠 위 공간)을 트리밍하고 하단도 실제 마지막 줄에 딱 맞게 마감
    const safeMinY = isFinite(minY) ? Math.max(0, minY) : 0;
    const offsetY = Math.max(0, Math.floor(safeMinY - 2));
    const visibleH = Math.max(32, Math.ceil((maxY - offsetY) + 3));
    const fullH = Math.max(visibleH + offsetY, Math.ceil(maxY + 6));
    return {
      canonicalContentHeight: fullH,
      visibleCanonicalHeight: visibleH,
      contentOffsetY: offsetY,
      hasBodyContent: true,
    };
  }, [normalizedLayers, diary?.date, diary?.summary, measuredTextBounds]);

  // 실제 DOM에 렌더링된 텍스트 블록들의 정확한 높이 측정 (웹폰트 로딩 완료 시점 포함)
  useLayoutEffect(() => {
    if (!hasBodyContent) {
      setMeasuredTextBounds(null);
      return;
    }
    const measureTextBlocks = () => {
      const paperEl = innerPaperRef.current;
      if (!paperEl) return;
      const nodes = paperEl.querySelectorAll('[data-card-text-block="true"]');
      if (!nodes || nodes.length === 0) {
        setMeasuredTextBounds(null);
        return;
      }
      let minTop = Infinity;
      let maxBottom = 0;
      nodes.forEach((node) => {
        const h = node.offsetHeight;
        if (h <= 0) return;
        const top = node.offsetTop;
        const scale = Number(node.getAttribute('data-scale') || '1') || 1;
        const visualTop = top + (h - h * scale) / 2;
        const visualBottom = top + (h + h * scale) / 2;
        // 외부 p-1.5(6px) 패딩을 감안해 실제 글자 상단/하단에 밀착
        if (visualTop + 4 < minTop) minTop = visualTop + 4;
        if (visualBottom - 2 > maxBottom) maxBottom = visualBottom - 2;
      });
      if (isFinite(minTop) && maxBottom > 0) {
        const nextMin = Math.max(0, Math.floor(minTop));
        const nextMax = Math.ceil(maxBottom);
        setMeasuredTextBounds((prev) => {
          if (prev && Math.abs(prev.minY - nextMin) <= 1 && Math.abs(prev.maxY - nextMax) <= 1) {
            return prev;
          }
          return { minY: nextMin, maxY: nextMax };
        });
      }
    };

    measureTextBlocks();
    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) measureTextBlocks();
      });
    }
    const rafId = requestAnimationFrame(measureTextBlocks);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [hasBodyContent, normalizedLayers.textBlocks, diary?.summary]);

  const cardPaperRef = useRef(null);
  const [previewScale, setPreviewScale] = useState(0.85);

  useEffect(() => {
    if (!hasBodyContent) return;
    const el = cardPaperRef.current;
    if (!el) return;
    const updatePreviewScale = () => {
      const w = el.clientWidth;
      if (w > 0) {
        setPreviewScale(Math.min(2.5, Math.max(0.4, Number((w / CANONICAL_WIDTH).toFixed(3)))));
      }
    };
    updatePreviewScale();
    const ro = new ResizeObserver(updatePreviewScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasBodyContent]);

  // 터치 제스처
  const handleTouchStart = (e) => {
    // 주의: touchstart에서 e.stopPropagation()을 호출하면 부모 목록의 네이티브 세로 스크롤 제스처 초기화가 차단됨
    startXRef.current = e.touches[0].clientX;
    startYRef.current = e.touches[0].clientY;
    currentDeltaXRef.current = 0;
    isHorizontalRef.current = false;
    wasDraggingRef.current = false;
    setIsSwiping(false);
  };

  const handleTouchMove = (e) => {
    const deltaX = e.touches[0].clientX - startXRef.current;
    const deltaY = e.touches[0].clientY - startYRef.current;

    if (!isHorizontalRef.current) {
      if (Math.abs(deltaX) > 8 && Math.abs(deltaX) > Math.abs(deltaY) * 1.5) {
        isHorizontalRef.current = true;
        wasDraggingRef.current = true;
        setIsSwiping(true);
      } else if (Math.abs(deltaY) > 8) {
        return;
      }
    }

    if (isHorizontalRef.current) {
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      // 카드는 왼쪽(삭제)으로만 밀리며, -90px를 넘길 때 과도한 오버드래그 및 튕김 방지
      let clampedX = 0;
      if (deltaX < 0) {
        if (deltaX >= -90) {
          clampedX = deltaX;
        } else {
          clampedX = -90 + (deltaX + 90) * 0.15;
          clampedX = Math.max(-96, clampedX);
        }
      }
      currentDeltaXRef.current = clampedX;
      setTranslateX(clampedX);
    }
  };

  const handleTouchEnd = (e) => {
    if (!isHorizontalRef.current) return;
    e.stopPropagation();

    const deltaX = currentDeltaXRef.current;
    if (deltaX < -35) {
      setTranslateX(-90);
      onSwipeOpen();
      triggerHaptic('light');
    } else {
      setTranslateX(0);
      onSwipeClose();
    }
    setIsSwiping(false);
    isHorizontalRef.current = false;
    setTimeout(() => { wasDraggingRef.current = false; }, 180);
  };

  // 마우스 제스처
  const handleMouseDown = (e) => {
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    currentDeltaXRef.current = 0;
    isHorizontalRef.current = false;
    wasDraggingRef.current = false;
    setIsSwiping(false);

    const handleMouseMove = (moveEvent) => {
      const deltaX = moveEvent.clientX - startXRef.current;
      const deltaY = moveEvent.clientY - startYRef.current;

      if (!isHorizontalRef.current && Math.abs(deltaX) > 6) {
        isHorizontalRef.current = true;
        wasDraggingRef.current = true;
        setIsSwiping(true);
      }

      if (isHorizontalRef.current) {
        let clampedX = 0;
        if (deltaX < 0) {
          if (deltaX >= -90) {
            clampedX = deltaX;
          } else {
            clampedX = -90 + (deltaX + 90) * 0.15;
            clampedX = Math.max(-96, clampedX);
          }
        }
        currentDeltaXRef.current = clampedX;
        setTranslateX(clampedX);
      }
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);

      if (isHorizontalRef.current) {
        if (currentDeltaXRef.current < -35) {
          setTranslateX(-90);
          onSwipeOpen();
          triggerHaptic('light');
        } else {
          setTranslateX(0);
          onSwipeClose();
        }
        setIsSwiping(false);
        isHorizontalRef.current = false;
        setTimeout(() => { wasDraggingRef.current = false; }, 180);
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  return (
    <div 
      className={`diary-item diary-list-card-item ${mood ? 'item-has-sticker' : 'item-no-sticker'} ${isMoodImage ? 'item-sticker-type-image' : mood ? 'item-sticker-type-emoji' : 'item-sticker-type-none'} ${hasBodyContent ? 'item-has-content' : 'item-no-content'} ${isToday ? 'item-is-today' : ''} ${isSelected ? 'item-is-selected' : ''} relative transition-all duration-250 select-none ${
        isDeleting ? 'max-h-0 opacity-0 py-0 overflow-hidden' : ''
      }`}
    >
      {/* 날짜-날짜 사이 중간 구분 스트로크 (월 표시 바로 아래 첫 번째 일기에는 미표시, 좌우 margin 1.5rem, 투명도 0.7) */}
      {showTopDivider && (
        <div className="diary-list-item-divider mx-6 h-[1px] bg-[#222]/70" />
      )}

      <div className="relative overflow-x-hidden">
      {/* [뒷면 삭제 액션: 고정 후 직접 클릭 시에만 삭제] */}
      <div 
        className="diary-list-card-delete-action absolute inset-y-0 right-0 w-24 flex items-center justify-center cursor-pointer z-0 pr-2"
        onClick={(e) => {
          e.stopPropagation();
          setIsDeleting(true);
          setTimeout(() => {
            onDelete(diary.id);
            onSwipeClose();
          }, 200);
        }}
        title="일기 삭제"
      >
        <div className="flex flex-col items-center space-y-1 text-red-500 hover:text-red-600 transition-colors p-2 active:scale-95">
          <Trash2 size={22} strokeWidth={2.3} />
          <span className="text-[11px] font-bold tracking-tight">삭제</span>
        </div>
      </div>

      {/* [앞면: 일자 일기 영역 전체 슬라이딩 (라운드·외곽 보더 제거, 불투명 페이퍼 배경 유지)] */}
      <div
        style={{
          transform: `translateX(${translateX}px)`,
          transition: isSwiping ? 'none' : 'transform 0.22s cubic-bezier(0.25, 1, 0.5, 1)',
        }}
        className={`diary-list-card-inner relative z-[1] app-paper-bg cursor-pointer touch-pan-y ${
          hasBodyContent ? 'pt-4 px-6 pb-5 sm:pt-5 sm:px-6 sm:pb-6' : 'px-6 py-4 sm:py-5'
        }`}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onMouseDown={handleMouseDown}
        onClick={(e) => {
          if (wasDraggingRef.current) {
            wasDraggingRef.current = false;
            return;
          }
          if (isSwipeOpen || translateX !== 0) {
            setTranslateX(0);
            onSwipeClose();
            return;
          }
          onSelect(diary);
        }}
      >
        {/* 박스 상단 헤더: [15 SUN] ──────── [대표 스티커 5rem × 5rem] */}
        <div
          className={`diary-list-card-header flex justify-between relative z-10 ${
            hasBodyContent
              ? 'items-end pb-2.5 pt-2'
              : 'items-center min-h-[5rem]'
          }`}
        >
          <div className="diary-list-card-date-wrapper flex items-center">
            {isToday ? (
              <span className="diary-list-card-today-badge w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[#1e1e1e] text-white inline-flex items-center justify-center font-bold text-sm sm:text-base tracking-tight leading-none shadow-2xs shrink-0">
                {dayNum}
              </span>
            ) : (
              <span className="diary-list-card-day-number text-xl sm:text-2xl font-black text-black tracking-tight leading-none">
                {dayNum}
              </span>
            )}
            <span className="diary-list-card-day-name text-xl sm:text-2xl font-black text-black tracking-tight leading-none ml-2">
              {dayEn}
            </span>
          </div>
          {isMoodImage ? (
            <img
              src={mood}
              alt=""
              className={`diary-list-card-sticker-img w-[5rem] h-[5rem] object-contain select-none overflow-visible shrink-0 relative z-10 ${
                hasBodyContent ? '-mt-3 -mb-5' : ''
              }`}
            />
          ) : mood ? (
            <span
              className={`diary-list-card-sticker-emoji w-[5rem] h-[5rem] flex items-center justify-center text-5xl leading-none select-none filter drop-shadow-2xs shrink-0 relative z-10 ${
                hasBodyContent ? '-mt-3 -mb-5' : ''
              }`}
            >
              {mood}
            </span>
          ) : null}
        </div>

        {/* 박스 본문: 내용이 있을 때만 일·요일 아래 투명도 0.1 연한 구분선 및 속지 칸 표시 */}
        {hasBodyContent && (
        <div ref={cardPaperRef} className="diary-list-card-body relative z-0 w-full border-t border-black/10 pt-1.5 overflow-hidden flex justify-center">
          <div
            style={{
              width: `${CANONICAL_WIDTH * previewScale}px`,
              height: `${visibleCanonicalHeight * previewScale}px`,
            }}
            className="relative shrink-0 overflow-hidden"
          >
            <div
              ref={innerPaperRef}
              style={{
                width: `${CANONICAL_WIDTH}px`,
                height: `${canonicalContentHeight}px`,
                transform: `translateY(-${contentOffsetY * previewScale}px) scale(${previewScale})`,
                transformOrigin: 'top left',
              }}
              className={`absolute top-0 left-0 ${paperClass} overflow-hidden`}
            >
              {/* 생성 순서(layerOrder)별 드로잉 밴드 캔버스 */}
              {strokeBands.map((band) => (
                <StrokeBandCanvas
                  key={band.id}
                  band={band}
                  width={CANONICAL_WIDTH}
                  height={canonicalContentHeight}
                />
              ))}

              {/* 텍스트 블록 전체 (인스타그램 스토리 스타일 배지 및 정렬, 작성된 절대 위치 완벽 반영) */}
              {normalizedLayers.textBlocks?.map((block, idx) => {
                let bgClass = '';
                let textColor = block.color || '#111111';
                let customBgStyle = undefined;

                if (block.bgStyle === 'light') {
                  bgClass = 'bg-white/95 text-neutral-900 rounded-2xl shadow-sm px-3.5 py-1.5';
                } else if (block.bgStyle === 'dark') {
                  bgClass = 'bg-black/90 text-white rounded-2xl shadow-sm px-3.5 py-1.5';
                  textColor = '#ffffff';
                } else if (block.bgStyle === 'color') {
                  bgClass = 'text-white rounded-2xl shadow-sm px-3.5 py-1.5';
                  customBgStyle = { backgroundColor: block.color || '#111111' };
                  textColor = '#ffffff';
                }

                return (
                  <div
                    key={block.id || `tb-${idx}`}
                    data-card-text-block="true"
                    data-scale={block.scale || 1}
                    style={{
                      position: 'absolute',
                      left: typeof block.x === 'number' ? `${block.x}px` : '0px',
                      top: `${typeof block.y === 'number' ? block.y : 40}px`,
                      width: typeof block.width === 'number' ? `${block.width}px` : `${CANONICAL_WIDTH}px`,
                      maxWidth: '100%',
                      zIndex: typeof block.layerOrder === 'number' ? block.layerOrder : idx + 1,
                      transform: `rotate(${block.rotation || 0}deg) scale(${block.scale || 1})`,
                      transformOrigin: 'center center',
                      border: '1px solid transparent',
                      boxSizing: 'border-box',
                    }}
                    className="p-1.5 rounded-lg select-none pointer-events-none"
                  >
                    <div
                      style={{
                        fontFamily: block.fontFamily || "'Paperlogy', sans-serif",
                        fontWeight: block.fontWeight || (block.fontFamily && !block.fontFamily.includes('Paperlogy') ? 'normal' : 600),
                        fontSize: `${block.fontSize || 18}px`,
                        color: textColor,
                        textAlign: block.textAlign || 'left',
                        lineHeight: 1.5,
                        boxSizing: 'border-box',
                        whiteSpace: 'pre-wrap',
                        overflowWrap: 'break-word',
                        wordBreak: 'break-word',
                        letterSpacing: getFontLetterSpacing(block.fontFamily),
                        ...customBgStyle,
                      }}
                      className={`w-full ${bgClass}`}
                    >
                      {block.text}
                    </div>
                  </div>
                );
              })}

              {(!normalizedLayers.textBlocks || normalizedLayers.textBlocks.length === 0) &&
                diary.summary &&
                diary.summary !== '기록된 일기' && (
                  <div
                    data-card-text-block="true"
                    data-scale="1"
                    style={{
                      position: 'absolute',
                      left: '18px',
                      top: '40px',
                      fontFamily: "'Gaegu', cursive",
                      zIndex: 1,
                    }}
                    className="text-neutral-700 text-lg leading-relaxed relative w-[90%] whitespace-pre-wrap break-words"
                  >
                    {diary.summary}
                  </div>
                )}

              {/* 스티커 & 꾸미기 에셋 (작성 화면과 100% 동일한 절대 위치와 크기) */}
              {(normalizedLayers.stickers || []).filter(Boolean).map((sticker, idx) => {
                const isPhotoCard = sticker.isPhoto || sticker.type === 'photo';
                const photoCardLayout = isPhotoCard ? normalizePhotoLayout(sticker, 360) : null;
                const cardLeftX = isPhotoCard ? photoCardLayout.effectiveX : (sticker.x || 0);
                const cardTopY = isPhotoCard ? photoCardLayout.effectiveY : (sticker.y || 0);
                const cardScale = isPhotoCard ? photoCardLayout.effectiveScale : (sticker.scale || 1);
                return (
                <div
                  key={sticker.id || `st-${idx}`}
                  style={{
                    position: 'absolute',
                    left: `${cardLeftX}px`,
                    top: `${cardTopY}px`,
                    zIndex: typeof sticker.layerOrder === 'number' ? sticker.layerOrder : idx + 1,
                    transform: `rotate(${sticker.rotation || 0}deg) scale(${cardScale})`,
                    transformOrigin: 'center center',
                    transformBox: 'fill-box',
                  }}
                  className="select-none pointer-events-none p-0"
                >
                  {(() => {
                    const resolvedImg = resolveStickerImage(sticker);
                    const isPhotoItem = sticker.isPhoto || sticker.type === 'photo';
                    if (resolvedImg) {
                      if (isPhotoItem) {
                        return (
                          <PolaroidPhoto
                            src={resolvedImg}
                            caption={sticker.caption || ''}
                            captionFontFamily={sticker.captionFontFamily || "'Paperlogy', sans-serif"}
                            captionFontWeight={sticker.captionFontWeight}
                            captionFontSize={sticker.captionFontSize || 18}
                            captionAlign={sticker.captionAlign || 'right'}
                            filterPresetId={sticker.filterPresetId}
                            filterParams={sticker.filterParams}
                            outerWidthPx={POLAROID_OUTER_CANONICAL_W}
                            scaleRatio={1}
                            isViewMode={true}
                          />
                        );
                      }
                      return (
                        <img
                          src={resolvedImg}
                          alt=""
                          draggable={false}
                          style={{
                            imageRendering: '-webkit-optimize-contrast',
                          }}
                          className={
                            sticker.category === 'tape' || sticker.type === 'tape'
                              ? 'w-28 h-auto object-contain select-none block'
                              : 'w-14 h-auto max-h-14 object-contain select-none block'
                          }
                        />
                      );
                    }
                    if (sticker.type === 'tape' || sticker.category === 'tape') {
                      return (
                        <div
                          className="w-28 h-6 rounded shadow-xs relative overflow-hidden"
                          style={{
                            backgroundColor: sticker.color || '#fef08a',
                            backgroundImage:
                              sticker.pattern === 'dots'
                                ? 'radial-gradient(rgba(0,0,0,0.15) 1px, transparent 1px)'
                                : sticker.pattern === 'stripes'
                                ? 'repeating-linear-gradient(45deg, transparent, transparent 4px, rgba(0,0,0,0.08) 4px, rgba(0,0,0,0.08) 8px)'
                                : 'none',
                            backgroundSize: sticker.pattern === 'dots' ? '6px 6px' : 'auto',
                          }}
                        >
                          <div className="absolute left-0 top-0 bottom-0 w-1 bg-white/40" />
                          <div className="absolute right-0 top-0 bottom-0 w-1 bg-black/10" />
                        </div>
                      );
                    }
                    if (isEmojiSticker(sticker)) {
                      return (
                        <span className="text-3xl sm:text-4xl filter drop-shadow-xs block leading-none select-none">
                          {sticker.content || sticker.icon || ''}
                        </span>
                      );
                    }
                    // 이미지 스티커의 파일명/라벨(예: "moomi")이 화면에 텍스트로 노출되는 현상 완전 방지
                    return null;
                  })()}
                </div>
                );
              })}
            </div>
          </div>
        </div>
        )}
      </div>
      </div>
    </div>
  );
}

// 썸네일 그리드 셀 컴포넌트: 날짜(상단) + 스티커(하단) 상하 배치, 꾹 누르면 삭제 버튼 노출
function ThumbnailItem({
  diary,
  onSelect,
  onDelete,
  isSelected,
  isDeleteMode = false,
  onEnterDeleteMode,
  onExitDeleteMode,
}) {
  const [isDeleting, setIsDeleting] = useState(false);
  const longPressTimerRef = useRef(null);
  const longPressTriggeredRef = useRef(false);
  const pressStartRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    };
  }, []);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const startLongPress = (clientX, clientY) => {
    clearLongPressTimer();
    longPressTriggeredRef.current = false;
    pressStartRef.current = { x: clientX, y: clientY };
    longPressTimerRef.current = setTimeout(() => {
      longPressTriggeredRef.current = true;
      triggerHaptic('medium');
      onEnterDeleteMode?.();
    }, 450);
  };

  const checkLongPressMove = (clientX, clientY) => {
    if (!longPressTimerRef.current) return;
    const dx = Math.abs(clientX - pressStartRef.current.x);
    const dy = Math.abs(clientY - pressStartRef.current.y);
    if (dx > 8 || dy > 8) {
      clearLongPressTimer();
    }
  };
  const dateParts = diary?.date ? String(diary.date).split('-') : [];
  const year = dateParts[0] && !isNaN(parseInt(dateParts[0], 10)) ? parseInt(dateParts[0], 10) : 2026;
  const month = dateParts[1] && !isNaN(parseInt(dateParts[1], 10)) ? parseInt(dateParts[1], 10) - 1 : 10;
  const day = dateParts[2] && !isNaN(parseInt(dateParts[2], 10)) ? parseInt(dateParts[2], 10) : 17;

  const dateObj = new Date(year, month, day);
  const dayNum = String(isNaN(day) ? 17 : day).padStart(2, '0');
  const dayEn = DAY_NAMES_EN[isNaN(dateObj.getDay()) ? 0 : dateObj.getDay()] || 'WED';
  const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;
  const holiday = getKoreanHoliday(diary?.date);
  const isHolidayOrWeekend = isWeekend || !!holiday;
  const now = new Date();
  const localTodayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const isToday = diary?.date === localTodayStr;

  const rawMood = upgradePresetSvgUrl(diary?.thumbnailMood || diary?.weather || '');
  let stickerVal = '';
  let isStickerImage = false;

  if (typeof rawMood === 'string' || typeof rawMood === 'number') {
    stickerVal = upgradePresetSvgUrl(String(rawMood));
  } else if (rawMood && typeof rawMood === 'object') {
    const resolvedImg = resolveStickerImage(rawMood);
    if (resolvedImg) {
      stickerVal = upgradePresetSvgUrl(resolvedImg);
    } else if (rawMood.icon && typeof rawMood.icon === 'string' && rawMood.icon.length <= 4) {
      stickerVal = rawMood.icon;
    } else if (rawMood.content && typeof rawMood.content === 'string' && rawMood.content.length <= 4) {
      stickerVal = rawMood.content;
    }
  }

  isStickerImage =
    typeof stickerVal === 'string' &&
    (stickerVal.startsWith('data:') ||
      stickerVal.startsWith('http://') ||
      stickerVal.startsWith('https://') ||
      stickerVal.startsWith('/') ||
      stickerVal.startsWith('blob:'));

  const isShortEmojiOrSymbol =
    !isStickerImage &&
    typeof stickerVal === 'string' &&
    stickerVal.length > 0 &&
    stickerVal.length <= 4 &&
    !/^[a-zA-Z0-9_\-|\s]+$/.test(stickerVal);

  const hasSticker = isStickerImage || isShortEmojiOrSymbol;

  // 대표 스티커는 없고 첨부 사진이 있을 때: 원본 밝은 컬러 유지하며 사진 중앙 원형 크롭 표시
  const attachedPhotoSticker =
    !hasSticker && Array.isArray(diary?.stickers)
      ? diary.stickers.find((s) => s && (s.isPhoto || s.type === 'photo'))
      : null;
  const attachedPhotoUrl = attachedPhotoSticker ? resolveStickerImage(attachedPhotoSticker) : '';
  const hasFallbackPhoto = Boolean(attachedPhotoUrl);

  return (
    <div
      id={`diary-card-${diary.date}`}
      onTouchStart={(e) => {
        if (isDeleteMode) return;
        const t = e.touches?.[0];
        if (t) startLongPress(t.clientX, t.clientY);
      }}
      onTouchMove={(e) => {
        const t = e.touches?.[0];
        if (t) checkLongPressMove(t.clientX, t.clientY);
      }}
      onTouchEnd={clearLongPressTimer}
      onTouchCancel={clearLongPressTimer}
      onMouseDown={(e) => {
        if (e.button !== 0 || isDeleteMode) return;
        startLongPress(e.clientX, e.clientY);
      }}
      onMouseMove={(e) => checkLongPressMove(e.clientX, e.clientY)}
      onMouseUp={clearLongPressTimer}
      onMouseLeave={clearLongPressTimer}
      onContextMenu={(e) => {
        e.preventDefault();
      }}
      onClick={(e) => {
        if (longPressTriggeredRef.current) {
          longPressTriggeredRef.current = false;
          e.stopPropagation();
          return;
        }
        if (isDeleteMode) {
          e.stopPropagation();
          onExitDeleteMode?.();
          return;
        }
        onSelect(diary);
      }}
      className={`diary-item diary-thumbnail-item ${
        hasSticker || hasFallbackPhoto ? 'item-has-sticker' : 'item-no-sticker'
      } ${
        isStickerImage
          ? 'item-sticker-type-image'
          : isShortEmojiOrSymbol
          ? 'item-sticker-type-emoji'
          : hasFallbackPhoto
          ? 'item-sticker-type-photo'
          : 'item-sticker-type-dot'
      } ${isToday ? 'item-is-today' : ''} ${isDeleteMode ? 'item-is-delete-mode' : ''} ${
        isHolidayOrWeekend ? (holiday ? 'item-is-holiday' : 'item-is-weekend') : 'item-is-weekday'
      } relative bg-[rgba(255,255,255,0.5)] border border-[rgba(0,0,0,0.04)] hover:border-black/10 rounded-2xl pt-2.5 px-2.5 pb-4 sm:pt-3 sm:px-3 sm:pb-5 flex flex-col items-center justify-between cursor-pointer active:scale-95 transition-all w-full select-none ${
        isDeleting ? 'opacity-0 scale-90 pointer-events-none' : ''
      }`}
      title={`${diary.date} 일기 보기 (길게 눌러 삭제)`}
    >
      {/* 상단: 날짜 (오늘인 경우 달력과 동일하게 블랙 원형 배지 표기 + 요일 + 휴일명 슬롯 고정 높이) */}
      <div className="thumbnail-date-container flex flex-col items-center leading-none shrink-0">
        <div className="thumbnail-date-wrapper relative h-6 sm:h-7 inline-flex items-center justify-center">
          {isToday ? (
            <span className="thumbnail-today-badge w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-[#1e1e1e] text-white inline-flex items-center justify-center font-bold text-xs sm:text-[13px] leading-none shadow-2xs">
              {dayNum}
            </span>
          ) : (
            <span
              className={`thumbnail-date-number text-base sm:text-lg font-black tracking-tight leading-none ${
                isHolidayOrWeekend ? 'text-[#ff6b00]' : 'text-black'
              }`}
            >
              {dayNum}
            </span>
          )}
        </div>
        <span className="thumbnail-day-name text-[10px] sm:text-[11px] font-bold text-neutral-400 mt-0.5 tracking-wider">
          {dayEn}
        </span>
        {/* 휴일명 고정 슬롯 (공휴일 텍스트와 키 큰 스티커 사이 여유 간격 확보) */}
        <div className="thumbnail-holiday-slot h-3 sm:h-3.5 flex items-center justify-center mt-0.5 overflow-hidden">
          {holiday ? (
            <span className="thumbnail-holiday-name text-[8px] sm:text-[9px] font-semibold text-[#ff6b00] truncate max-w-full px-0.5 leading-none">
              {holiday.name}
            </span>
          ) : (
            <div className="thumbnail-holiday-empty h-3 sm:h-3.5" />
          )}
        </div>
      </div>

      {/* 하단: 날짜 옆 스티커 / 원형 사진(원본 밝은 컬러) / 없는 경우 점(dot) 표시 */}
      <div className={`thumbnail-sticker-slot ${hasSticker ? (isStickerImage ? 'slot-has-image' : 'slot-has-emoji') : hasFallbackPhoto ? 'slot-has-photo' : 'slot-has-dot'} w-full min-h-[52px] flex items-center justify-center mt-1.5 overflow-visible shrink-0`}>
        {hasSticker ? (
          isStickerImage ? (
            <img
              src={stickerVal}
              alt=""
              style={{ width: '90%', maxWidth: '50px', height: '50px', maxHeight: '50px' }}
              className="thumbnail-sticker-img w-[90%] max-w-[50px] h-[50px] max-h-[50px] object-contain select-none pointer-events-none"
            />
          ) : (
            <span className="thumbnail-sticker-emoji text-xl sm:text-2xl leading-none filter drop-shadow-2xs select-none">
              {stickerVal}
            </span>
          )
        ) : hasFallbackPhoto ? (
          <div className="thumbnail-sticker-photo-circle w-[48px] h-[48px] max-w-[90%] aspect-square rounded-full overflow-hidden border border-black/10 select-none pointer-events-none shrink-0 bg-white">
            <img
              src={attachedPhotoUrl}
              alt=""
              style={{ filter: 'none' }}
              className="thumbnail-sticker-photo-img w-full h-full object-cover object-center block select-none pointer-events-none"
            />
          </div>
        ) : (
          <span className="thumbnail-sticker-dot w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-[#84cc16] select-none block shadow-2xs" />
        )}
      </div>

      {/* 썸네일 롱프레스(꾹 누르기) 시 노출되는 삭제 오버레이 및 삭제 버튼 */}
      {isDeleteMode && (
        <div
          className="thumbnail-delete-overlay absolute inset-0 z-20 rounded-2xl bg-black/45 backdrop-blur-[1px] flex flex-col items-center justify-center gap-2 animate-fadeIn"
          onClick={(e) => {
            e.stopPropagation();
            onExitDeleteMode?.();
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              triggerHaptic('medium');
              setIsDeleting(true);
              setTimeout(() => {
                onDelete?.(diary.id);
                onExitDeleteMode?.();
              }, 160);
            }}
            className="thumbnail-delete-btn px-3 py-1.5 rounded-full bg-red-500 hover:bg-red-600 active:scale-95 text-white text-xs font-bold shadow-md flex items-center gap-1 transition cursor-pointer"
            title="일기 삭제"
          >
            <Trash2 size={13} strokeWidth={2.4} />
            <span>삭제</span>
          </button>
          <span className="text-[10px] font-medium text-white/85 select-none">취소하려면 터치</span>
        </div>
      )}
    </div>
  );
}

export default function ListView({ 
  diaries, 
  onSelectDiary, 
  onDeleteDiary, 
  onNewDiary, 
  selectedDiaryId, 
  selectedDate,
  calendarViewingDate,
  listScrollTrigger,
  isActive,
  savedScrollTop = 0,
  isReturningFromEditor = false,
  onSaveScrollTop,
  onRestoreScrollComplete,
  onOpenYearView,
  isThumbnailView = false,
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [openSwipeCardId, setOpenSwipeCardId] = useState(null);
  const [deleteTargetThumbnailId, setDeleteTargetThumbnailId] = useState(null);
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const [showScrollTopBtn, setShowScrollTopBtn] = useState(false);
  const listContainerRef = useRef(null);
  const isUserTouchingRef = useRef(false);
  const touchStartYRef = useRef(0);

  // 모바일 여부 및 iOS(아이폰/아이패드) 판별 헬퍼
  const isMobile = () => typeof window !== 'undefined' && window.innerWidth < 1024;
  const isIOSDevice =
    typeof navigator !== 'undefined' &&
    (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

  // 현재 스크롤 위치 (모바일: window.scrollY, 데스크톱: listContainerRef.scrollTop)
  const getScrollTop = () => {
    if (isMobile()) {
      return window.scrollY || document.documentElement.scrollTop || 0;
    }
    return listContainerRef.current?.scrollTop || 0;
  };

  // 통합 스크롤 이동 헬퍼
  const scrollToPos = (top, behavior = 'smooth') => {
    const targetTop = Math.max(0, top);
    if (isMobile()) {
      window.scrollTo({ top: targetTop, behavior });
    }
    if (listContainerRef.current) {
      listContainerRef.current.scrollTo({ top: targetTop, behavior });
    }
  };

  // 모바일에서 목록 뷰 활성화 시 body에 'is-list-view' 클래스를 부여하여 네이티브 Window 스크롤 활성화 (사파리 노치 탭 및 홈화면 PWA 지원)
  useEffect(() => {
    if (!isActive) return;
    document.documentElement.classList.add('is-list-view');
    document.body.classList.add('is-list-view');

    return () => {
      document.documentElement.classList.remove('is-list-view');
      document.body.classList.remove('is-list-view');
    };
  }, [isActive]);

  // 모바일 window 스크롤 감지 (플로팅 최상단 스크롤 버튼 노출 여부 관리)
  useEffect(() => {
    const handleWindowScroll = () => {
      if (!isActive) return;
      if (deleteTargetThumbnailId) {
        setDeleteTargetThumbnailId(null);
      }
      if (isMobile()) {
        const st = window.scrollY || document.documentElement.scrollTop || 0;
        setShowScrollTopBtn(st > 250);
      }
    };

    window.addEventListener('scroll', handleWindowScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleWindowScroll);
  }, [isActive, deleteTargetThumbnailId]);

  // 상단 상태바 또는 외부 이벤트 트리거 시 최상단으로 스크롤 이동
  useEffect(() => {
    const handleScrollToTopEvent = () => {
      if (!isActive) return;
      scrollToPos(0, 'smooth');
    };
    window.addEventListener('scroll-to-top', handleScrollToTopEvent);
    return () => window.removeEventListener('scroll-to-top', handleScrollToTopEvent);
  }, [isActive]);

  // 검색 필터링 & 최신 날짜순 정렬
  const filteredDiaries = [...diaries]
    .filter((d) => {
      const textContent = d.textBlocks?.map((t) => t.text).join(' ') || '';
      const titleMatch = (d.title || '').toLowerCase().includes(searchTerm.toLowerCase());
      const textMatch = textContent.toLowerCase().includes(searchTerm.toLowerCase());
      const dateMatch = (d.date || '').includes(searchTerm);
      return titleMatch || textMatch || dateMatch;
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  // 월별 그룹화 (예: '2026-12', '2026-11' 등)
  const groupedByMonth = {};
  filteredDiaries.forEach((diary) => {
    if (!diary) return;
    const parts = diary.date ? String(diary.date).split('-') : [];
    const safeYear = parts[0] && !isNaN(parseInt(parts[0], 10)) ? parseInt(parts[0], 10) : 2026;
    const safeMonth = parts[1] && !isNaN(parseInt(parts[1], 10)) ? parseInt(parts[1], 10) : 11;
    const key = `${safeYear}-${String(safeMonth).padStart(2, '0')}`;
    if (!groupedByMonth[key]) {
      groupedByMonth[key] = {
        year: safeYear,
        month: safeMonth,
        items: []
      };
    }
    groupedByMonth[key].items.push(diary);
  });

  const monthKeys = Object.keys(groupedByMonth).sort((a, b) => b.localeCompare(a));

  // 스크롤 복원 진행 중 플래그 (월 자동 스크롤과 충돌 방지)
  const isRestoringScrollRef = useRef(false);

  // 스크롤 위치 관리:
  // 1) 다이어리 작성/확인 후 목록으로 복귀 시: 직전 스크롤 위치를 그대로 복원
  useEffect(() => {
    if (!isActive || !isReturningFromEditor) return;

    isRestoringScrollRef.current = true;
    const restorePos = typeof savedScrollTop === 'number' ? savedScrollTop : 0;

    scrollToPos(restorePos, 'instant');

    // 모바일 렌더링 타이밍 보장을 위해 rAF 및 지연 재적용
    const rafId = requestAnimationFrame(() => {
      scrollToPos(restorePos, 'instant');
    });

    const timer = setTimeout(() => {
      scrollToPos(restorePos, 'instant');
      onRestoreScrollComplete?.();
      setTimeout(() => {
        isRestoringScrollRef.current = false;
      }, 100);
    }, 60);

    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(timer);
    };
  }, [isActive, isReturningFromEditor, savedScrollTop, onRestoreScrollComplete]);

  // 모바일 상단 스티키 헤더(.app-main-header: 타이틀 + 3탭) 높이 계산 헬퍼 (PC에서는 컨테이너 바깥에 있으므로 0)
  const getStickyHeaderOffset = () => {
    if (!isMobile()) return 0;
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--app-header-height');
    const parsed = parseFloat(raw);
    if (!isNaN(parsed) && parsed > 0) return parsed;
    const headerEl = document.querySelector('.app-main-header');
    return headerEl ? Math.round(headerEl.getBoundingClientRect().height) : 0;
  };

  // 컨테이너 내부의 임의 요소(중첩 relative 부모 포함)의 정확한 스크롤 Top 계산 헬퍼
  const getElementScrollTopInContainer = (el, container) => {
    if (!el) return 0;
    if (isMobile()) {
      const elRect = el.getBoundingClientRect();
      const currentY = window.scrollY || document.documentElement.scrollTop || 0;
      return elRect.top + currentY;
    }
    if (!container) return 0;
    const elRect = el.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    return elRect.top - containerRect.top + container.scrollTop;
  };

  // 특정 월로 스크롤 이동 헬퍼 (목록 최상위 월이면 검색·타이틀이 온전히 보이는 최상단(0)으로 이동)
  const scrollToMonthKey = (targetKey, targetYear, targetMonth, { behavior = 'smooth', allowTopZero = false } = {}) => {
    let resolvedKey = targetKey;
    let targetGroupEl = document.getElementById(`month-group-${targetKey}`);
    if (!targetGroupEl) {
      // 선택한 달의 일기가 없는 경우: 선택한 달과 가장 가까운 달 중 일기가 있는 달의 목록으로 이동
      const availableKeys = Object.keys(groupedByMonth);
      if (availableKeys.length > 0) {
        let closestKey = availableKeys[0];
        let minDiff = Infinity;
        const targetTotal = targetYear * 12 + targetMonth;
        availableKeys.forEach((k) => {
          const [ky, km] = k.split('-').map(Number);
          const diff = Math.abs((ky * 12 + km) - targetTotal);
          if (diff < minDiff) {
            minDiff = diff;
            closestKey = k;
          }
        });
        resolvedKey = closestKey;
        targetGroupEl = document.getElementById(`month-group-${closestKey}`);
      }
    }

    // 보고 있던 달이 목록의 최상위(가장 최신) 달과 동일하면 자동 스크롤로 검색/타이틀을 가리지 않고 최상단(0) 유지
    if (allowTopZero && monthKeys.length > 0 && resolvedKey === monthKeys[0]) {
      scrollToPos(0, behavior);
      return;
    }

    if (!targetGroupEl) return;

    // 이후 월(.is-subsequent-month)의 상단 여유 패딩(pt-8)을 건너뛰고 실제 월 헤더가 바로 보이도록 정렬
    const monthHeaderEl = targetGroupEl.querySelector('.diary-list-month-header') || targetGroupEl;
    const topPos = getElementScrollTopInContainer(monthHeaderEl, listContainerRef.current);
    const stickyOffset = getStickyHeaderOffset();
    scrollToPos(Math.max(0, Math.round(topPos - stickyOffset)), behavior);
  };

  // 오늘 날짜로 부드럽게 스크롤 이동 (오늘 일기가 있으면 해당 카드로, 없으면 이번 달 그룹으로)
  const scrollToToday = () => {
    const now = new Date();
    const todayDateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const todayMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const stickyOffset = getStickyHeaderOffset();

    // 1) 오늘 날짜의 일기 카드가 있는 경우 해당 카드로 직접 스크롤 (상단 스티키 헤더 + 월 헤더 높이 보정)
    const todayCardEl = document.getElementById(`diary-card-${todayDateStr}`);
    if (todayCardEl) {
      const cardTop = getElementScrollTopInContainer(todayCardEl, listContainerRef.current);
      const monthGroupEl = document.getElementById(`month-group-${todayMonthKey}`);
      const monthHeaderH = monthGroupEl?.querySelector('.diary-list-month-header')?.getBoundingClientRect()?.height || 76;
      scrollToPos(Math.max(0, Math.round(cardTop - stickyOffset - monthHeaderH)), 'smooth');
      return;
    }

    // 2) 오늘 일기가 없으면 이번 달 헤더로 스크롤
    const todayMonthEl = document.getElementById(`month-group-${todayMonthKey}`);
    if (todayMonthEl) {
      scrollToMonthKey(todayMonthKey, now.getFullYear(), now.getMonth() + 1);
      return;
    }

    // 3) 이번 달 작성된 일기도 없는 경우 가장 가까운 달로 스크롤
    scrollToMonthKey(todayMonthKey, now.getFullYear(), now.getMonth() + 1);
  };

  // 2) 연력에서 월 선택 시, 일기에서 복귀 시, 또는 오늘 버튼 클릭 시 명시적 스크롤 트리거 처리
  const lastScrolledTargetRef = useRef(null);

  useEffect(() => {
    if (!isActive || !listScrollTrigger) return;

    // 명시적인 사용자 스크롤 요청이므로 복원 플래그 해제 및 즉각 스크롤
    isRestoringScrollRef.current = false;
    lastScrolledTargetRef.current = null;

    const timer = setTimeout(() => {
      const stickyOffset = getStickyHeaderOffset();
      if (listScrollTrigger.type === 'top') {
        scrollToPos(0, 'smooth');
      } else if (listScrollTrigger.type === 'today') {
        scrollToToday();
      } else if (listScrollTrigger.type === 'diary') {
        const { dateStr, year, monthIdx } = listScrollTrigger;
        const targetCardEl = document.getElementById(`diary-card-${dateStr}`);
        if (targetCardEl) {
          const targetMonthKey = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
          const monthHeaderH = document.getElementById(`month-group-${targetMonthKey}`)?.querySelector('.diary-list-month-header')?.getBoundingClientRect()?.height || 76;
          const cardTop = getElementScrollTopInContainer(targetCardEl, listContainerRef.current);
          scrollToPos(Math.max(0, Math.round(cardTop - stickyOffset - monthHeaderH)), 'smooth');
        } else {
          const targetMonth = monthIdx + 1;
          const targetKey = `${year}-${String(targetMonth).padStart(2, '0')}`;
          scrollToMonthKey(targetKey, year, targetMonth);
        }
      } else if (listScrollTrigger.type === 'month') {
        const { year, monthIdx } = listScrollTrigger;
        const targetMonth = monthIdx + 1;
        const targetKey = `${year}-${String(targetMonth).padStart(2, '0')}`;
        lastScrolledTargetRef.current = targetKey;
        scrollToMonthKey(targetKey, year, targetMonth);
      }
    }, 60);

    return () => clearTimeout(timer);
  }, [isActive, listScrollTrigger]);

  // 3) 달력 -> 목록 탭 전환 시 보고 있던 달(calendarViewingDate)의 위치로 PC·모바일 동일하게 정확히 스크롤
  useEffect(() => {
    if (!isActive) {
      lastScrolledTargetRef.current = null;
      return;
    }

    // 에디터에서 복귀하는 중이거나 명시적 스크롤 트리거가 있을 때는 탭 전환 월 자동 스크롤 생략
    if (isReturningFromEditor || isRestoringScrollRef.current || listScrollTrigger) {
      return;
    }

    const targetDate = calendarViewingDate || new Date();
    const targetYear = targetDate.getFullYear();
    const targetMonth = targetDate.getMonth() + 1;
    const targetKey = `${targetYear}-${String(targetMonth).padStart(2, '0')}`;

    // 이미 이 월로 최종 스크롤을 완료한 상태라면 중복 실행하지 않음
    if (lastScrolledTargetRef.current === targetKey) return;

    let userInteracted = false;
    const markUserInteracted = () => { userInteracted = true; };
    const scrollContainer = listContainerRef.current;
    window.addEventListener('wheel', markUserInteracted, { passive: true, once: true });
    window.addEventListener('touchstart', markUserInteracted, { passive: true, once: true });
    scrollContainer?.addEventListener('wheel', markUserInteracted, { passive: true, once: true });

    // 초기 마운트 시 개별 카드 높이 측정(ResizeObserver) 완료 타이밍을 감안해 다단계 정밀 위치 보정
    // (React StrictMode 이중 마운트 시 1차 cleanup에서 취소되더라도 2차 마운트가 정상 실행되도록
    //  실제 최종 정렬 완료 시점에만 lastScrolledTargetRef를 기록)
    const alignMonth = (isFinal = false) => {
      if (userInteracted || isReturningFromEditor || isRestoringScrollRef.current) return;
      scrollToMonthKey(targetKey, targetYear, targetMonth, { behavior: 'auto', allowTopZero: true });
      if (isFinal) {
        lastScrolledTargetRef.current = targetKey;
      }
    };

    const rafId = requestAnimationFrame(() => alignMonth(false));
    const t1 = setTimeout(() => alignMonth(false), 90);
    const t2 = setTimeout(() => alignMonth(true), 240);

    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener('wheel', markUserInteracted);
      window.removeEventListener('touchstart', markUserInteracted);
      scrollContainer?.removeEventListener('wheel', markUserInteracted);
    };
  }, [isActive, calendarViewingDate, isReturningFromEditor, listScrollTrigger]);

  // 다이어리 카드 클릭 시 현재 리스트의 스크롤 위치를 저장한 뒤 에디터로 진입
  const handleSelectCard = (diary) => {
    onSaveScrollTop?.(getScrollTop());
    onSelectDiary(diary);
  };

  // 검색 옆 [오늘] 버튼 클릭 시 오늘 위치로 스크롤 이동
  const handleGoToTodayMonth = () => {
    scrollToToday();
  };

  return (
    <div 
      ref={listContainerRef}
      onTouchStart={(e) => {
        isUserTouchingRef.current = true;
        if (e.touches && e.touches[0]) {
          touchStartYRef.current = e.touches[0].clientY;
        }
      }}
      onTouchMove={(e) => {
        // 검색창이 포커스된 상태에서 위/아래로 10px 이상 스와이프하면 키보드를 즉시 닫음
        if (e.touches && e.touches[0]) {
          const deltaY = Math.abs(e.touches[0].clientY - touchStartYRef.current);
          if (deltaY > 10) {
            if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
              document.activeElement.blur();
            }
          }
        }
      }}
      onTouchEnd={() => {
        isUserTouchingRef.current = false;
      }}
      onTouchCancel={() => {
        isUserTouchingRef.current = false;
      }}
      onClick={(e) => {
        if (deleteTargetThumbnailId && !e.target.closest('.diary-thumbnail-item')) {
          setDeleteTargetThumbnailId(null);
        }
        // 검색창 및 버튼 외의 빈 배경 터치/클릭 시 키보드를 깔끔하게 내림
        if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'BUTTON' && !e.target.closest('button')) {
          if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
            document.activeElement.blur();
          }
        }
      }}
      onScroll={(e) => {
        // 스크롤 시 열려 있는 스와이프 삭제 카드 / 썸네일 삭제 모드가 있으면 제자리로 복귀
        if (openSwipeCardId) {
          setOpenSwipeCardId(null);
        }
        if (deleteTargetThumbnailId) {
          setDeleteTargetThumbnailId(null);
        }
        // 사용자가 터치로 직접 스크롤을 30px 이상 의미있게 내렸을 때 키보드 내림 처리
        const currentScroll = e.currentTarget.scrollTop;
        if (isUserTouchingRef.current && currentScroll > 30) {
          if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
            document.activeElement.blur();
          }
        }
        // 갤럭시/원핸드용 플로팅 최상단 스크롤 버튼 표시 여부 갱신 (스크롤 250px 이상 시 노출)
        setShowScrollTopBtn(currentScroll > 250);
      }}
      style={{
        WebkitOverflowScrolling: 'touch',
        overscrollBehaviorY: 'auto',
      }}
      className={`diary-list-view flex flex-col h-auto lg:h-full bg-transparent px-4 pb-28 no-scrollbar relative ${
        filteredDiaries.length === 0 ? 'overflow-y-hidden' : 'overflow-visible lg:overflow-y-auto'
      }`}
    >
      
      {/* 1. 상단 둥근 알약형 검색창 */}
      <div className="diary-list-search-bar py-2.5 shrink-0">
        <div className="diary-list-search-inner relative">
          <Search className="diary-list-search-icon absolute left-4 top-1/2 transform -translate-y-1/2 text-neutral-400" size={17} />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="기억하고 싶은 순간, 단어, 날짜 검색..."
            className="diary-list-search-input w-full pl-11 pr-11 py-2.5 bg-white border-0 rounded-full text-xs sm:text-sm text-neutral-800 placeholder-neutral-400/80 focus:outline-hidden focus:ring-1 focus:ring-black/20 shadow-2xs transition"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              className="diary-list-search-clear-btn absolute right-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-neutral-200/80 text-neutral-600 hover:bg-neutral-300 active:scale-95 transition flex items-center justify-center cursor-pointer"
              title="검색어 지우기"
            >
              <X size={13} strokeWidth={2.5} />
            </button>
          )}
        </div>
      </div>

      {/* 2. 월별 그룹 일기 카드 피드 (검색결과 없거나 일기 없을 때: 낙엽 이미지 및 테두리 박스 없이 미니멀 플랫 디자인) */}
      {filteredDiaries.length === 0 ? (
        searchTerm.trim() ? (
          <div className="diary-list-empty-state empty-search-result flex flex-col items-center justify-center py-20 text-center my-auto select-none">
            <p className="text-sm font-semibold text-neutral-700">검색 결과가 없어요</p>
            <p className="text-xs text-neutral-400 mt-1.5">다른 검색어로 다시 시도해보세요.</p>
          </div>
        ) : (
          <div className="diary-list-empty-state empty-no-diaries flex flex-col items-center justify-center py-20 text-center my-auto select-none">
            <p className="text-sm font-semibold text-neutral-700">기록된 일기가 없어요</p>
            <p className="text-xs text-neutral-400 mt-1.5">오늘 있었던 작은 순간을 기록해보세요.</p>
            <button
              onClick={onNewDiary}
              className="mt-5 px-4 py-2 bg-black text-white rounded-xl text-xs font-medium hover:bg-neutral-800 active:scale-95 transition cursor-pointer"
            >
              첫 일기 작성하기
            </button>
          </div>
        )
      ) : (
        <div className="diary-list-feed pt-1 pb-10 space-y-6">
          {monthKeys.map((key, monthIdx) => {
            const group = groupedByMonth[key];
            const monthName = MONTH_NAMES_EN[Math.max(0, Math.min(11, (group.month || 1) - 1))] || 'November';
            const isFirstMonth = monthIdx === 0;

            return (
              <div
                key={key}
                id={`month-group-${key}`}
                className={`diary-list-month-group ${
                  isFirstMonth ? 'is-first-month' : 'is-subsequent-month pt-8 sm:pt-10'
                } relative`}
              >
                {/* 8. 목록 월, 년도 영문 표기 sticky: 모바일은 상단 스티키 헤더 바로 아래(--app-header-height), PC는 스크롤 영역 최상단(lg:top-0) 고정 */}
                <div className="diary-list-month-header sticky top-[var(--app-header-height,0px)] lg:top-0 z-30 app-paper-bg pt-3.5 pb-0 -mx-4 px-6">
                  <div className="diary-list-month-header-inner flex items-end justify-between">
                    <div className="diary-list-month-number text-5xl sm:text-6xl font-black text-black leading-none tracking-tight select-none">
                      {group.month}
                    </div>

                    {/* 달력과 동일하게 2026 영문표기 클릭 시, 연력 보이도록 수정 */}
                    <button
                      type="button"
                      onClick={() => onOpenYearView?.(group.year)}
                      className="diary-list-year-month-btn text-right pb-1 group cursor-pointer hover:opacity-75 transition-opacity select-none focus:outline-none"
                      title={`${group.year}년 연력(전체 달력) 보기`}
                    >
                      <div className="diary-list-year-text text-sm font-bold text-black leading-tight group-hover:underline">
                        {group.year}
                      </div>
                      <div className="diary-list-month-name text-xs sm:text-sm font-bold text-black leading-tight group-hover:underline">
                        {monthName}
                      </div>
                    </button>
                  </div>

                  {/* 월 하단 #222 2px 밑줄 (좌우 마진값 컨텐츠와 동일) */}
                  <div className="diary-list-month-bottom-line w-full h-[2px] bg-[#222] mt-2.5" />
                </div>

                {/* 해당 월의 일기 목록 (썸네일 격자 보기 or 일반 카드 리스트) */}
                {isThumbnailView ? (
                  <div className="diary-thumbnail-grid grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5 sm:gap-3.5 px-2 pt-3.5">
                    {group.items.map((diary) => (
                      <ThumbnailItem
                        key={diary.id}
                        diary={diary}
                        isSelected={selectedDiaryId === diary.id || (selectedDate && selectedDate === diary.date)}
                        onSelect={handleSelectCard}
                        onDelete={onDeleteDiary}
                        isDeleteMode={deleteTargetThumbnailId === diary.id}
                        onEnterDeleteMode={() => setDeleteTargetThumbnailId(diary.id)}
                        onExitDeleteMode={() => setDeleteTargetThumbnailId(null)}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="diary-list-items">
                    {group.items.map((diary, itemIdx) => (
                      <div key={diary.id} id={`diary-card-${diary.date}`} className="diary-list-item-wrapper">
                        <DiaryCard
                          diary={diary}
                          isSelected={selectedDiaryId === diary.id || (selectedDate && selectedDate === diary.date)}
                          onSelect={handleSelectCard}
                          onDelete={onDeleteDiary}
                          isSwipeOpen={openSwipeCardId === diary.id}
                          onSwipeOpen={() => setOpenSwipeCardId(diary.id)}
                          onSwipeClose={() => setOpenSwipeCardId(null)}
                          showTopDivider={itemIdx > 0}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          <div className="diary-list-footer-hint text-center text-[11px] text-neutral-400 font-medium pt-2 select-none">
            {isThumbnailView ? '썸네일을 꾹 누르면 삭제할 수 있어요' : '← 일기를 좌측으로 슬라이딩하면 삭제할 수 있어요'}
          </div>
        </div>
      )}

      {/* 2.5. 갤럭시 / 안드로이드 전용 플로팅 최상단 스크롤 버튼 (iOS는 상태바 탭 기본 지원·PC 2분할에서는 숨김) */}
      {!isIOSDevice && (
        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            scrollToPos(0, 'smooth');
          }}
          className={`floating-scroll-to-top-btn fixed right-[32px] bottom-24 z-40 w-10 h-10 rounded-full bg-white/85 backdrop-blur-xs text-neutral-700 border border-black/10 shadow-sm flex lg:hidden items-center justify-center hover:bg-white active:scale-95 transition-all duration-300 cursor-pointer select-none ${
            showScrollTopBtn ? 'opacity-100 translate-y-0 pointer-events-auto' : 'opacity-0 translate-y-3 pointer-events-none'
          }`}
          title="맨 위로 스크롤"
          aria-label="맨 위로 이동"
        >
          <ArrowUp size={18} strokeWidth={2.4} />
        </button>
      )}

      {/* 3. 우측 하단 플로팅 새 일기 작성 버튼 (+) — 모바일 전용 (PC 2분할에서는 숨김) */}
      <button
        type="button"
        onClick={() => {
          triggerHaptic('light');
          const now = new Date();
          const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
          const hasTodayDiary = (diaries || []).some((d) => d?.date === todayStr);
          if (hasTodayDiary) {
            setIsDatePickerOpen(true);
          } else {
            onNewDiary(todayStr);
          }
        }}
        className="floating-new-diary-btn fixed right-6 bottom-8 z-40 w-14 h-14 rounded-full bg-black text-white shadow-2xl flex lg:hidden items-center justify-center hover:bg-neutral-800 active:scale-95 transition-all cursor-pointer select-none"
        title="새 일기 작성 (날짜 선택)"
      >
        <Plus size={28} strokeWidth={2.6} />
      </button>

      <DatePickerModal
        isOpen={isDatePickerOpen}
        onClose={() => setIsDatePickerOpen(false)}
        onSelectDate={(targetDate) => {
          onNewDiary(targetDate);
        }}
        existingDates={diaries.map((d) => d.date)}
        title="새 일기 작성할 날짜 선택"
      />
    </div>
  );
}
