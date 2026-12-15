import React, { useState, useRef, useEffect, useCallback } from 'react';
import { flushSync } from 'react-dom';
import { getFontLetterSpacing } from '../constants';
import {
  getPolaroidFilterLibrary,
  subscribePolaroidFilterLibrary,
  resolvePolaroidFilterParams,
  getCachedFilteredPolaroidUrl,
  renderPolaroidFilteredDataUrl,
} from '../utils/polaroidFilterEngine';

export const POLAROID_OUTER_CANONICAL_W = 360; // 캔버스 가로(360)에 100% 꽉 차도록 설정 (좌우 마진 0)
export const POLAROID_OUTER_CANONICAL_H = 422;
export const POLAROID_CENTERED_CANONICAL_X = 0; // 좌우 마진 없음

/**
 * 구버전(168~184px / 342px 기준)으로 저장된 폴라로이드 사진을 포함해
 * 모든 사진의 실제 표시 배율/X좌표가 캔버스 가로 100%(360px)에 딱 맞게 표시되도록 정규화
 */
export function normalizePhotoLayout(sticker, canonicalWidth = 360) {
  const rawScale = typeof sticker?.scale === 'number' && sticker.scale > 0 ? sticker.scale : 1;
  const storedWidth = typeof sticker?.width === 'number' && sticker.width > 0 ? sticker.width : 0;

  let effectiveScale = rawScale;
  if (storedWidth > 0 && storedWidth < 300) {
    const prevVisualW = storedWidth * rawScale;
    effectiveScale = Math.min(1, Math.max(0.35, Number((prevVisualW / POLAROID_OUTER_CANONICAL_W).toFixed(3))));
  } else if (rawScale > 1) {
    effectiveScale = 1;
  }

  const renderedW = POLAROID_OUTER_CANONICAL_W * effectiveScale;
  const renderedH = POLAROID_OUTER_CANONICAL_H * effectiveScale;
  const halfShrinkX = (POLAROID_OUTER_CANONICAL_W * (1 - effectiveScale)) / 2;
  const halfShrinkY = (POLAROID_OUTER_CANONICAL_H * (1 - effectiveScale)) / 2;
  const minLeft = -halfShrinkX;
  const maxLeft = canonicalWidth - POLAROID_OUTER_CANONICAL_W + halfShrinkX;
  // 날짜 하단 블랙라인 바로 아래(8px)까지 올라갈 수 있도록 허용 (상단 X/회전 핸들 잘림 방지)
  const minTop = -halfShrinkY + 8;

  let effectiveX = typeof sticker?.x === 'number' ? sticker.x : POLAROID_CENTERED_CANONICAL_X;
  if (effectiveScale === 1) {
    // 기본 배율(1)에서는 좌우 여백 없이 캔버스에 100% 꽉 채움
    effectiveX = 0;
  } else if (storedWidth > 0 && storedWidth < 300) {
    effectiveX = 0;
  } else {
    effectiveX = Math.max(minLeft, Math.min(effectiveX, maxLeft));
  }

  const rawY = typeof sticker?.y === 'number' ? sticker.y : 16;
  const effectiveY = Math.max(minTop, rawY);
  const visualTop = effectiveY + halfShrinkY;
  const visualBottom = visualTop + renderedH;
  const visualLeft = effectiveX + halfShrinkX;
  const visualRight = visualLeft + renderedW;

  return {
    effectiveScale,
    effectiveX,
    effectiveY,
    renderedW,
    renderedH,
    halfShrinkX,
    halfShrinkY,
    minLeft,
    maxLeft,
    minTop,
    visualLeft,
    visualRight,
    visualTop,
    visualBottom,
  };
}

