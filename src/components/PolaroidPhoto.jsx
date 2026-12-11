import React, { useState, useRef, useEffect } from 'react';
import { flushSync } from 'react-dom';

/**
 * YYYY-MM-DD 문자열을 폴라로이드 하단 감성 날짜 포맷(예: 2026. 12. 11)으로 변환
 */
export function formatPolaroidDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[0]}. ${parts[1]}. ${parts[2]}`;
}

/**
 * 폴라로이드 사진 프레임 컴포넌트 (v2.0)
 * - 비율 약 1 : 1.2 (상·좌·우 좁은 여백 + 하단 넓은 아이보리 #FAF8F5 여백, 그림자/회전 없음)
 * - 빈티지 색감 필터(낮은 대비 + 따뜻한 세피아/옐로우 틴트) + 맨 끝쪽 비네팅 + 미세 필름 그레인
 * - 하단 여백에 손글씨 폰트로 날짜 표시, 사진 선택 후 날짜 클릭 시 인라인 텍스트 수정 가능
 */
export default function PolaroidPhoto({
  src,
  caption = '',
  fallbackDate = '',
  photoWidthPx = 168,
  scaleRatio = 1,
  alt = '일기 폴라로이드 사진',
  editable = false,
  onChangeCaption,
  onLoad,
}) {
  const safeScale = scaleRatio > 0 ? scaleRatio : 1;
  const sidePad = Math.max(4, Math.round(8 * safeScale));
  const chinHeight = Math.max(24, Math.round(44 * safeScale));
  const captionFontSize = Math.max(13, Math.round(18 * safeScale));
  const formattedDate = formatPolaroidDate(fallbackDate);
  const displayCaption = (caption && caption.trim()) || formattedDate;

  const [isEditingCaption, setIsEditingCaption] = useState(false);
  const inputRef = useRef(null);

  // 사진 선택이 해제되면 인라인 편집 모드도 자동 종료
  useEffect(() => {
    if (!editable && isEditingCaption) {
      setIsEditingCaption(false);
    }
  }, [editable, isEditingCaption]);

  const startEditingCaption = (e) => {
    if (!editable) return;
    e.stopPropagation();
    flushSync(() => {
      setIsEditingCaption(true);
    });
    if (inputRef.current) {
      inputRef.current.focus();
      try {
        const len = inputRef.current.value.length;
        inputRef.current.setSelectionRange(len, len);
      } catch {}
    }
  };

  return (
    <div
      style={{
        width: `${photoWidthPx + sidePad * 2}px`,
        paddingTop: `${sidePad}px`,
        paddingLeft: `${sidePad}px`,
        paddingRight: `${sidePad}px`,
        paddingBottom: 0,
      }}
      className="diary-photo-frame diary-photo-polaroid select-none"
    >
      {/* 정사각형 사진 영역 + 빈티지 필름 필터 / 틴트 / 끝쪽 비네팅 / 그레인 */}
      <div
        style={{
          width: `${photoWidthPx}px`,
          height: `${photoWidthPx}px`,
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
          className="diary-photo-img w-full h-full object-cover select-none pointer-events-none block"
        />
        {/* 따뜻한 옐로우/크림 필름 틴트 레이어 */}
        <div aria-hidden="true" className="diary-photo-tint pointer-events-none absolute inset-0" />
        {/* 사진 맨 끝쪽(가장자리·모서리) 비네팅 레이어 */}
        <div aria-hidden="true" className="diary-photo-vignette pointer-events-none absolute inset-0" />
        {/* 미세한 아날로그 필름 그레인(노이즈) 레이어 */}
        <div aria-hidden="true" className="diary-photo-grain pointer-events-none absolute inset-0" />
      </div>

      {/* 하단 넓은 여백: 손글씨 폰트 날짜 (사진 선택 상태에서 클릭하면 바로 텍스트 편집) */}
      <div
        style={{
          height: `${chinHeight}px`,
        }}
        onPointerDown={(e) => {
          if (editable) e.stopPropagation();
        }}
        onTouchStart={(e) => {
          if (editable) e.stopPropagation();
        }}
        onClick={editable && !isEditingCaption ? startEditingCaption : (e) => { if (editable) e.stopPropagation(); }}
        className={`diary-photo-chin flex items-center justify-center px-1.5 overflow-hidden ${
          editable ? 'cursor-text' : ''
        }`}
        title={editable ? '탭하여 한 줄 메모 수정' : undefined}
      >
        {editable && isEditingCaption ? (
          <input
            ref={inputRef}
            type="text"
            value={caption}
            onChange={(e) => onChangeCaption?.(e.target.value)}
            onBlur={() => setIsEditingCaption(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') {
                e.currentTarget.blur();
              }
            }}
            maxLength={24}
            placeholder={formattedDate || '한 줄 메모 입력'}
            style={{
              fontFamily: "'Nanum Pen Script', 'Gaegu', cursive",
              fontSize: `${captionFontSize}px`,
              lineHeight: 1.15,
            }}
            className="diary-photo-caption-input w-full bg-transparent border-b border-[#4a433b]/35 text-[#4a433b] placeholder:text-[#4a433b]/45 tracking-wide text-center outline-none p-0 m-0"
          />
        ) : (
          <span
            style={{
              fontFamily: "'Nanum Pen Script', 'Gaegu', cursive",
              fontSize: `${captionFontSize}px`,
              lineHeight: 1.15,
            }}
            className="diary-photo-caption text-[#4a433b] tracking-wide truncate max-w-full text-center select-none pointer-events-none"
          >
            {displayCaption}
          </span>
        )}
      </div>
    </div>
  );
}
