import React from 'react';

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
 * - 비율 약 1 : 1.2 (상·좌·우 좁은 여백 + 하단 넓은 아이보리 #FAF8F5 여백)
 * - 빈티지 색감 필터(낮은 대비 + 따뜻한 세피아/옐로우 틴트) + 약한 비네팅 + 미세 필름 그레인
 * - 하단 여백에 손글씨 폰트로 날짜 또는 한 줄 메모 표시
 */
export default function PolaroidPhoto({
  src,
  caption = '',
  fallbackDate = '',
  photoWidthPx = 168,
  scaleRatio = 1,
  alt = '일기 폴라로이드 사진',
  onLoad,
}) {
  const safeScale = scaleRatio > 0 ? scaleRatio : 1;
  const sidePad = Math.max(4, Math.round(8 * safeScale));
  const chinHeight = Math.max(24, Math.round(44 * safeScale));
  const captionFontSize = Math.max(13, Math.round(18 * safeScale));
  const displayCaption = (caption && caption.trim()) || formatPolaroidDate(fallbackDate);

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
      {/* 정사각형 사진 영역 + 빈티지 필름 필터 / 틴트 / 비네팅 / 그레인 */}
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
        {/* 가장자리 부드러운 비네팅 레이어 */}
        <div aria-hidden="true" className="diary-photo-vignette pointer-events-none absolute inset-0" />
        {/* 미세한 아날로그 필름 그레인(노이즈) 레이어 */}
        <div aria-hidden="true" className="diary-photo-grain pointer-events-none absolute inset-0" />
      </div>

      {/* 하단 넓은 여백: 손글씨 폰트 날짜 또는 한 줄 메모 */}
      <div
        style={{
          height: `${chinHeight}px`,
        }}
        className="diary-photo-chin flex items-center justify-center px-1.5 overflow-hidden"
      >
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
      </div>
    </div>
  );
}