// 캔버스 텍스트 픽셀 폭 측정기 (한글/영문/이모지/웹폰트 및 쑥쑥체 자간 0.5px 포함 정밀 측정)
let cachedMeasureCtx = null;
function measureTextWidthPx(text, fontWeight, fontSizePx, fontFamily) {
  if (!text) return 0;
  const charCount = Array.from(text).length;
  const isSsukssuk = typeof fontFamily === 'string' && fontFamily.includes('Cafe24Ssukssuk');
  const extraSpacingPx = isSsukssuk && charCount > 1 ? (charCount - 1) * 0.5 : 0;
  if (typeof document === 'undefined') return charCount * fontSizePx * 0.65 + extraSpacingPx;
  if (!cachedMeasureCtx) {
    const canvas = document.createElement('canvas');
    cachedMeasureCtx = canvas.getContext('2d');
  }
  if (!cachedMeasureCtx) return charCount * fontSizePx * 0.65 + extraSpacingPx;
  cachedMeasureCtx.font = `${fontWeight || 'normal'} ${fontSizePx}px ${fontFamily || 'sans-serif'}`;
  return cachedMeasureCtx.measureText(text).width + extraSpacingPx;
}

function fitTextToMaxWidth(text, fontWeight, fontSizePx, fontFamily, maxWidthPx) {
  if (!text) return '';
  if (measureTextWidthPx(text, fontWeight, fontSizePx, fontFamily) <= maxWidthPx) {
    return text;
  }
  const chars = Array.from(text);
  let fitted = '';
  for (const ch of chars) {
    const candidate = fitted + ch;
    if (measureTextWidthPx(candidate, fontWeight, fontSizePx, fontFamily) > maxWidthPx) {
      break;
    }
    fitted = candidate;
  }
  return fitted;
}

/**
 * 폴라로이드 사진 프레임 컴포넌트 (v2.0)
 * - 캔버스 가로 100%(기준 360px, 좌우 마진 0), 배경 #FEFEFE, 1px rgba(0,0,0,0.1) 테두리, 라운딩 없음
 * - HTML5 Canvas 픽셀 필터 엔진(POLAROID_APPLIED_FILTER_PARAMS)으로 튜닝된 빈티지 필름 색감 자동 적용
 * - 하단 여백: 최초 '텍스트 입력 하세요' 안내, 기본 우측정렬, 가로 폭 기준 글자수 제한
 */
