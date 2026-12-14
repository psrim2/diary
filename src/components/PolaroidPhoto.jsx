import React, { useState, useRef, useEffect, useCallback } from 'react';
import { flushSync } from 'react-dom';
import { getFontLetterSpacing } from '../constants';

export const POLAROID_OUTER_CANONICAL_W = 342; // 캔버스 가로(360)의 95%
export const POLAROID_OUTER_CANONICAL_H = 401;
export const POLAROID_CENTERED_CANONICAL_X = 9; // 좌우 각 2.5% 여백 중앙 정렬

/**
 * 구버전(168~184px 기준)으로 업로드되어 확대(scale > 1) 저장된 폴라로이드 사진을 포함해
 * 모든 사진의 실제 표시 배율/X좌표가 캔버스 가로 95%(342px) 이내로 자연스럽게 표시되도록 정규화
 */
export function normalizePhotoLayout(sticker, canonicalWidth = 360) {
  const rawScale = typeof sticker?.scale === 'number' && sticker.scale > 0 ? sticker.scale : 1;
  const storedWidth = typeof sticker?.width === 'number' && sticker.width > 0 ? sticker.width : 0;

  let effectiveScale = rawScale;
  if (storedWidth > 0 && storedWidth < 300) {
    // 구버전(168/184px)에서 사용자가 확대해 둔 경우 이전 시각적 폭을 새 342px 기준으로 환산 (최대 1 = 95%)
    const prevVisualW = storedWidth * rawScale;
    effectiveScale = Math.min(1, Math.max(0.35, Number((prevVisualW / POLAROID_OUTER_CANONICAL_W).toFixed(3))));
  } else if (rawScale > 1) {
    // 95% 기본 폭을 초과해 화면 밖으로 커지는 현상 방지
    effectiveScale = 1;
  }

  const renderedW = POLAROID_OUTER_CANONICAL_W * effectiveScale;
  const renderedH = POLAROID_OUTER_CANONICAL_H * effectiveScale;

  let effectiveX = typeof sticker?.x === 'number' ? sticker.x : POLAROID_CENTERED_CANONICAL_X;
  if (storedWidth > 0 && storedWidth < 300) {
    // transform-origin: center center 기준 unscaled 좌표를 중앙(9px)에 두면 어떤 scale(<=1)에서도 정확히 가로 중앙 정렬됨
    effectiveX = POLAROID_CENTERED_CANONICAL_X;
  } else if (effectiveScale === 1 && (effectiveX === 0 || storedWidth !== POLAROID_OUTER_CANONICAL_W)) {
    effectiveX = POLAROID_CENTERED_CANONICAL_X;
  } else {
    // transform-origin: center center 기준 실제 시각적 좌우 경계가 캔버스 [0, canonicalWidth] 안에 머물도록 클램프
    const halfShrinkOffset = (POLAROID_OUTER_CANONICAL_W * (1 - effectiveScale)) / 2;
    const minLeft = -halfShrinkOffset;
    const maxLeft = canonicalWidth - POLAROID_OUTER_CANONICAL_W + halfShrinkOffset;
    effectiveX = Math.max(minLeft, Math.min(effectiveX, maxLeft));
  }

  return {
    effectiveScale,
    effectiveX,
    renderedW,
    renderedH,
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
  // 서로게이트 페어(이모지)를 깨지 않도록 Array.from 사용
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
 * - 캔버스 가로 95%(기준 342px) 중앙 배치, 배경 #FEFEFE, 1px rgba(0,0,0,0.1) 테두리, 라운딩 없음
 * - 빈티지 색감 필터(낮은 대비 + 따뜻한 세피아/옐로우 틴트) + 맨 끝쪽 비네팅 + 미세 필름 그레인
 * - 하단 여백: 최초 '텍스트 입력 하세요' 안내, 가로 폭에 맞춰 글자수 실시간 제한('...' 말줄임 없음)
 */
export default function PolaroidPhoto({
  src,
  caption = '',
  captionFontFamily = "'Paperlogy', sans-serif",
  captionFontWeight,
  captionFontSize = 18,
  captionAlign = 'right',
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
  const sidePad = Math.max(8, Math.round(13 * safeScale));
  const innerWidthPx = Math.max(80, Math.round(outerWidthPx) - sidePad * 2);
  const chinHeight = Math.max(42, Math.round(72 * safeScale));
  const scaledFontSize = Math.max(10, Math.round((captionFontSize || 18) * safeScale));
  const resolvedFontWeight =
    captionFontWeight ||
    (captionFontFamily && !captionFontFamily.includes('Paperlogy') ? 'normal' : 600);
  const resolvedAlign = captionAlign || 'right';
  const resolvedLetterSpacing = getFontLetterSpacing(captionFontFamily);
  const maxCaptionWidthPx = Math.max(40, innerWidthPx - 6);

  const hasCaptionText = Boolean(caption && caption.trim().length > 0);

  const [isEditingCaption, setIsEditingCaption] = useState(false);
  const inputRef = useRef(null);
  const chinRef = useRef(null);
  const isComposingRef = useRef(false);

  // 뷰 모드로 전환되거나 편집 불가 상태가 되면 인라인 입력 종료
  useEffect(() => {
    if ((!editable || isViewMode) && isEditingCaption) {
      setIsEditingCaption(false);
    }
  }, [editable, isViewMode, isEditingCaption]);

  const applyWidthLimitedCaption = useCallback(
    (rawVal, isComposing = false) => {
      // 삭제(길이가 줄어드는 경우)는 항상 허용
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
        // 한글 조합 중에는 현재 조합 글자를 제외한 앞부분이 이미 한계를 넘었을 때만 차단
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
    // 조합 종료 직후 가로 폭 초과 글자가 남아 있다면 최종 보정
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
    // 하단 사진 툴바의 폰트/크기/정렬 조작으로 포커스가 잠시 이동한 경우는 즉시 편집 종료/복원 보류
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
      {/* 정사각형 사진 영역 + 빈티지 필름 필터 / 틴트 / 끝쪽 비네팅 / 그레인 (라운딩 없음) */}
      <div
        style={{
          width: `${innerWidthPx}px`,
          height: `${innerWidthPx}px`,
        }}
        className="diary-photo-window relative overflow-hidden bg-[#eae4da]"
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          decoding="sync"
          loading="eager"
          onLoad={onLoad}
          className="diary-photo-img w-full h-full object-cover select-none pointer-events-none block rounded-none"
        />
        {/* 따뜻한 옐로우/크림 필름 틴트 레이어 */}
        <div aria-hidden="true" className="diary-photo-tint pointer-events-none absolute inset-0" />
        {/* 사진 맨 끝쪽(가장자리·모서리) 비네팅 레이어 */}
        <div aria-hidden="true" className="diary-photo-vignette pointer-events-none absolute inset-0" />
        {/* 미세한 아날로그 필름 그레인(노이즈) 레이어 */}
        <div aria-hidden="true" className="diary-photo-grain pointer-events-none absolute inset-0" />
      </div>

      {/* 하단 넓은 여백: 최초 '텍스트 입력 하세요' -> 클릭 시 가로 폭에 맞춘 글자수 제한 인라인 입력 */}
      <div
        ref={chinRef}
        style={{
          height: `${chinHeight}px`,
        }}
        onPointerDown={(e) => {
          if (!isViewMode) e.stopPropagation();
        }}
        onTouchStart={(e) => {
          if (!isViewMode) e.stopPropagation();
        }}
        onClick={!isViewMode && !isEditingCaption ? startEditingCaption : (e) => { if (!isViewMode) e.stopPropagation(); }}
        className={`diary-photo-chin w-full flex items-center overflow-hidden ${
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
