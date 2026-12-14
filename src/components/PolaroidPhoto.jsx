import React, { useState, useRef, useEffect } from 'react';
import { flushSync } from 'react-dom';

export const POLAROID_OUTER_CANONICAL_W = 342; // 캔버스 가로(360)의 95%
export const POLAROID_OUTER_CANONICAL_H = 401;
export const POLAROID_CENTERED_CANONICAL_X = 9; // 좌우 각 2.5% 여백 중앙 정렬

/**
 * 폴라로이드 사진 프레임 컴포넌트 (v2.0)
 * - 캔버스 가로 95%(기준 342px) 중앙 배치, 배경 #FEFEFE, 1px rgba(0,0,0,0.1) 테두리, 라운딩 없음
 * - 빈티지 색감 필터(낮은 대비 + 따뜻한 세피아/옐로우 틴트) + 맨 끝쪽 비네팅 + 미세 필름 그레인
 * - 하단 여백: 최초 '텍스트 입력 하세요' 안내, 클릭 시 사용자 지정 기본 글꼴/크기/정렬로 인라인 입력
 */
export default function PolaroidPhoto({
  src,
  caption = '',
  captionFontFamily = "'Paperlogy', sans-serif",
  captionFontWeight,
  captionFontSize = 18,
  captionAlign = 'center',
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
  const resolvedAlign = captionAlign || 'center';

  const hasCaptionText = Boolean(caption && caption.trim().length > 0);

  const [isEditingCaption, setIsEditingCaption] = useState(false);
  const inputRef = useRef(null);
  const chinRef = useRef(null);

  // 뷰 모드로 전환되거나 편집 불가 상태가 되면 인라인 입력 종료
  useEffect(() => {
    if ((!editable || isViewMode) && isEditingCaption) {
      setIsEditingCaption(false);
    }
  }, [editable, isViewMode, isEditingCaption]);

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

      {/* 하단 넓은 여백: 최초 '텍스트 입력 하세요' -> 클릭 시 사용자 기본 글꼴/크기/정렬로 인라인 입력 */}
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
            onChange={(e) => onChangeCaption?.(e.target.value)}
            onBlur={handleInputBlur}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') {
                e.currentTarget.blur();
                setIsEditingCaption(false);
                onCaptionEditEnd?.();
              }
            }}
            maxLength={40}
            placeholder="텍스트 입력 하세요"
            style={{
              fontFamily: captionFontFamily,
              fontWeight: resolvedFontWeight,
              fontSize: `${scaledFontSize}px`,
              textAlign: resolvedAlign,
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
              lineHeight: 1.35,
            }}
            className={`diary-photo-caption w-full truncate block select-none pointer-events-none ${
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