export default function PolaroidPhoto({
  src,
  caption = '',
  captionFontFamily = "'Paperlogy', sans-serif",
  captionFontWeight,
  captionFontSize = 18,
  captionAlign = 'right',
  filterPresetId,
  filterParams,
  outerWidthPx = POLAROID_OUTER_CANONICAL_W,
  scaleRatio = 1,
  alt = '일기 폴라로이드 사진',
  isViewMode = false,
  editable = false,
  onSelectPhoto,
  onChangeCaption,
  onCaptionEditStart,
  onCaptionEditEnd,
  onLoad,
}) {
  const safeScale = scaleRatio > 0 ? scaleRatio : 1;
  const sidePad = Math.max(8, Math.round(14 * safeScale));
  // border-box(좌우 1px 보더 총 2px)를 고려해 내부 정사각형 사진 창이 좌우 정확히 대칭되도록 계산
  const innerWidthPx = Math.max(80, Math.round(outerWidthPx) - sidePad * 2 - 2);
  const chinHeight = Math.max(44, Math.round(76 * safeScale));
  const chinTopPad = Math.max(6, Math.round(12 * safeScale));
  const scaledFontSize = Math.max(10, Math.round((captionFontSize || 18) * safeScale));
  const resolvedFontWeight =
    captionFontWeight ||
    (captionFontFamily && !captionFontFamily.includes('Paperlogy') ? 'normal' : 600);
  const resolvedAlign = captionAlign || 'right';
  const resolvedLetterSpacing = getFontLetterSpacing(captionFontFamily);
  const maxCaptionWidthPx = Math.max(40, innerWidthPx - 6);

  const hasCaptionText = Boolean(caption && caption.trim().length > 0);

  // 실시간 전역 폴라로이드 필터 프리셋 라이브러리 구독 (어드민 튜닝 화면에서 즉시 적용 시 실시간 반영)
  const [filterLibrary, setFilterLibrary] = useState(() => getPolaroidFilterLibrary());

  useEffect(() => {
    setFilterLibrary(getPolaroidFilterLibrary());
    return subscribePolaroidFilterLibrary((nextLibrary) => {
      setFilterLibrary(nextLibrary);
    });
  }, []);

  const resolvedFilterParams = resolvePolaroidFilterParams(filterPresetId, filterParams, filterLibrary);
  const filterKeySig = resolvedFilterParams
    ? `${resolvedFilterParams.skinGlow || 0},${resolvedFilterParams.brightness},${resolvedFilterParams.contrast},${resolvedFilterParams.saturation},${resolvedFilterParams.temperature},${resolvedFilterParams.tint},${resolvedFilterParams.fade},${resolvedFilterParams.vignette},${resolvedFilterParams.grain}`
    : 'original';

  // Canvas 필터 렌더링 결과 URL (원본이면 즉시 src 반환, 캐시 히트 시 0ms 동기 적용)
  const [filteredSrc, setFilteredSrc] = useState(() => {
    if (!src) return '';
    if (!resolvedFilterParams) return src;
    return getCachedFilteredPolaroidUrl(src, resolvedFilterParams) || src;
  });
  const lastRenderedRawSrcRef = useRef(src);

  useEffect(() => {
    if (!src) {
      lastRenderedRawSrcRef.current = '';
      setFilteredSrc('');
      return;
    }
    if (!resolvedFilterParams) {
      lastRenderedRawSrcRef.current = src;
      setFilteredSrc(src);
      return;
    }
    const cached = getCachedFilteredPolaroidUrl(src, resolvedFilterParams);
    if (cached) {
      lastRenderedRawSrcRef.current = src;
      setFilteredSrc(cached);
      return;
    }
    let cancelled = false;
    // 새 사진으로 바뀐 경우에만 즉시 원본 표시 후 필터 적용 (동일 사진 필터만 변경 시 깜빡임 없이 전환)
    if (lastRenderedRawSrcRef.current !== src) {
      lastRenderedRawSrcRef.current = src;
      setFilteredSrc(src);
    }
    renderPolaroidFilteredDataUrl(src, resolvedFilterParams, 720).then((resultUrl) => {
      if (!cancelled && resultUrl) {
        setFilteredSrc(resultUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [src, filterKeySig]);

  const [isEditingCaption, setIsEditingCaption] = useState(false);
  const inputRef = useRef(null);
  const chinRef = useRef(null);
  const isComposingRef = useRef(false);

  useEffect(() => {
    if ((!editable || isViewMode) && isEditingCaption) {
      setIsEditingCaption(false);
    }
  }, [editable, isViewMode, isEditingCaption]);

  const applyWidthLimitedCaption = useCallback(
    (rawVal, isComposing = false) => {
      if (rawVal.length <= (caption || '').length) {
        onChangeCaption?.(rawVal);
        return;
      }

      const nextWidth = measureTextWidthPx(
        rawVal,
        resolvedFontWeight,
        scaledFontSize,
        captionFontFamily
      );

      if (nextWidth <= maxCaptionWidthPx) {
        onChangeCaption?.(rawVal);
        return;
      }

      if (isComposing) {
        const chars = Array.from(rawVal);
        const prefix = chars.slice(0, -1).join('');
        const prefixWidth = measureTextWidthPx(
          prefix,
          resolvedFontWeight,
          scaledFontSize,
          captionFontFamily
        );
        if (prefixWidth <= maxCaptionWidthPx) {
          onChangeCaption?.(rawVal);
          return;
        }
      }

      const fitted = fitTextToMaxWidth(
        rawVal,
        resolvedFontWeight,
        scaledFontSize,
        captionFontFamily,
        maxCaptionWidthPx
      );
      onChangeCaption?.(fitted);
    },
    [caption, onChangeCaption, resolvedFontWeight, scaledFontSize, captionFontFamily, maxCaptionWidthPx]
  );

  const startEditingCaption = (e) => {
    if (isViewMode) return;
    e.stopPropagation();
    onSelectPhoto?.();
    flushSync(() => {
      setIsEditingCaption(true);
    });
    if (inputRef.current) {
      try {
        inputRef.current.focus({ preventScroll: true });
      } catch {
        inputRef.current.focus();
      }
      try {
        const len = inputRef.current.value.length;
        inputRef.current.setSelectionRange(len, len);
      } catch {}
    }
    onCaptionEditStart?.(chinRef.current || inputRef.current);
  };

  const handleInputBlur = () => {
    if (caption) {
      const fitted = fitTextToMaxWidth(
        caption,
        resolvedFontWeight,
        scaledFontSize,
        captionFontFamily,
        maxCaptionWidthPx
      );
      if (fitted !== caption) {
        onChangeCaption?.(fitted);
      }
    }
    setTimeout(() => {
      const activeEl = document.activeElement;
      if (activeEl && activeEl.closest?.('.editor-photo-sub-controls')) {
        return;
      }
      if (activeEl && activeEl === inputRef.current) {
        return;
      }
      setIsEditingCaption(false);
      onCaptionEditEnd?.();
    }, 60);
  };

  return (
    <div
      style={{
        width: `${Math.round(outerWidthPx)}px`,
        paddingTop: `${sidePad}px`,
        paddingLeft: `${sidePad}px`,
        paddingRight: `${sidePad}px`,
        paddingBottom: 0,
      }}
      className="diary-photo-frame diary-photo-polaroid select-none"
    >
      {/* 정사각형 사진 영역 (HTML5 Canvas 튜닝 필터 정확 적용, 라운딩 없음) */}
      <div
        style={{
          width: `${innerWidthPx}px`,
          height: `${innerWidthPx}px`,
        }}
        className="diary-photo-window relative overflow-hidden bg-[#eae4da]"
      >
        <img
          src={filteredSrc || src}
          alt={alt}
          draggable={false}
          decoding="sync"
          loading="eager"
          onLoad={onLoad}
          className="diary-photo-img w-full h-full object-cover select-none pointer-events-none block rounded-none"
        />
      </div>

      {/* 하단 넓은 여백: 최초 '텍스트 입력 하세요' -> 클릭 시 가로 폭에 맞춘 글자수 제한 인라인 입력 */}
      <div
        ref={chinRef}
        style={{
          height: `${chinHeight}px`,
          paddingTop: `${chinTopPad}px`,
        }}
        onPointerDown={(e) => {
          if (!isViewMode) e.stopPropagation();
        }}
        onTouchStart={(e) => {
          if (!isViewMode) e.stopPropagation();
        }}
        onClick={!isViewMode && !isEditingCaption ? startEditingCaption : (e) => { if (!isViewMode) e.stopPropagation(); }}
        className={`diary-photo-chin w-full flex items-start overflow-hidden ${
          !isViewMode ? 'cursor-text' : ''
        }`}
        title={!isViewMode ? '클릭하여 텍스트 입력' : undefined}
      >
        {!isViewMode && isEditingCaption ? (
          <input
            ref={inputRef}
            type="text"
            value={caption}
            onFocus={() => onCaptionEditStart?.(chinRef.current || inputRef.current)}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={(e) => {
              isComposingRef.current = false;
              const fitted = fitTextToMaxWidth(
                e.currentTarget.value,
                resolvedFontWeight,
                scaledFontSize,
                captionFontFamily,
                maxCaptionWidthPx
              );
              onChangeCaption?.(fitted);
            }}
            onChange={(e) => {
              const composing = isComposingRef.current || Boolean(e.nativeEvent?.isComposing);
              applyWidthLimitedCaption(e.target.value, composing);
            }}
            onBlur={handleInputBlur}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') {
                e.currentTarget.blur();
                setIsEditingCaption(false);
                onCaptionEditEnd?.();
              }
            }}
            placeholder="텍스트 입력 하세요"
            style={{
              fontFamily: captionFontFamily,
              fontWeight: resolvedFontWeight,
              fontSize: `${scaledFontSize}px`,
              textAlign: resolvedAlign,
              letterSpacing: resolvedLetterSpacing,
              lineHeight: 1.35,
            }}
            className="diary-photo-caption-input w-full bg-transparent border-0 text-[#111111] placeholder:text-neutral-400 outline-none p-0 m-0"
          />
        ) : (
          <span
            style={{
              fontFamily: captionFontFamily,
              fontWeight: resolvedFontWeight,
              fontSize: `${scaledFontSize}px`,
              textAlign: resolvedAlign,
              letterSpacing: resolvedLetterSpacing,
              lineHeight: 1.35,
            }}
            className={`diary-photo-caption w-full whitespace-nowrap overflow-hidden block select-none pointer-events-none ${
              hasCaptionText ? 'text-[#111111]' : 'text-neutral-400'
            }`}
          >
            {hasCaptionText ? caption : (!isViewMode ? '텍스트 입력 하세요' : '')}
          </span>
        )}
      </div>
    </div>
  );
}
