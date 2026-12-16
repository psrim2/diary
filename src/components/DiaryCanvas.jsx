import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import { flushSync } from 'react-dom';
import { 
  ArrowLeft, 
  Check, 
  Pencil,
  Type, 
  PenTool, 
  Sparkles, 
  LayoutGrid, 
  Plus, 
  Trash2, 
  RotateCw, 
  RotateCcw, 
  Maximize2,
  ArrowLeftRight,
  GripHorizontal,
  X,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Camera,
  Image as ImageIcon,
  ImagePlus,
  Loader2
} from 'lucide-react';
import { PEN_TOOLS, PAPER_STYLES, FONTS, FONT_SIZES, getFontLetterSpacing } from '../constants';
import {
  subscribeToDecorations,
  subscribeToCategories,
  FIXED_CATEGORY_IDS,
  uploadDiaryPhoto,
  deleteDiaryPhotoFromStorage
} from '../firebase';
import { compressDiaryPhoto } from '../utils/photoUpload';
import { 
  normalizeDiaryLayers, 
  buildStrokeBands, 
  StrokeBandCanvas, 
  CANONICAL_WIDTH, 
  CANONICAL_HEIGHT,
  resolveStickerImage,
  isEmojiSticker,
  upgradePresetSvgUrl
} from '../utils/canvasLayers';
import StickerPalette from './StickerPalette';
import PaperSelectModal from './PaperSelectModal';
import DatePickerModal from './DatePickerModal';
import RepStickerFullscreenModal from './RepStickerFullscreenModal';
import PolaroidPhoto, {
  POLAROID_OUTER_CANONICAL_W,
  POLAROID_OUTER_CANONICAL_H,
  POLAROID_CENTERED_CANONICAL_X,
  normalizePhotoLayout,
} from './PolaroidPhoto';
import {
  ORIGINAL_FILTER_PRESET_ID,
  getPolaroidFilterLibrary,
  getDefaultPolaroidPreset,
  subscribePolaroidFilterLibrary,
} from '../utils/polaroidFilterEngine';
import { triggerHaptic } from '../utils/haptics';

function isImageAsset(val) {
  if (typeof val !== 'string') return false;
  return (
    val.startsWith('data:') ||
    val.startsWith('http://') ||
    val.startsWith('https://') ||
    val.startsWith('/') ||
    val.startsWith('blob:')
  );
}

// 고정 기본 프리셋 컬러 (검은색, 회색, 흰색, 빨, 주, 노, 초, 파, 남, 보)
const FIXED_PRESET_COLORS = [
  { name: '검은색', value: '#111111' },
  { name: '회색', value: '#888888' },
  { name: '흰색', value: '#ffffff' },
  { name: '빨강', value: '#ef4444' },
  { name: '주황', value: '#f97316' },
  { name: '노랑', value: '#facc15' },
  { name: '초록', value: '#22c55e' },
  { name: '파랑', value: '#3b82f6' },
  { name: '남색', value: '#1e3a8a' },
  { name: '보라', value: '#8b5cf6' },
];

const WEATHER_OPTIONS = [
  { icon: '☀️', label: '맑음' },
  { icon: '⛅️', label: '구름' },
  { icon: '🌧️', label: '비' },
  { icon: '❄️', label: '눈' },
  { icon: '🍃', label: '바람' },
  { icon: '🌙', label: '밤하늘' },
  { icon: '✨', label: '기분좋음' },
  { icon: '☕️', label: '휴식' },
];

const DAY_NAMES_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

function getLocalTodayStr() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getEventClientCoords(e) {
  if (e.touches && e.touches.length > 0) {
    return { clientX: e.touches[0].clientX, clientY: e.touches[0].clientY };
  }
  if (e.clientX !== undefined && e.clientY !== undefined) {
    return { clientX: e.clientX, clientY: e.clientY };
  }
  return { clientX: 0, clientY: 0 };
}

// 디바이스별 기본 활성 도구 모드 결정:
// 모바일 스마트폰(< 640px) -> 타이핑('text')이 기본 Default
// 태블릿(아이패드, 갤럭시탭 등) 및 PC -> 드로잉/손글씨('pen')가 기본 Default
function getDefaultToolMode() {
  if (typeof window === 'undefined') return 'pen';

  // 1. iPadOS 감지: Safari는 UA가 Macintosh이지만 maxTouchPoints > 1
  const isIPad = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
  // 2. Android 태블릿 감지: Tablet 키워드가 있거나, Android이면서 Mobile이 없는 경우
  const isAndroidTablet = /Tablet|Android(?!.*Mobile)/i.test(navigator.userAgent);

  // 3. 모바일 스마트폰 판단: 태블릿이 아니면서 화면 가로 폭이 640px 미만인 경우
  const isMobilePhone = !isIPad && !isAndroidTablet && window.innerWidth < 640;

  return isMobilePhone ? 'text' : 'pen';
}

/**
 * 뷰 모드 좌우 스와이프 시 실시간으로 함께 이동하는 정적 다이어리 페이지 컴포넌트
 */
function DiaryStaticPage({ diary, scaleRatio = 1, paperHeightPx = 800 }) {
  const normalized = useMemo(() => normalizeDiaryLayers(diary), [diary]);
  const strokeBands = useMemo(
    () => buildStrokeBands(normalized.strokes, normalized.textBlocks, normalized.stickers),
    [normalized.strokes, normalized.textBlocks, normalized.stickers]
  );

  const dateObj = new Date((diary?.date || '') + 'T00:00:00');
  const validDate = isNaN(dateObj) ? new Date() : dateObj;
  const yearNum = validDate.getFullYear();
  const monthNum = String(validDate.getMonth() + 1).padStart(2, '0');
  const dayNum = String(validDate.getDate()).padStart(2, '0');
  const dayEn = DAY_NAMES_EN[validDate.getDay()] || 'MON';
  const weather = diary?.weather || diary?.thumbnailMood || '';
  const paperClass = PAPER_STYLES.find(p => p.id === diary?.paperStyle)?.class || 'paper-minimal-lined';

  return (
    <div className="w-full h-full flex flex-col app-paper-bg select-none pointer-events-none">
      {/* 날짜 헤더 */}
      <div className="w-full px-6 pt-5 lg:pt-[calc(1.5rem+env(safe-area-inset-top,0px))] pb-1.5 shrink-0 relative z-20">
        <div className="flex items-end justify-between gap-3">
          <div className="flex flex-col">
            <div className="text-[20px] font-black text-black leading-tight tracking-tight">
              {yearNum}
            </div>
            <div className="text-[34px] font-black text-black tracking-tight leading-none mt-1">
              {monthNum}.{dayNum} {dayEn}
            </div>
          </div>
          <div className={`diary-header-sticker-slot ${weather ? (isImageAsset(weather) ? 'slot-has-image' : 'slot-has-emoji') : 'slot-empty'} w-[92px] h-[92px] -mt-7 relative z-10 flex items-end justify-center shrink-0 overflow-visible`}>
            {weather ? (
              isImageAsset(weather) ? (
                <img
                  src={upgradePresetSvgUrl(typeof weather === 'string' ? weather : weather?.imageUrl || '')}
                  alt=""
                  decoding="sync"
                  loading="eager"
                  style={{ imageRendering: '-webkit-optimize-contrast' }}
                  className="diary-header-sticker-img w-[92px] h-[92px] object-contain object-bottom block select-none overflow-visible"
                />
              ) : (
                <span className="diary-header-sticker-emoji text-7xl leading-none select-none">
                  {typeof weather === 'string' ? weather : weather?.icon || ''}
                </span>
              )
            ) : null}
          </div>
        </div>
        <div className="w-full h-[1.5px] bg-black mt-[0.1rem] relative z-0" />
      </div>

      {/* 속지 컨텐츠 (상단 블랙 라인과 좌우 정렬 일치) */}
      <div className="flex-1 w-full overflow-hidden px-6 relative flex flex-col">
        <div 
          style={{ minHeight: '100%' }}
          className={`flex-1 w-full relative isolate ${paperClass}`}
        >
          {/* 드로잉 스트로크 */}
          {strokeBands.map((band) => (
            <StrokeBandCanvas key={band.id} band={band} />
          ))}

          {/* 텍스트 블록 (뷰 모드 본문과 100% 동일한 좌표, 패딩, 줄높이, 폰트 및 배지 스타일) */}
          {(normalized.textBlocks || []).map((block, idx) => {
            const blockScale = block.scale || 1;
            const blockRotation = block.rotation || 0;
            const blockZIndex = typeof block.layerOrder === 'number' ? block.layerOrder : idx + 1;
            const leftPx = Math.round((block.x || 0) * scaleRatio);
            const topPx = Math.round((block.y || 0) * scaleRatio);
            const canonicalW = typeof block.width === 'number' ? block.width : CANONICAL_WIDTH;
            const widthPx = Math.round(canonicalW * scaleRatio);
            const scaledFontSize = Math.max(10, Math.round((block.fontSize || 18) * scaleRatio));
            const minBoxHeight = Math.round(scaledFontSize * 1.5);
            let textColor = block.color || '#111111';
            let bgClass = '';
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
                key={block.id || idx}
                style={{
                  position: 'absolute',
                  left: `${leftPx}px`,
                  top: `${topPx}px`,
                  width: `${widthPx}px`,
                  minHeight: `${minBoxHeight + 8}px`,
                  zIndex: blockZIndex,
                  transform: `rotate(${blockRotation}deg) scale(${blockScale})`,
                  transformOrigin: 'center center',
                  border: '1px solid transparent',
                  boxSizing: 'border-box',
                  pointerEvents: 'none',
                  userSelect: 'none',
                }}
                className="p-1.5 rounded-lg select-none"
              >
                <div
                  style={{
                    fontFamily: block.fontFamily || "'Paperlogy', sans-serif",
                    fontWeight: block.fontWeight || (block.fontFamily && !block.fontFamily.includes('Paperlogy') ? 'normal' : 600),
                    fontSize: `${scaledFontSize}px`,
                    color: textColor,
                    textAlign: block.textAlign || 'left',
                    lineHeight: 1.5,
                    minHeight: `${minBoxHeight}px`,
                    boxSizing: 'border-box',
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'break-word',
                    wordBreak: 'break-word',
                    letterSpacing: getFontLetterSpacing(block.fontFamily),
                    ...customBgStyle,
                  }}
                  className={`w-full select-none pointer-events-none ${bgClass}`}
                >
                  {block.text || ''}
                </div>
              </div>
            );
          })}

          {/* 스티커 (본문 캔버스와 100% 동일한 좌표, 패딩 p-0, 너비 및 비율 적용하여 스와이프 시 덜컥거림 및 사이즈 불일치 원천 제거) */}
          {(normalized.stickers || []).filter(Boolean).map((sticker, idx) => {
            const isTape = sticker.category === 'tape' || sticker.type === 'tape';
            const isPhoto = sticker.isPhoto || sticker.type === 'photo';
            const photoLayout = isPhoto ? normalizePhotoLayout(sticker, CANONICAL_WIDTH) : null;
            const stickerScale = isPhoto ? photoLayout.effectiveScale : (sticker.scale || 1);
            const stickerRotation = sticker.rotation || 0;
            const stickerZIndex = typeof sticker.layerOrder === 'number' ? sticker.layerOrder : idx + 1;
            const effectiveX = isPhoto ? photoLayout.effectiveX : (sticker.x || 0);
            const effectiveY = isPhoto ? photoLayout.effectiveY : (sticker.y || 0);
            const leftPercent = (effectiveX / CANONICAL_WIDTH) * 100;
            const topPx = Math.round(effectiveY * scaleRatio);
            const basePixelW = isTape ? 112 : isPhoto ? POLAROID_OUTER_CANONICAL_W : 56;
            const scaledPixelW = Math.max(24, Math.round(basePixelW * scaleRatio));
            const resolvedImg = resolveStickerImage(sticker);

            return (
              <div
                key={sticker.id || idx}
                style={{
                  left: `${leftPercent}%`,
                  top: `${topPx}px`,
                  zIndex: stickerZIndex,
                  transform: `rotate(${stickerRotation}deg) scale(${stickerScale})`,
                  transformOrigin: 'center center',
                  transformBox: 'fill-box',
                }}
                className={`canvas-sticker-item canvas-sticker-category-${sticker.category || (isTape ? 'tape' : isPhoto ? 'photo' : 'sticker')} ${sticker.isGif ? 'canvas-sticker-type-gif' : 'canvas-sticker-type-image'} absolute select-none p-0 pointer-events-none`}
              >
                {resolvedImg ? (
                  isPhoto ? (
                    <PolaroidPhoto
                      src={resolvedImg}
                      caption={sticker.caption || ''}
                      captionFontFamily={sticker.captionFontFamily || "'Paperlogy', sans-serif"}
                      captionFontWeight={sticker.captionFontWeight}
                      captionFontSize={sticker.captionFontSize || 18}
                      captionAlign={sticker.captionAlign || 'right'}
                      filterPresetId={sticker.filterPresetId}
                      filterParams={sticker.filterParams}
                      outerWidthPx={scaledPixelW}
                      scaleRatio={scaleRatio}
                      isViewMode={true}
                    />
                  ) : (
                    <img
                      src={resolvedImg}
                      alt=""
                      draggable={false}
                      decoding="sync"
                      loading="eager"
                      style={{
                        width: `${scaledPixelW}px`,
                        height: 'auto',
                        imageRendering: '-webkit-optimize-contrast',
                      }}
                      className="object-contain select-none pointer-events-none block"
                    />
                  )
                ) : isTape ? (
                  <div
                    className="rounded shadow-xs relative overflow-hidden"
                    style={{
                      width: `${scaledPixelW}px`,
                      height: `${Math.round(24 * scaleRatio)}px`,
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
                ) : isEmojiSticker(sticker) ? (
                  <span 
                    style={{ fontSize: `${Math.round(36 * scaleRatio)}px` }}
                    className="select-none leading-none filter drop-shadow-xs block"
                  >
                    {sticker.content}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default function DiaryCanvas({ 
  diary, 
  diaryName, 
  user = null,
  onSave, 
  onDelete, 
  onBack, 
  diaries = [], 
  editorPrefs = null,
  initialViewMode = false, 
  onNavigateDiary,
  pageTurnDirection = null
}) {
  const [isViewMode, setIsViewMode] = useState(initialViewMode);
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);

  // 책장 넘김(달력 플립) / 실시간 스와이프 인터랙션 상태
  const [dragX, setDragX] = useState(0);
  const [isPageDragging, setIsPageDragging] = useState(false);
  const [exitAnimation, setExitAnimation] = useState(null); // 'anim-page-exit-left' | 'anim-page-exit-right' | null
  const sliderWrapperRef = useRef(null);
  const SLIDE_GAP = 32;
  // 슬라이더 실제 폭(소수점 포함)을 측정해 현재/이전/다음 페이지가 완전히 동일한 px 좌표계로 이동하도록 통일
  const [slideWidth, setSlideWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 390));
  useLayoutEffect(() => {
    const el = sliderWrapperRef.current;
    if (!el) return;
    const update = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setSlideWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const getSlideDistance = () => slideWidth + SLIDE_GAP;
  // 전환 완료 직후, 들어온 페이지(프리뷰 DOM)를 그대로 몇 프레임 유지해 본문 교체 순간의 잔상을 가림
  const [handoffDiary, setHandoffDiary] = useState(null);

  // 정렬된 일기 목록에서 이전 및 다음 일기 식별 (스와이프 트랙 렌더링용)
  const sortedDiaries = useMemo(() => {
    return [...(diaries || [])].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  }, [diaries]);

  const currentDiaryIndex = useMemo(() => {
    return sortedDiaries.findIndex((d) => d.id === diary?.id || d.date === diary?.date);
  }, [sortedDiaries, diary?.id, diary?.date]);

  const prevDiary = currentDiaryIndex > 0 ? sortedDiaries[currentDiaryIndex - 1] : null;
  const nextDiary = currentDiaryIndex >= 0 && currentDiaryIndex < sortedDiaries.length - 1 ? sortedDiaries[currentDiaryIndex + 1] : null;

  useEffect(() => {
    setIsViewMode(initialViewMode);
  }, [diary?.id, diary?.date, initialViewMode]);

  // 이미 다른 일기가 작성된 날짜 목록 (현재 열려있는 일기의 기존 날짜는 유지 가능하도록 제외)
  const existingDatesForPicker = useMemo(() => {
    return (diaries || [])
      .filter((d) => d.id !== diary?.id && d.date !== diary?.date)
      .map((d) => d.date)
      .filter(Boolean);
  }, [diaries, diary?.id, diary?.date]);

  const initialNormalized = React.useMemo(() => normalizeDiaryLayers(diary), [diary]);
  const layerOrderCounterRef = useRef(initialNormalized.maxOrder);

  const getNextLayerOrder = () => {
    layerOrderCounterRef.current += 1;
    return layerOrderCounterRef.current;
  };
  // 현재 일기 상태 (기본 스티커 없음: '')
  const [title, setTitle] = useState(diary?.title || '');
  const [date, setDate] = useState(diary?.date || getLocalTodayStr());
  const [weather, setWeather] = useState(() => {
    return upgradePresetSvgUrl(diary?.weather || diary?.thumbnailMood || '');
  });
  const defaultPaperPref = editorPrefs?.defaultPaperStyle || 'lined';
  const [paperStyle, setPaperStyle] = useState(diary?.paperStyle || defaultPaperPref);
  
  // 하단 툴바 활성 모드: 'none' | 'text' | 'pen' | 'photo' | 'sticker' | 'paper'
  // 모바일: 타이핑('text') Default / 태블릿 & PC: 드로잉('pen') Default
  const [activeToolMode, setActiveToolMode] = useState(() => getDefaultToolMode());

  // 사진 첨부(최대 1장) 네이티브 선택 인풋(사진 보관함/사진 찍기/파일 선택) 및 업로드 상태
  const galleryInputRef = useRef(null);
  const photoBtnRef = useRef(null);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);

  // 저장된 폴라로이드 필터 프리셋 목록 실시간 구독
  const [filterLibrary, setFilterLibrary] = useState(() => getPolaroidFilterLibrary());
  useEffect(() => {
    setFilterLibrary(getPolaroidFilterLibrary());
    return subscribePolaroidFilterLibrary((nextLib) => {
      setFilterLibrary(nextLib);
    });
  }, []);

  // 모달 상태
  const [isWeatherOpen, setIsWeatherOpen] = useState(false);
  const [isPaperModalOpen, setIsPaperModalOpen] = useState(false);
  const [isStickerPaletteOpen, setIsStickerPaletteOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [draggingItem, setDraggingItem] = useState(null);
  const [transformingItem, setTransformingItem] = useState(null);

  // Firestore decorations 목록 (날짜 옆 대표 아이콘 선택용)
  const [decorations, setDecorations] = useState([]);
  const [categories, setCategories] = useState([]);

  // 로컬 개인화 스티커 보관 (MY 카테고리)
  const [myStickers, setMyStickers] = useState(() => {
    try {
      const raw = localStorage.getItem('analog_my_stickers');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  // 날씨/대표 스티커 모달 열릴 때 최신 myStickers 갱신
  useEffect(() => {
    if (isWeatherOpen) {
      try {
        const raw = localStorage.getItem('analog_my_stickers');
        if (raw) setMyStickers(JSON.parse(raw));
      } catch {}
    }
  }, [isWeatherOpen]);

  useEffect(() => {
    const unsubDecorations = subscribeToDecorations((items) => {
      setDecorations(items);
    });
    const unsubCategories = subscribeToCategories((cats) => {
      setCategories(cats);
    });
    return () => {
      unsubDecorations();
      unsubCategories();
    };
  }, []);

  // 대표 스티커 선택용 하위 카테고리 목록 (날씨(weather), 표정(emotion), 마스킹테이프(tape) 제외, 설정된 순서대로 반영)
  const repStickerCategories = useMemo(() => {
    const list = [{ id: 'my', label: 'MY' }];
    const sourceCats = categories.filter((c) => !FIXED_CATEGORY_IDS.has(c.id));
    const fallbackCats = [
      { id: 'sticker', label: '스티커' },
      { id: 'character', label: '캐릭터' },
      { id: 'daily', label: '일상' },
      { id: 'food', label: '음식' },
    ];
    const finalSource = sourceCats.length > 0 ? sourceCats : fallbackCats;
    const existing = new Set(['my', 'weather', 'emotion', 'anniversary', 'tape', 'gif']);

    finalSource.forEach((c) => {
      if (!existing.has(c.id)) {
        existing.add(c.id);
        list.push({ id: c.id, label: c.label });
      }
    });

    (decorations || []).forEach((d) => {
      if (d.category && !existing.has(d.category)) {
        existing.add(d.category);
        list.push({ id: d.category, label: d.category });
      }
    });

    return list;
  }, [categories, decorations]);

  // 텍스트 블록
  const [textBlocks, setTextBlocks] = useState(initialNormalized.textBlocks);
  const [selectedTextId, setSelectedTextId] = useState(null);

  // 스티커
  const [stickers, setStickers] = useState(initialNormalized.stickers);
  const [selectedStickerId, setSelectedStickerId] = useState(null);

  // 다른 툴(드로잉, 타이핑, 속지 등)로 전환 시 선택된 스티커/글상자 선택 해제
  useEffect(() => {
    if (activeToolMode !== 'sticker') {
      setSelectedStickerId(null);
    }
    if (activeToolMode !== 'text') {
      setSelectedTextId(null);
    }
  }, [activeToolMode]);

  // 펜 드로잉 & 컬러 (만년필 기본 굵기: 2.2 - 글상자 색상과 완전히 독립 관리)
  const [activePenTool, setActivePenTool] = useState('pen');
  const [penColor, setPenColor] = useState('#111111');
  const [customColor, setCustomColor] = useState('#d97706'); // 펜 전용 컬러 피커 색상
  const [penSize, setPenSize] = useState(2.2);

  // 글상자 전용 텍스트 컬러 (만년필 컬러와 완전히 독립)
  const [textColor, setTextColor] = useState('#111111');
  const [textCustomColor, setTextCustomColor] = useState('#d97706');
  const [strokesHistory, setStrokesHistory] = useState(initialNormalized.strokes);
  const [historyIndex, setHistoryIndex] = useState(
    initialNormalized.strokes.length ? initialNormalized.strokes.length - 1 : -1
  );

  const currentDiaryKeyRef = useRef(diary ? (diary.id || diary.date) : null);
  const [syncedDiaryKey, setSyncedDiaryKey] = useState(diary ? (diary.id || diary.date) : null);

  // 다이어리 prop 변경 시 렌더링 단계에서 동기적으로 드래그 및 애니메이션 오프셋 0 리셋 (1프레임 깜박임 방지)
  const currentKey = diary ? (diary.id || diary.date) : null;
  if (currentKey !== syncedDiaryKey) {
    setSyncedDiaryKey(currentKey);
    setDragX(0);
    setExitAnimation(null);
    setIsPageDragging(false);
  }

  // 뷰 모드일 때는 props.diary의 최신 데이터를 동기적으로 직접 참조하여 1프레임 지연(lag/flicker)을 원천 차단
  const activeNormalized = useMemo(() => {
    return normalizeDiaryLayers(diary);
  }, [diary]);

  const activeDate = isViewMode ? (diary?.date || date) : date;
  const activeWeather = isViewMode ? upgradePresetSvgUrl(diary?.weather || diary?.thumbnailMood || '') : weather;
  const activePaperStyle = isViewMode ? (diary?.paperStyle || 'lined') : paperStyle;
  const activeTextBlocks = isViewMode ? activeNormalized.textBlocks : textBlocks;
  const activeStickers = isViewMode ? activeNormalized.stickers : stickers;
  const activeStrokes = isViewMode ? activeNormalized.strokes : strokesHistory.slice(0, historyIndex + 1);

  // diary prop이 변경될 때 상태 동기화 및 스크롤 상단 리셋
  useEffect(() => {
    if (!diary) return;
    const newKey = diary.id || diary.date;
    if (currentDiaryKeyRef.current !== newKey) {
      currentDiaryKeyRef.current = newKey;
      const normalized = normalizeDiaryLayers(diary);
      layerOrderCounterRef.current = normalized.maxOrder;
      setTitle(diary.title || '');
      setDate(diary.date || getLocalTodayStr());
      setWeather(upgradePresetSvgUrl(diary.weather || diary.thumbnailMood || ''));
      setPaperStyle(diary.paperStyle || defaultPaperPref);
      setTextBlocks(normalized.textBlocks);
      setStickers(normalized.stickers);
      setStrokesHistory(normalized.strokes);
      setHistoryIndex(normalized.strokes.length ? normalized.strokes.length - 1 : -1);
      setSelectedTextId(null);
      setSelectedStickerId(null);
      setActiveToolMode(getDefaultToolMode());
      setDragX(0);
      setExitAnimation(null);
      setIsPageDragging(false);
      setIsWeatherOpen(false);
      setIsPaperModalOpen(false);
      setIsStickerPaletteOpen(false);
      setIsDatePickerOpen(false);
      setIsDeleteModalOpen(false);
      setDraggingItem(null);
      setTransformingItem(null);
    }
    if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
  }, [diary?.id, diary?.date]);

  // 편집 모드로 진입 시 현재 보고 있는 다이어리 데이터로 상태를 즉시 동기화
  const handleEnterEditMode = () => {
    triggerHaptic('light');
    if (diary) {
      const normalized = normalizeDiaryLayers(diary);
      layerOrderCounterRef.current = normalized.maxOrder;
      setTitle(diary.title || '');
      setDate(diary.date || getLocalTodayStr());
      setWeather(upgradePresetSvgUrl(diary.weather || diary.thumbnailMood || ''));
      setPaperStyle(diary.paperStyle || defaultPaperPref);
      setTextBlocks(normalized.textBlocks);
      setStickers(normalized.stickers);
      setStrokesHistory(normalized.strokes);
      setHistoryIndex(normalized.strokes.length ? normalized.strokes.length - 1 : -1);
    }
    setIsViewMode(false);
  };

  // 컬러 피커 인풋 레퍼런스
  const colorPickerInputRef = useRef(null);
  const textColorPickerInputRef = useRef(null);

  // 레퍼런스
  const editorRootRef = useRef(null);
  const canvasRef = useRef(null);
  const canvasContainerRef = useRef(null);
  const isDrawingRef = useRef(false);
  const activePointerIdRef = useRef(null);
  const activePointerTypeRef = useRef(null);
  const lastPenTimeRef = useRef(0);
  const currentStrokeRef = useRef(null);
  const wasTransformingRef = useRef(false);
  const twoFingerTransformRef = useRef(null);
  const textareaRefs = useRef({});
  const newlyCreatedBlockIdRef = useRef(null);

  // 새 글상자 생성 시 preventScroll: true로 포커스하여 Safari 윈도우 스크롤 및 뷰포트 밀림 방지
  useEffect(() => {
    if (selectedTextId && newlyCreatedBlockIdRef.current === selectedTextId) {
      newlyCreatedBlockIdRef.current = null;
      const timer = setTimeout(() => {
        const el = textareaRefs.current[selectedTextId];
        if (el) {
          try {
            el.focus({ preventScroll: true });
          } catch {
            el.focus();
          }
        }
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [selectedTextId]);

  // 실제 렌더링된 속지의 가로/세로 픽셀 크기 실시간 측정 (화면 크기 기반 즉시 초기화 & useLayoutEffect 동기 측정)
  const [paperWidth, setPaperWidth] = useState(() => {
    if (typeof window !== 'undefined') {
      const w = window.innerWidth;
      const pad = w >= 640 ? 48 : 28;
      const containerW = w >= 1024 ? (w / 2) - 48 : w - pad;
      return Math.max(280, Math.round(containerW));
    }
    return CANONICAL_WIDTH;
  });
  const [paperHeight, setPaperHeight] = useState(CANONICAL_HEIGHT);

  useLayoutEffect(() => {
    const el = canvasContainerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setPaperWidth(Math.round(rect.width));
        setPaperHeight(Math.round(rect.height));
      }
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    window.addEventListener('resize', updateSize);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  // 가로 너비 기준 유동 스케일 비율 (CANONICAL 360 대비 실제 렌더링 배율)
  const scaleRatio = paperWidth > 0 ? paperWidth / CANONICAL_WIDTH : 1;

  // 본문 세로 스크롤 컨테이너 및 하단 플로팅 툴바 ref / 가시 영역 높이 감지
  const scrollContainerRef = useRef(null);
  const bottomToolbarRef = useRef(null);
  const [containerHeight, setContainerHeight] = useState(0);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateContainer = () => {
      if (el.clientHeight > 0) {
        setContainerHeight(el.clientHeight);
      }
    };
    updateContainer();
    const ro = new ResizeObserver(updateContainer);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 상단 상태바 또는 헤더 탭 시 본문 최상단으로 부드럽게 스크롤 이동
  useEffect(() => {
    const handleScrollToTop = () => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };
    window.addEventListener('scroll-to-top', handleScrollToTop);
    return () => window.removeEventListener('scroll-to-top', handleScrollToTop);
  }, []);

  // 컨텐츠(필기 스트로크, 스티커, 텍스트)의 가장 아래쪽 Y 좌표 계산 (실제 렌더링 픽셀)
  const contentMaxBottomPx = useMemo(() => {
    let maxY = 0;
    (activeStickers || []).forEach((s) => {
      if (!s) return;
      const isTape = s.category === 'tape' || s.type === 'tape';
      const isPhoto = s.isPhoto || s.type === 'photo';
      const bottom = isPhoto
        ? normalizePhotoLayout(s, CANONICAL_WIDTH).visualBottom * scaleRatio
        : ((s.y || 0) + (s.height || (isTape ? 32 : 60)) * (s.scale || 1)) * scaleRatio;
      if (bottom > maxY) maxY = bottom;
    });

    (activeTextBlocks || []).forEach((t) => {
      if (!t || !t.text || t.text.trim().length === 0) return;
      const mountedEl = textareaRefs.current?.[t.id];
      if (mountedEl && mountedEl.offsetHeight > 0) {
        const bottom = (t.y || 0) * scaleRatio + (mountedEl.offsetHeight + 16) * (t.scale || 1);
        if (bottom > maxY) maxY = bottom;
        return;
      }
      const text = t.text;
      const fontSz = t.fontSize || 18;
      const blockW = Math.max(40, (t.width || CANONICAL_WIDTH) - 14);
      const lineCount = text.split('\n').reduce((acc, line) => {
        const estWrapped = Math.max(1, Math.ceil((line.length * fontSz * 0.92) / blockW));
        return acc + estWrapped;
      }, 0);
      const approxLineH = Math.max(24, Math.round(fontSz * 1.5));
      const approxHeight = Math.max(36, lineCount * approxLineH + 16) * (t.scale || 1);
      const bottom = ((t.y || 0) + approxHeight) * scaleRatio;
      if (bottom > maxY) maxY = bottom;
    });

    (activeStrokes || []).forEach((stroke) => {
      if (!stroke || stroke.tool === 'eraser') return;
      (stroke.points || []).forEach((pt) => {
        if (!pt) return;
        const bottom = pt.y * scaleRatio;
        if (bottom > maxY) maxY = bottom;
      });
    });
    return maxY;
  }, [activeStickers, activeTextBlocks, activeStrokes, scaleRatio]);

  // 뷰 모드에서 실제 컨텐츠가 화면 가시 영역을 벗어나는지 여부 판별 (미초과 시 세로 스크롤 완전 방지)
  const isContentOverflowing = useMemo(() => {
    if (!isViewMode) return true;
    const availableH = containerHeight > 0 ? containerHeight : 550;
    return contentMaxBottomPx > availableH;
  }, [isViewMode, containerHeight, contentMaxBottomPx]);

  // 모바일/태블릿 가상 키보드 높이 감지 (툴바가 키보드 위로 올라오도록 오프셋 계산)
  const [keyboardOffset, setKeyboardOffset] = useState(0);

  // 속지 최소 높이 동적 계산:
  // 1) 뷰 모드에서는 컨텐츠가 넘치지 않으면 가시 높이에 맞추고, 넘칠 때만 필요한 만큼 확장
  // 2) 편집 모드에서는 하단 플로팅 툴바 및 가상 키보드 위로 스크롤 가능하도록 여유 여백(+380px) 확보
  const paperHeightPx = useMemo(() => {
    if (isViewMode) {
      if (!isContentOverflowing) {
        return containerHeight > 0 ? containerHeight : 550;
      }
      return Math.round(contentMaxBottomPx + 40);
    }
    const extraBottom = keyboardOffset > 0 ? 460 : 380;
    const baseMin = (containerHeight > 0 ? containerHeight : 700) + extraBottom;
    const contentNeeded = contentMaxBottomPx > 0 ? contentMaxBottomPx + extraBottom : 0;
    return Math.round(Math.max(baseMin, contentNeeded));
  }, [isViewMode, isContentOverflowing, containerHeight, contentMaxBottomPx, keyboardOffset]);

  // 이벤트 리스너 및 타이머 내 최신 상태 동기화용 refs
  const selectedTextIdRef = useRef(selectedTextId);
  useEffect(() => { selectedTextIdRef.current = selectedTextId; }, [selectedTextId]);
  const textBlocksRef = useRef(textBlocks);
  useEffect(() => { textBlocksRef.current = textBlocks; }, [textBlocks]);
  const scaleRatioRef = useRef(scaleRatio);
  useEffect(() => { scaleRatioRef.current = scaleRatio; }, [scaleRatio]);
  const keyboardOffsetRef = useRef(keyboardOffset);
  useEffect(() => { keyboardOffsetRef.current = keyboardOffset; }, [keyboardOffset]);

  // 폴라로이드 하단 텍스트 입력 시 자동 스크롤 및 입력 완료 시 원 위치 복원 관리
  const [isEditingPhotoCaption, setIsEditingPhotoCaption] = useState(false);
  const isEditingPhotoCaptionRef = useRef(false);
  const prePhotoCaptionScrollTopRef = useRef(null);
  const photoCaptionTargetRef = useRef(null);
  const prevKeyboardActiveRef = useRef(false);

  const ensurePhotoCaptionVisible = useCallback((options = {}) => {
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl) return;
    const targetEl =
      photoCaptionTargetRef.current ||
      canvasContainerRef.current?.querySelector('.diary-photo-chin');
    if (!targetEl) return;

    const scrollRect = scrollEl.getBoundingClientRect();
    const targetRect = targetEl.getBoundingClientRect();
    if (targetRect.height <= 0) return;

    const currentScrollTop = scrollEl.scrollTop;
    const chinTopInScroll = (targetRect.top - scrollRect.top) + currentScrollTop;
    const chinBottomInScroll = (targetRect.bottom - scrollRect.top) + currentScrollTop;

    const toolbarRect = bottomToolbarRef.current?.getBoundingClientRect();
    const toolbarGap = 12;
    const kbOffset = keyboardOffsetRef.current || 0;
    const safeVisibleHeight =
      toolbarRect && toolbarRect.height > 0 && toolbarRect.top > scrollRect.top + 80
        ? Math.max(80, Math.round(toolbarRect.top - scrollRect.top - toolbarGap))
        : Math.max(80, scrollEl.clientHeight - (kbOffset > 0 ? 74 : 136));

    let nextScrollTop = null;
    if (chinBottomInScroll > currentScrollTop + safeVisibleHeight) {
      nextScrollTop = Math.max(0, Math.round(chinBottomInScroll - safeVisibleHeight));
    } else if (chinTopInScroll < currentScrollTop + 12) {
      nextScrollTop = Math.max(0, Math.round(chinTopInScroll - 16));
    }

    if (nextScrollTop !== null && Math.abs(nextScrollTop - currentScrollTop) >= 1) {
      if (options.instant) {
        scrollEl.scrollTop = nextScrollTop;
      } else {
        scrollEl.scrollTo({ top: nextScrollTop, behavior: 'smooth' });
      }
    }

    if (!document.body?.classList.contains('is-list-view')) {
      if (window.scrollY > 2 || window.scrollX > 2) {
        window.scrollTo(0, 0);
      }
    }
  }, []);

  const handlePhotoCaptionEditStart = useCallback((targetEl) => {
    if (!isEditingPhotoCaptionRef.current && prePhotoCaptionScrollTopRef.current === null) {
      prePhotoCaptionScrollTopRef.current = scrollContainerRef.current
        ? scrollContainerRef.current.scrollTop
        : 0;
    }
    isEditingPhotoCaptionRef.current = true;
    setIsEditingPhotoCaption(true);
    if (targetEl) {
      photoCaptionTargetRef.current = targetEl;
    }
    setTimeout(() => ensurePhotoCaptionVisible(), 60);
    setTimeout(() => ensurePhotoCaptionVisible(), 220);
    setTimeout(() => ensurePhotoCaptionVisible(), 400);
  }, [ensurePhotoCaptionVisible]);

  const handlePhotoCaptionEditEnd = useCallback(() => {
    const savedScrollTop = prePhotoCaptionScrollTopRef.current;
    isEditingPhotoCaptionRef.current = false;
    setIsEditingPhotoCaption(false);
    photoCaptionTargetRef.current = null;
    prePhotoCaptionScrollTopRef.current = null;

    if (typeof savedScrollTop === 'number') {
      setTimeout(() => {
        const scrollEl = scrollContainerRef.current;
        if (scrollEl) {
          scrollEl.scrollTo({
            top: Math.max(0, savedScrollTop),
            behavior: 'smooth',
          });
        }
      }, 120);
    }
  }, []);

  // 캐럿(커서) Y 좌표를 정확히 계산하기 위한 숨김 미러 요소 ref
  const caretMirrorRef = useRef(null);
  useEffect(() => {
    return () => {
      if (caretMirrorRef.current && caretMirrorRef.current.parentNode) {
        caretMirrorRef.current.parentNode.removeChild(caretMirrorRef.current);
        caretMirrorRef.current = null;
      }
    };
  }, []);

  // textarea 내부 현재 커서(캐럿) 및 글상자 하단의 스크롤 컨테이너 기준 Y 좌표 계산
  const getCaretYBounds = useCallback((textareaEl, scrollEl, fallbackTopPx, blockScale = 1) => {
    const computed = window.getComputedStyle(textareaEl);
    const lineHeightPx = parseFloat(computed.lineHeight) || (parseFloat(computed.fontSize) || 18) * 1.5;
    const totalH = Math.max(textareaEl.offsetHeight, textareaEl.scrollHeight);
    const val = textareaEl.value || '';
    const selEnd = typeof textareaEl.selectionEnd === 'number' ? textareaEl.selectionEnd : val.length;

    // 실제 렌더링된 글상자 래퍼의 스크롤 좌표계 기준 상단/하단 Y 좌표 계산
    const wrapperEl = textareaEl.parentElement;
    let boxTopPx = fallbackTopPx;
    let boxBottomPx = fallbackTopPx + (totalH + 14) * blockScale;
    if (scrollEl && wrapperEl) {
      const scrollRect = scrollEl.getBoundingClientRect();
      const wrapperRect = wrapperEl.getBoundingClientRect();
      if (wrapperRect.height > 0) {
        boxTopPx = (wrapperRect.top - scrollRect.top) + scrollEl.scrollTop;
        boxBottomPx = (wrapperRect.bottom - scrollRect.top) + scrollEl.scrollTop;
      }
    }

    // 1) 문장 끝(가장 흔한 연속 타이핑/삭제 상태)인 경우 글상자 실제 바닥선을 바로 사용
    if (selEnd >= val.length) {
      const topY = Math.max(boxTopPx, boxBottomPx - (lineHeightPx * 1.4) * blockScale);
      return { caretTopPx: topY, caretBottomPx: boxBottomPx, boxBottomPx };
    }

    // 2) 본문 중간 수정 중인 경우: 미러 div로 정확한 커서 줄 위치 계산
    let mirror = caretMirrorRef.current;
    if (!mirror) {
      mirror = document.createElement('div');
      mirror.style.position = 'fixed';
      mirror.style.top = '-99999px';
      mirror.style.left = '-99999px';
      mirror.style.visibility = 'hidden';
      mirror.style.pointerEvents = 'none';
      document.body.appendChild(mirror);
      caretMirrorRef.current = mirror;
    }

    mirror.style.boxSizing = 'border-box';
    mirror.style.width = `${textareaEl.clientWidth}px`;
    mirror.style.fontFamily = computed.fontFamily;
    mirror.style.fontSize = computed.fontSize;
    mirror.style.fontWeight = computed.fontWeight;
    mirror.style.lineHeight = computed.lineHeight;
    mirror.style.letterSpacing = computed.letterSpacing;
    mirror.style.padding = computed.padding;
    mirror.style.whiteSpace = 'pre-wrap';
    mirror.style.overflowWrap = 'break-word';
    mirror.style.wordBreak = 'break-word';

    const beforeText = val.slice(0, selEnd);
    mirror.textContent = beforeText + '\u200b';
    const caretHeightFromTop = Math.max(lineHeightPx, mirror.scrollHeight);
    const bottomY = Math.min(boxBottomPx, boxTopPx + (caretHeightFromTop + 10) * blockScale);
    const topY = Math.max(boxTopPx, bottomY - (lineHeightPx * 1.4) * blockScale);
    return { caretTopPx: topY, caretBottomPx: bottomY, boxBottomPx };
  }, []);

  // 선택/편집 중인 글상자 및 현재 입력 커서(캐럿)가 가상 키보드나 하단 툴바에 가려지지 않도록 자동 스크롤
  // 모든 동적 값은 ref를 통해 참조하므로 함수 참조가 영구적으로 불변(stable) 유지됨
  const ensureTextBlockVisible = useCallback((blockId, options = {}) => {
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl) return;

    const currentBlocks = Array.isArray(textBlocksRef.current) 
      ? textBlocksRef.current 
      : (Array.isArray(textBlocks) ? textBlocks : []);
    const block = currentBlocks.find(b => b && b.id === blockId);
    if (!block) return;

    const sRatio = scaleRatioRef.current || 1;
    const kbOffset = keyboardOffsetRef.current || 0;
    const blockScale = block.scale || 1;

    const topPx = Math.round((block.y || 0) * sRatio);
    const textareaEl = textareaRefs.current ? textareaRefs.current[blockId] : null;
    const { caretTopPx, caretBottomPx, boxBottomPx } = textareaEl
      ? getCaretYBounds(textareaEl, scrollEl, topPx, blockScale)
      : {
          caretTopPx: topPx,
          caretBottomPx: topPx + Math.max(32, Math.round(36 * sRatio)),
          boxBottomPx: topPx + Math.max(32, Math.round(36 * sRatio)),
        };

    const currentScrollTop = scrollEl.scrollTop;
    const containerH = scrollEl.clientHeight;
    const scrollRect = scrollEl.getBoundingClientRect();

    // 실제 하단 플로팅 툴바 상단 경계를 측정해 툴바 바로 위 8px을 기준점으로 설정
    // (기존 대비 약 한 줄 아래에서 스크롤이 시작되도록 타이트하게 보정)
    const toolbarRect = bottomToolbarRef.current?.getBoundingClientRect();
    const toolbarGap = 8;
    const safeVisibleHeight =
      toolbarRect && toolbarRect.height > 0 && toolbarRect.top > scrollRect.top + 80
        ? Math.max(80, Math.round(toolbarRect.top - scrollRect.top - toolbarGap))
        : Math.max(80, containerH - (kbOffset > 0 ? 70 : 126));

    const desiredCaretScroll = Math.max(0, Math.round(caretBottomPx - safeVisibleHeight));
    const desiredBoxBottomScroll = Math.max(0, Math.round(boxBottomPx - safeVisibleHeight));

    let targetScroll = null;

    // 1) 현재 입력 줄(캐럿) 하단이 툴바/키보드 기준선 아래로 내려간 경우 -> 기준선에 맞춰 아래로 스크롤
    if (caretBottomPx > currentScrollTop + safeVisibleHeight) {
      targetScroll = desiredCaretScroll;
    }
    // 2) 자동 스크롤 이후 텍스트를 지워 글상자 세로 끝점이 기준선보다 위로 올라간 경우
    //    -> 상단 날짜 영역에 붙지 않도록 길게 작성할 때의 하단 기준점에 맞춰 스크롤을 되감음
    else if (currentScrollTop > desiredBoxBottomScroll) {
      targetScroll = desiredBoxBottomScroll;
    }

    // 3) 위 보정 후에도(또는 커서를 위로 이동해) 현재 입력 줄 상단이 상단 헤더 뒤로 가려진 경우 노출
    const effectiveScrollTop = targetScroll !== null ? targetScroll : currentScrollTop;
    if (caretTopPx < effectiveScrollTop + 10) {
      targetScroll = Math.max(0, Math.round(caretTopPx - 14));
    }

    if (targetScroll !== null && Math.abs(targetScroll - currentScrollTop) >= 1) {
      if (options.instant) {
        scrollEl.scrollTop = targetScroll;
      } else {
        scrollEl.scrollTo({
          top: targetScroll,
          behavior: 'smooth'
        });
      }
    }

    if (!document.body?.classList.contains('is-list-view')) {
      if (window.scrollY > 2 || window.scrollX > 2) {
        window.scrollTo(0, 0);
      }
    }
  }, [getCaretYBounds]);

  useEffect(() => {
    const vv = window.visualViewport;

    const updateKeyboardPosition = () => {
      // 목록 뷰(is-list-view) 또는 외부 모달(다이어리명 변경 팝업 등)이 열려 있을 때는 에디터 키보드 보정 중단
      if (document.body?.classList.contains('is-list-view') || document.querySelector('.diary-rename-modal')) {
        return;
      }

      // iOS Safari에서 창 스크롤이 발생했을 경우 즉시 0으로 원복하여 상단 바 잘림 및 위치 어긋남 방지
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
      if (document.body && document.body.scrollTop !== 0) {
        document.body.scrollTop = 0;
      }
      if (document.documentElement && document.documentElement.scrollTop !== 0) {
        document.documentElement.scrollTop = 0;
      }

      if (!window.visualViewport) {
        setKeyboardOffset(0);
        return;
      }

      const viewport = window.visualViewport;
      // 1) 뷰포트 높이 차이로 키보드 활성화 여부 감지
      // window.innerHeight (전체 화면 높이) - viewport.height (실제 보이는 뷰포트 높이)
      const rawDiff = window.innerHeight - viewport.height;

      // 2) 가상 키보드는 최소 150px 이상 (아이폰/아이패드/안드로이드 기준 200~380px)
      // 주소창 최소화 등의 60px 이하 미세 변화는 키보드로 간주하지 않음
      const isKeyboardActive = rawDiff > 60;
      const calculatedOffset = isKeyboardActive ? Math.round(rawDiff) : 0;

      const wasKeyboardActive = prevKeyboardActiveRef.current;
      prevKeyboardActiveRef.current = isKeyboardActive;
      setKeyboardOffset(calculatedOffset);

      if (isKeyboardActive && selectedTextIdRef.current) {
        const tid = selectedTextIdRef.current;
        setTimeout(() => ensureTextBlockVisible(tid), 60);
        setTimeout(() => ensureTextBlockVisible(tid), 200);
      }
      if (isKeyboardActive && isEditingPhotoCaptionRef.current) {
        setTimeout(() => ensurePhotoCaptionVisible(), 60);
        setTimeout(() => ensurePhotoCaptionVisible(), 200);
      }
      if (wasKeyboardActive && !isKeyboardActive && prePhotoCaptionScrollTopRef.current !== null && !isEditingPhotoCaptionRef.current) {
        handlePhotoCaptionEditEnd();
      }
    };

    updateKeyboardPosition();

    if (vv) {
      vv.addEventListener('resize', updateKeyboardPosition);
      vv.addEventListener('scroll', updateKeyboardPosition);
    }
    window.addEventListener('resize', updateKeyboardPosition);
    window.addEventListener('scroll', updateKeyboardPosition);

    // 포커스 진입/이탈 시 iOS 키보드 슬라이드 애니메이션(300ms)에 맞춘 다단계 오프셋 보정
    const handleFocusIn = (e) => {
      if (!editorRootRef.current?.contains(e.target)) return;
      if (e.target && (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT')) {
        updateKeyboardPosition();
        setTimeout(updateKeyboardPosition, 50);
        setTimeout(updateKeyboardPosition, 150);
        setTimeout(updateKeyboardPosition, 300);
        setTimeout(updateKeyboardPosition, 500);

        if (selectedTextIdRef.current) {
          const tid = selectedTextIdRef.current;
          setTimeout(() => ensureTextBlockVisible(tid), 80);
          setTimeout(() => ensureTextBlockVisible(tid), 250);
          setTimeout(() => ensureTextBlockVisible(tid), 450);
        }
        if (isEditingPhotoCaptionRef.current || e.target.classList?.contains('diary-photo-caption-input')) {
          setTimeout(() => ensurePhotoCaptionVisible(), 80);
          setTimeout(() => ensurePhotoCaptionVisible(), 260);
          setTimeout(() => ensurePhotoCaptionVisible(), 450);
        }
      }
    };

    const handleFocusOut = () => {
      setTimeout(updateKeyboardPosition, 50);
      setTimeout(updateKeyboardPosition, 200);
      setTimeout(updateKeyboardPosition, 400);
    };

    window.addEventListener('focusin', handleFocusIn);
    window.addEventListener('focusout', handleFocusOut);

    return () => {
      if (vv) {
        vv.removeEventListener('resize', updateKeyboardPosition);
        vv.removeEventListener('scroll', updateKeyboardPosition);
      }
      window.removeEventListener('resize', updateKeyboardPosition);
      window.removeEventListener('scroll', updateKeyboardPosition);
      window.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('focusout', handleFocusOut);
    };
  }, []);


  // 날짜 계산 (2026, 11.17 THU) - 뷰 모드 최신 일기 데이터 즉시 반영
  const dateObj = new Date(activeDate + 'T00:00:00');
  const validDate = isNaN(dateObj) ? new Date() : dateObj;
  const yearNum = validDate.getFullYear();
  const monthNum = String(validDate.getMonth() + 1).padStart(2, '0');
  const dayNum = String(validDate.getDate()).padStart(2, '0');
  const dayEn = DAY_NAMES_EN[validDate.getDay()] || 'MON';

  // 활성 입력 오버레이 캔버스 초기화
  const clearOverlayCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }, []);

  // 생성 순서(layerOrder) 기준 드로잉 밴드 계산 (뷰 모드 즉시 반영)
  const strokeBands = React.useMemo(
    () => buildStrokeBands(activeStrokes, activeTextBlocks, activeStickers),
    [activeStrokes, activeTextBlocks, activeStickers]
  );

  // 캔버스 크기 업데이트 (실제 렌더링된 픽셀 크기에 맞춰 해상도 & DPR 동적 동기화)
  const updateCanvasDimensions = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const dpr = window.devicePixelRatio || 1;
    const targetWidth = Math.round(rect.width * dpr);
    const targetHeight = Math.round(rect.height * dpr);

    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      clearOverlayCanvas();
    }
  }, [clearOverlayCanvas]);

  useEffect(() => {
    updateCanvasDimensions();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(updateCanvasDimensions);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [updateCanvasDimensions]);

  // 태블릿/모바일 터치 환경에서 펜 모드 중에도 2손가락 드래그 시 부드러운 화면 스크롤 지원 및 애플펜슬 롱프레스 툴팁 방지
  useEffect(() => {
    const canvas = canvasRef.current;
    const scrollEl = scrollContainerRef.current;
    if (!canvas || !scrollEl) return;

    let touchStartY = 0;
    let isTwoFingerScroll = false;

    const onTouchStart = (e) => {
      if (e.touches && e.touches.length >= 2) {
        isTwoFingerScroll = true;
        touchStartY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        isDrawingRef.current = false;
        activePointerIdRef.current = null;
        activePointerTypeRef.current = null;
        currentStrokeRef.current = null;
        clearOverlayCanvas();
      } else {
        isTwoFingerScroll = false;
        // 단일 손가락 또는 애플펜슬 필기 시 iOS Safari 롱프레스 툴팁/콜아웃(공유, 복사 등) 즉시 방지
        if (activeToolMode === 'pen' && e.cancelable) {
          e.preventDefault();
        }
      }
    };

    const onTouchMove = (e) => {
      if (isTwoFingerScroll && e.touches && e.touches.length >= 2) {
        if (e.cancelable) e.preventDefault();
        const currentY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        const deltaY = currentY - touchStartY;
        touchStartY = currentY;
        scrollEl.scrollTop -= deltaY;
      } else if (activeToolMode === 'pen' && e.cancelable) {
        // 단일 손가락 또는 애플펜슬 필기 시 기본 제스처 억제
        e.preventDefault();
      }
    };

    const onTouchEnd = (e) => {
      if (!e.touches || e.touches.length < 2) {
        isTwoFingerScroll = false;
      }
    };

    // 아이패드 애플펜슬 롱프레스 시 발생하는 Safari 컨텍스트 메뉴(공유/복사 툴팁) 캡처 단계에서 완벽 차단
    const onContextMenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      return false;
    };

    canvas.addEventListener('touchstart', onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchend', onTouchEnd);
    canvas.addEventListener('touchcancel', onTouchEnd);
    canvas.addEventListener('contextmenu', onContextMenu, { capture: true });

    return () => {
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchEnd);
      canvas.removeEventListener('contextmenu', onContextMenu, { capture: true });
    };
  }, [clearOverlayCanvas, activeToolMode]);

  // 아이패드 및 모바일 기기에서 펜슬 필기 중 롱프레스 시 Safari 시스템 메뉴(공유/복사) 전역 차단
  useEffect(() => {
    const handleGlobalContextMenu = (e) => {
      if (activeToolMode === 'pen') {
        const target = e.target;
        if (editorRootRef.current && editorRootRef.current.contains(target)) {
          if (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA') {
            e.preventDefault();
            e.stopPropagation();
            return false;
          }
        }
      }
    };

    window.addEventListener('contextmenu', handleGlobalContextMenu, { capture: true });
    return () => {
      window.removeEventListener('contextmenu', handleGlobalContextMenu, { capture: true });
    };
  }, [activeToolMode]);

  // 좌표 계산 (반응형 찌그러짐 방지: 가로 너비 기준 uniformScale로 x, y 모두 동일 배율 역변환)
  const getCoordinates = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };

    const rect = canvas.getBoundingClientRect();
    const clientX = e.clientX !== undefined ? e.clientX : (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
    const clientY = e.clientY !== undefined ? e.clientY : (e.touches && e.touches[0] ? e.touches[0].clientY : 0);

    const uniformScale = rect.width > 0 ? rect.width / CANONICAL_WIDTH : 1;

    const x = (clientX - rect.left) / uniformScale;
    const y = (clientY - rect.top) / uniformScale;
    const maxCanonicalY = rect.height > 0 && uniformScale > 0 ? rect.height / uniformScale : CANONICAL_HEIGHT;

    return {
      x: Math.max(0, Math.min(CANONICAL_WIDTH, x)),
      y: Math.max(0, Math.min(maxCanonicalY, y)),
    };
  };

  // 드로잉 이벤트 (아이패드 애플펜슬 필기 및 모바일/스마트폰 손가락 손글씨 입력 완벽 지원)
  const handlePointerDown = (e) => {
    if (isViewMode || activeToolMode !== 'pen') return;

    // 이미 특정 포인터로 스트로크를 그리는 중인 경우 다른 멀티터치 간섭 차단
    if (isDrawingRef.current && activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
      return;
    }

    const isPen = e.pointerType === 'pen';
    const isTouch = e.pointerType === 'touch';

    if (isPen) {
      lastPenTimeRef.current = Date.now();
    }

    // 스마트 팜 리젝션 (Palm Rejection):
    if (isTouch) {
      // 1) 애플펜슬로 필기 중인 도중에 화면에 닿는 손바닥 터치는 100% 무시
      if (isDrawingRef.current && activePointerTypeRef.current === 'pen') {
        return;
      }

      // 2) 최근(1.2초 이내) 애플펜슬을 사용한 상태(아이패드 등)에서 발생하는 손바닥 접촉 차단
      if (Date.now() - lastPenTimeRef.current < 1200) {
        return;
      }

      // 3) 손바닥(Palm) 면적 기반 필터링:
      // 스마트폰이나 태블릿에서 일반 손가락 끝(Fingertip) 필기 터치는 접촉 폭이 약 25~45px 범위입니다.
      // 반면 화면에 닿은 손바닥/손날 면적은 70px 이상으로 매우 넓습니다.
      const contactW = e.width || 0;
      const contactH = e.height || 0;
      const isPalmContact =
        (contactW > 65 && contactH > 65) ||
        contactW > 85 ||
        contactH > 85;

      if (isPalmContact) {
        return;
      }
    }

    if (e.cancelable) {
      e.preventDefault();
    }
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (e.target.setPointerCapture && e.pointerId) {
      try {
        e.target.setPointerCapture(e.pointerId);
      } catch (err) {}
    }

    activePointerIdRef.current = e.pointerId;
    activePointerTypeRef.current = e.pointerType;

    const { x, y } = getCoordinates(e);

    isDrawingRef.current = true;
    currentStrokeRef.current = {
      tool: activePenTool,
      color: penColor,
      size: penSize,
      layerOrder: getNextLayerOrder(),
      points: [{ x, y }]
    };

    // 점 찍기(단일 탭) 시 오버레이 캔버스에 즉각적인 시각 피드백 렌더링
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const uniformScale = rect.width > 0 ? rect.width / CANONICAL_WIDTH : 1;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr * uniformScale, dpr * uniformScale);

    if (activePenTool === 'eraser') {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(250, 250, 250, 0.85)';
    } else if (activePenTool === 'highlighter') {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = penColor;
      ctx.globalAlpha = 0.35;
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = penColor;
      ctx.globalAlpha = activePenTool === 'pencil' ? 0.8 : 1.0;
    }

    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.6, penSize / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const handlePointerMove = (e) => {
    if (!isDrawingRef.current || activeToolMode !== 'pen') return;
    if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return;

    if (e.pointerType === 'pen') {
      lastPenTimeRef.current = Date.now();
    }

    if (e.cancelable) {
      e.preventDefault();
    }
    const canvas = canvasRef.current;
    if (!canvas || !currentStrokeRef.current) return;

    // 애플펜슬 고주파수 Coalesced Events 지원 (지원 브라우저에서 중간 지점 누락 방지)
    const events = (typeof e.getCoalescedEvents === 'function' && e.getCoalescedEvents().length > 0)
      ? e.getCoalescedEvents()
      : [e];

    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    // 세로 찌그러짐 방지: 가로 너비 기준의 균일 정비율 스케일링
    const uniformScale = rect.width > 0 ? rect.width / CANONICAL_WIDTH : 1;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr * uniformScale, dpr * uniformScale);

    if (activePenTool === 'eraser') {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = 'rgba(250, 250, 250, 0.85)';
      ctx.lineWidth = penSize;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    } else if (activePenTool === 'highlighter') {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = penColor;
      ctx.lineWidth = penSize;
      ctx.globalAlpha = 0.35;
      ctx.lineCap = 'square';
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = penColor;
      ctx.lineWidth = penSize;
      ctx.globalAlpha = activePenTool === 'pencil' ? 0.8 : 1.0;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    }

    const pts = currentStrokeRef.current.points;

    for (let i = 0; i < events.length; i++) {
      const { x: rawX, y: rawY } = getCoordinates(events[i]);
      const lastPt = pts[pts.length - 1];

      // 1. 미세 센서 노이즈/손떨림 필터링: 직전 좌표와 거리가 1.2px 미만인 미세한 지터는 제외
      const dist = Math.hypot(rawX - lastPt.x, rawY - lastPt.y);
      if (dist < 1.2) continue;

      // 2. 가중 지수 이동 평균(EMA)으로 고주파 떨림을 매끄럽게 흡수
      const smoothedX = lastPt.x * 0.2 + rawX * 0.8;
      const smoothedY = lastPt.y * 0.2 + rawY * 0.8;

      pts.push({ x: smoothedX, y: smoothedY });

      // 3. 실시간 2차 베지어 곡선(Midpoint Quadratic Curve) 렌더링으로 직선 꺾임/지터 원천 제거
      if (pts.length === 2) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(pts[1].x, pts[1].y);
        ctx.stroke();
      } else if (pts.length > 2) {
        const p0 = pts[pts.length - 3];
        const p1 = pts[pts.length - 2];
        const p2 = pts[pts.length - 1];

        const mid1 = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
        const mid2 = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };

        ctx.beginPath();
        ctx.moveTo(mid1.x, mid1.y);
        ctx.quadraticCurveTo(p1.x, p1.y, mid2.x, mid2.y);
        ctx.stroke();
      }
    }

    ctx.restore();
  };

  const handlePointerUp = (e) => {
    if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return;
    if (!isDrawingRef.current || activeToolMode !== 'pen') return;
    if (e.cancelable) {
      e.preventDefault();
    }
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    activePointerTypeRef.current = null;

    if (e.target.releasePointerCapture && e.pointerId) {
      try {
        e.target.releasePointerCapture(e.pointerId);
      } catch (err) {}
    }

    clearOverlayCanvas();

    if (currentStrokeRef.current) {
      const pts = currentStrokeRef.current.points;
      // 점(Dot)을 찍은 경우에도 정상 보존되도록 단일 점을 최소 2점으로 확장
      if (pts.length === 1) {
        pts.push({ x: pts[0].x + 0.1, y: pts[0].y + 0.1 });
      }

      if (pts.length >= 2) {
        const newHistory = strokesHistory.slice(0, historyIndex + 1);
        newHistory.push(currentStrokeRef.current);
        setStrokesHistory(newHistory);
        setHistoryIndex(newHistory.length - 1);
      }
    }
    currentStrokeRef.current = null;
  };

  const handleUndo = () => {
    if (historyIndex >= 0) setHistoryIndex(historyIndex - 1);
  };

  const handleRedo = () => {
    if (historyIndex < strokesHistory.length - 1) setHistoryIndex(historyIndex + 1);
  };

  const handleClearStrokes = () => {
    if (strokesHistory.length === 0) return;
    if (confirm('손글씨와 드로잉을 모두 지우시겠습니까?')) {
      setStrokesHistory([]);
      setHistoryIndex(-1);
    }
  };

  // 펜 컬러 피커에서 새 색상 선택 시 (펜 전용 - 글상자 색상에 영향 없음)
  const handleCustomColorChange = (e) => {
    const selectedHex = e.target.value;
    setCustomColor(selectedHex);
    setPenColor(selectedHex);
  };

  // 글상자 전용 텍스트 컬러 선택 (만년필 컬러와 완전히 독립)
  const handleSelectTextColor = (selectedHex) => {
    setTextColor(selectedHex);
    if (selectedTextId) {
      updateTextBlock(selectedTextId, { color: selectedHex });
    }
  };

  const handleTextCustomColorChange = (e) => {
    const selectedHex = e.target.value;
    setTextCustomColor(selectedHex);
    handleSelectTextColor(selectedHex);
  };

  // 텍스트 블록 생성 (드로잉이 있다면 드로잉이 끝나는 Y축 시점에 생성, 기본 폰트: 16px, 가로: 100%)
  const handleAddTextBlock = () => {
    const sRatio = scaleRatioRef.current || scaleRatio || 1;
    const canvasRect = canvasContainerRef.current?.getBoundingClientRect() || null;

    // 0-1) 첨부된 폴라로이드 사진의 바닥 Y 좌표 계산 (사진이 있는 경우 새 글상자는 반드시 사진 아래에 배치)
    let maxPhotoBottomY = 0;
    const photoStickers = (stickers || []).filter((s) => s && (s.isPhoto || s.type === 'photo'));
    if (photoStickers.length > 0) {
      const domPhotoEl = canvasContainerRef.current?.querySelector('.canvas-sticker-category-photo');
      if (domPhotoEl && canvasRect) {
        const photoRect = domPhotoEl.getBoundingClientRect();
        if (photoRect.height > 0) {
          maxPhotoBottomY = Math.max(maxPhotoBottomY, (photoRect.bottom - canvasRect.top) / sRatio);
        }
      }
      photoStickers.forEach((p) => {
        const layout = normalizePhotoLayout(p, CANONICAL_WIDTH);
        const estBottom = layout.visualBottom;
        if (estBottom > maxPhotoBottomY) {
          maxPhotoBottomY = estBottom;
        }
      });
    }

    // 0) 이미 내용이 미입력된 빈 글상자가 있다면 재사용하되, 사진 위에 겹쳐 있다면 사진 아래로 이동 후 포커스
    const selectedBlock = textBlocks.find(tb => tb.id === selectedTextId);
    const isSelectedEmpty = selectedBlock && (!selectedBlock.text || selectedBlock.text.trim().length === 0);

    // 현재 선택된 빈 글상자가 있으면 우선 재사용, 없으면 가장 마지막(최신) 빈 글상자 재사용
    const existingEmptyBlock = isSelectedEmpty 
      ? selectedBlock 
      : [...textBlocks].reverse().find(tb => !tb.text || tb.text.trim().length === 0);

    if (existingEmptyBlock) {
      // 혹시 여러 개의 빈 글상자가 중복 생성되어 있었다면 하나만 남기고 정리
      const cleanedBlocks = textBlocks.filter(
        tb => tb.id === existingEmptyBlock.id || (tb.text && tb.text.trim().length > 0)
      );
      const nextColor = textColor && existingEmptyBlock.color !== textColor ? textColor : existingEmptyBlock.color;
      const minBelowPhotoY = maxPhotoBottomY > 0 ? Math.ceil(maxPhotoBottomY + 14) : 0;
      const resolvedEmptyY =
        minBelowPhotoY > 0 && (existingEmptyBlock.y || 0) < minBelowPhotoY
          ? minBelowPhotoY
          : existingEmptyBlock.y;

      const nextBlocks = cleanedBlocks.map((tb) =>
        tb.id === existingEmptyBlock.id ? { ...tb, color: nextColor, y: resolvedEmptyY } : tb
      );
      textBlocksRef.current = nextBlocks;
      selectedTextIdRef.current = existingEmptyBlock.id;

      // flushSync로 DOM 업데이트를 동기 완료한 직후 즉시 focus() 호출 (iOS Safari/모바일 가상 키보드 즉시 활성화 보장)
      flushSync(() => {
        if (
          cleanedBlocks.length !== textBlocks.length ||
          nextColor !== existingEmptyBlock.color ||
          resolvedEmptyY !== existingEmptyBlock.y
        ) {
          setTextBlocks(nextBlocks);
        }
        setSelectedTextId(existingEmptyBlock.id);
        setSelectedStickerId(null);
        setActiveToolMode('text');
      });

      const textareaEl = textareaRefs.current?.[existingEmptyBlock.id];
      if (textareaEl) {
        textareaEl.focus({ preventScroll: true });
        try {
          const len = textareaEl.value.length;
          textareaEl.setSelectionRange(len, len);
        } catch {}
      }

      ensureTextBlockVisible(existingEmptyBlock.id);
      setTimeout(() => ensureTextBlockVisible(existingEmptyBlock.id), 80);
      setTimeout(() => ensureTextBlockVisible(existingEmptyBlock.id), 250);
      setTimeout(() => ensureTextBlockVisible(existingEmptyBlock.id), 450);
      return;
    }

    // 1) 활성 드로잉(손글씨/펜) 중 가장 아래쪽(최대 Y축) 좌표 탐색
    const activeStrokes = strokesHistory.slice(0, historyIndex + 1);
    let maxDrawingY = 0;
    activeStrokes.forEach((stroke) => {
      if (stroke.tool === 'eraser') return;
      (stroke.points || []).forEach((pt) => {
        if (typeof pt.y === 'number' && pt.y > maxDrawingY) {
          maxDrawingY = pt.y;
        }
      });
    });

    // 2) 내용이 있는 기존 텍스트 블록들의 실제 렌더링된 바닥 Y 좌표 계산 (여러 줄·자동 줄바꿈 겹침 완전 방지)
    const nonEmptyBlocks = textBlocks.filter((tb) => tb.text && tb.text.trim().length > 0);
    let maxTextBottomY = 0;

    nonEmptyBlocks.forEach((tb) => {
      let bottomCanonical = 0;
      const taEl = textareaRefs.current?.[tb.id];
      const wrapperEl = taEl?.parentElement;

      if (wrapperEl && canvasRect) {
        const wrapperRect = wrapperEl.getBoundingClientRect();
        if (wrapperRect.height > 0) {
          bottomCanonical = (wrapperRect.bottom - canvasRect.top) / sRatio;
        }
      } else if (taEl) {
        const renderedH = Math.max(taEl.offsetHeight, taEl.scrollHeight) + 14;
        bottomCanonical = (tb.y || 0) + (renderedH * (tb.scale || 1)) / sRatio;
      }

      if (bottomCanonical <= 0) {
        // DOM 참조가 없을 때 폴백: 자동 줄바꿈과 기본 3줄 높이·패딩을 함께 고려
        const fontSize = tb.fontSize || 18;
        const boxWidth = typeof tb.width === 'number' ? tb.width : CANONICAL_WIDTH;
        const charsPerLine = Math.max(8, Math.floor((boxWidth - 14) / (fontSize * 0.85)));
        const lines = (tb.text || '').split('\n');
        let visualLines = 0;
        lines.forEach((line) => {
          visualLines += Math.max(1, Math.ceil((line.length || 1) / charsPerLine));
        });
        const approxHeight = (Math.max(fontSize * 1.5 * 3, visualLines * fontSize * 1.5) + 14) * (tb.scale || 1);
        bottomCanonical = (tb.y || 0) + approxHeight;
      }

      if (bottomCanonical > maxTextBottomY) {
        maxTextBottomY = bottomCanonical;
      }
    });

    let newY = 6;
    if (maxDrawingY > 0) {
      // 드로잉이 끝나는 시점 바로 아래에 생성 (기존보다 한 칸 위로 타이트하게 배치)
      newY = Math.max(6, Math.ceil(maxDrawingY + 4));
      // 만약 이미 그 아래에 작성된 글상자가 있다면 겹치지 않게 그 아래로 배치
      if (maxTextBottomY > newY) {
        newY = Math.max(6, Math.ceil(maxTextBottomY + 8));
      }
    } else {
      if (maxTextBottomY > 0) {
        newY = Math.max(6, Math.ceil(maxTextBottomY + 8));
      } else {
        newY = 6;
      }
    }
    // 사진이 있는 경우 새로운 글상자는 반드시 사진 아래에 배치
    if (maxPhotoBottomY > 0) {
      newY = Math.max(newY, Math.ceil(maxPhotoBottomY + 14));
    }

    const newId = `t-${Date.now()}`;
    const resolvedFontFamily = editorPrefs?.defaultFontFamily || "'Paperlogy', sans-serif";
    const matchedDefaultFont = FONTS.find((f) => f.family === resolvedFontFamily);
    const resolvedFontWeight =
      matchedDefaultFont?.weight || (resolvedFontFamily.includes('Paperlogy') ? 600 : 'normal');
    const resolvedFontSize = Number(editorPrefs?.defaultFontSize) || 18;
    const newBlock = {
      id: newId,
      text: '',
      fontFamily: resolvedFontFamily,
      fontWeight: resolvedFontWeight,
      fontSize: resolvedFontSize,
      color: textColor || '#111111',
      textAlign: 'left',
      x: 0,
      y: newY,
      width: CANONICAL_WIDTH,
      rotation: 0,
      scale: 1,
      layerOrder: getNextLayerOrder(),
    };
    newlyCreatedBlockIdRef.current = newId;
    const nextTextBlocks = [...textBlocks.filter(tb => tb.text && tb.text.trim().length > 0), newBlock];
    textBlocksRef.current = nextTextBlocks;
    selectedTextIdRef.current = newId;

    // flushSync로 새 textarea를 사용자 클릭 제스처 스택 안에서 즉시 DOM에 마운트하고 동기 focus() 호출
    // -> iOS Safari/PWA 및 모바일 브라우저에서 1회 클릭만으로 가상 키보드 즉시 활성화
    flushSync(() => {
      setTextBlocks(nextTextBlocks);
      setSelectedTextId(newId);
      setSelectedStickerId(null);
      setActiveToolMode('text');
    });

    const textareaEl = textareaRefs.current?.[newId];
    if (textareaEl) {
      textareaEl.focus({ preventScroll: true });
      try {
        textareaEl.setSelectionRange(0, 0);
      } catch {}
    }

    if (window.scrollY > 2 || window.scrollX > 2) {
      window.scrollTo(0, 0);
    }

    // 새로 생성된 글상자(사진 아래 포함)가 키보드나 하단 툴바 뒤에 가려지지 않도록 자동 스크롤
    ensureTextBlockVisible(newId);
    setTimeout(() => ensureTextBlockVisible(newId), 80);
    setTimeout(() => ensureTextBlockVisible(newId), 250);
    setTimeout(() => ensureTextBlockVisible(newId), 450);
  };

  const updateTextBlock = (id, fields) => {
    setTextBlocks(prev => prev.map(t => t.id === id ? { ...t, ...fields } : t));
  };

  const deleteTextBlock = (id) => {
    setTextBlocks(prev => prev.filter(t => t.id !== id));
    if (selectedTextId === id) setSelectedTextId(null);
  };

  // 스티커 (꾸미기 에셋: 날씨, 스티커, 마스킹테이프 - 생성 순서 layerOrder 부여)
  const handleAddSticker = (item) => {
    const newId = `s-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newSticker = {
      id: newId,
      ...item,
      x: 120,
      y: 100,
      rotation: 0,
      scale: 1,
      layerOrder: getNextLayerOrder(),
    };
    setStickers(prev => [...prev, newSticker]);
    setSelectedStickerId(newId);
    setSelectedTextId(null);
    setActiveToolMode('sticker');
  };

  const updateSticker = (id, fields) => {
    setStickers(prev => prev.map(s => s.id === id ? { ...s, ...fields } : s));
  };

  const deleteSticker = (id) => {
    const target = (stickers || []).find((s) => s.id === id);
    if (target && (target.isPhoto || target.type === 'photo') && target.storagePath) {
      deleteDiaryPhotoFromStorage(target.storagePath);
    }
    setStickers(prev => prev.filter(s => s.id !== id));
    if (selectedStickerId === id) setSelectedStickerId(null);
  };

  // 현재 일기에 첨부된 사진 (최대 1장 제한)
  const existingPhoto = useMemo(() => {
    return (stickers || []).find((s) => s && (s.isPhoto || s.type === 'photo')) || null;
  }, [stickers]);

  // 사진 촬영 / 사진첩 파일 선택 핸들러 (최대 1장 제한: 기존 사진이 있으면 교체)
  const handlePhotoFileSelected = async (e) => {
    const file = e?.target?.files?.[0];
    if (e?.target) {
      e.target.value = '';
    }
    if (!file) return;

    if (!file.type.startsWith('image/') && !/\.(heic|heif|jpg|jpeg|png|webp|gif)$/i.test(file.name || '')) {
      showToast('이미지 파일만 첨부할 수 있습니다.');
      return;
    }

    setIsUploadingPhoto(true);
    setActiveToolMode('photo');
    try {
      const compressed = await compressDiaryPhoto(file);
      const uploaded = await uploadDiaryPhoto(user?.uid, compressed.blob, compressed.dataUrl);

      const PHOTO_OUTER_W = POLAROID_OUTER_CANONICAL_W; // 캔버스 가로 100% 꽉 채움 (360)
      const PHOTO_OUTER_H = POLAROID_OUTER_CANONICAL_H; // 비율 약 1 : 1.17 (422)
      const PHOTO_CENTER_X = POLAROID_CENTERED_CANONICAL_X; // 좌우 마진 0 (0)

      // 사용자 지정 기본 글꼴 & 크기 반영
      const defaultCaptionFontFamily = editorPrefs?.defaultFontFamily || "'Paperlogy', sans-serif";
      const matchedCaptionFont = FONTS.find((f) => f.family === defaultCaptionFontFamily);
      const defaultCaptionFontWeight =
        matchedCaptionFont?.weight || (defaultCaptionFontFamily.includes('Paperlogy') ? 600 : 'normal');
      const defaultCaptionFontSize = Number(editorPrefs?.defaultFontSize) || 18;

      const prevPhoto = (stickers || []).find((s) => s && (s.isPhoto || s.type === 'photo'));
      const defaultFilterPreset = getDefaultPolaroidPreset(filterLibrary);

      if (prevPhoto) {
        // 이미 1장이 첨부되어 있으면 기존 사진을 교체 (1장 제한 엄격 보장, 회전 없음)
        if (prevPhoto.storagePath && prevPhoto.storagePath !== uploaded.storagePath) {
          deleteDiaryPhotoFromStorage(prevPhoto.storagePath);
        }
        const replacedId = prevPhoto.id || `photo-${Date.now()}`;
        const replacedPhoto = {
          ...prevPhoto,
          id: replacedId,
          type: 'photo',
          isPhoto: true,
          category: 'photo',
          imageUrl: uploaded.imageUrl,
          storagePath: uploaded.storagePath || '',
          x: PHOTO_CENTER_X,
          width: PHOTO_OUTER_W,
          height: PHOTO_OUTER_H,
          rotation: 0,
          scale: 1,
          caption: prevPhoto.caption || '',
          captionFontFamily: prevPhoto.captionFontFamily || defaultCaptionFontFamily,
          captionFontWeight: prevPhoto.captionFontWeight || defaultCaptionFontWeight,
          captionFontSize: prevPhoto.captionFontSize || defaultCaptionFontSize,
          captionAlign: prevPhoto.captionAlign || 'right',
          filterPresetId: prevPhoto.filterPresetId || defaultFilterPreset.id,
          filterParams:
            prevPhoto.filterPresetId === ORIGINAL_FILTER_PRESET_ID
              ? null
              : (prevPhoto.filterParams || defaultFilterPreset.params),
          layerOrder: getNextLayerOrder(),
        };
        setStickers((prev) => [
          ...prev.filter((s) => !(s && (s.isPhoto || s.type === 'photo'))),
          replacedPhoto,
        ]);
        setSelectedStickerId(replacedId);
        setSelectedTextId(null);
        setActiveToolMode('photo');
        triggerHaptic('light');
        showToast('폴라로이드 사진이 변경되었습니다.');
      } else {
        // 신규 사진 추가: 기존 글상자 아래쪽(또는 상단 여백)에 가로 100% 확장 배치 (x: 0, 회전 없음)
        const nonEmptyBlocks = (textBlocks || []).filter((tb) => tb && tb.text && tb.text.trim().length > 0);
        let targetY = 16;
        if (nonEmptyBlocks.length > 0) {
          let maxBottom = 0;
          nonEmptyBlocks.forEach((tb) => {
            const taEl = textareaRefs.current?.[tb.id];
            const elHeightCanonical = taEl
              ? Math.round((taEl.scrollHeight + 16) / (scaleRatio || 1))
              : Math.round(((tb.fontSize || 18) * 1.5 * Math.max(2, (tb.text || '').split('\n').length)) + 16);
            const bottom = (tb.y || 0) + elHeightCanonical;
            if (bottom > maxBottom) maxBottom = bottom;
          });
          targetY = Math.max(16, maxBottom + 14);
        }
        const newPhotoId = `photo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const newPhoto = {
          id: newPhotoId,
          type: 'photo',
          isPhoto: true,
          category: 'photo',
          imageUrl: uploaded.imageUrl,
          storagePath: uploaded.storagePath || '',
          x: PHOTO_CENTER_X,
          y: targetY,
          width: PHOTO_OUTER_W,
          height: PHOTO_OUTER_H,
          rotation: 0,
          scale: 1,
          caption: '',
          captionFontFamily: defaultCaptionFontFamily,
          captionFontWeight: defaultCaptionFontWeight,
          captionFontSize: defaultCaptionFontSize,
          captionAlign: 'right',
          filterPresetId: defaultFilterPreset.id,
          filterParams: defaultFilterPreset.params,
          layerOrder: getNextLayerOrder(),
        };
        setStickers((prev) => [
          ...prev.filter((s) => !(s && (s.isPhoto || s.type === 'photo'))),
          newPhoto,
        ]);
        setSelectedStickerId(newPhotoId);
        setSelectedTextId(null);
        setActiveToolMode('photo');
        triggerHaptic('light');
        showToast('폴라로이드 사진이 추가되었습니다. (최대 1장)');

        // 추가된 사진이 스크롤 아래쪽에 있으면 자연스럽게 보이도록 이동
        setTimeout(() => {
          const scroller = scrollContainerRef.current;
          if (scroller) {
            const photoBottomPx = Math.round((targetY + PHOTO_OUTER_H + 40) * (scaleRatio || 1));
            if (photoBottomPx > scroller.scrollTop + scroller.clientHeight - 130) {
              scroller.scrollTo({
                top: Math.max(0, photoBottomPx - scroller.clientHeight + 160),
                behavior: 'smooth',
              });
            }
          }
        }, 80);
      }
    } catch (err) {
      console.error('[DiaryPhoto] 사진 처리 오류:', err);
      showToast('사진을 불러오지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  // 첨부된 사진 삭제 핸들러
  const handleDeleteExistingPhoto = () => {
    if (!existingPhoto) return;
    triggerHaptic('light');
    deleteSticker(existingPhoto.id);
    showToast('사진이 삭제되었습니다.');
  };

  // 스티커 선택 시 최상단 레이어로 우선순위 승격 (layerOrder 최고값 부여 및 배열 최후미로 이동)
  const bringStickerToFront = (id) => {
    layerOrderCounterRef.current += 1;
    const newOrder = layerOrderCounterRef.current;
    setStickers((prev) => {
      const target = prev.find((s) => s.id === id);
      if (!target) return prev;
      const others = prev.filter((s) => s.id !== id);
      return [...others, { ...target, layerOrder: newOrder }];
    });
  };

  // 드래그 이동 (마우스 및 모바일 터치 지원 - 글상자 및 스티커/폴라로이드 상하좌우 자유 이동)
  const handleItemDragStart = (e, type, id, currentX, currentY, extra = {}) => {
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();

    const { clientX, clientY } = getEventClientCoords(e);

    let resolvedOrigX = currentX;
    let resolvedOrigY = currentY;
    if (typeof resolvedOrigX !== 'number' || typeof resolvedOrigY !== 'number') {
      const boxEl = e.currentTarget.closest('[data-object-box="true"]');
      if (boxEl) {
        if (typeof resolvedOrigX !== 'number') resolvedOrigX = boxEl.offsetLeft;
        if (typeof resolvedOrigY !== 'number') resolvedOrigY = boxEl.offsetTop;
      } else {
        if (typeof resolvedOrigX !== 'number') resolvedOrigX = Math.round((canvasContainerRef.current?.clientWidth || 340) * 0.05);
        if (typeof resolvedOrigY !== 'number') resolvedOrigY = 40;
      }
    }

    const isPhotoItem = Boolean(extra?.isPhoto);
    const photoScale = isPhotoItem ? (typeof extra?.scale === 'number' && extra.scale > 0 ? extra.scale : 1) : 1;

    setDraggingItem({
      type,
      id,
      isPhoto: isPhotoItem,
      photoScale,
      startX: clientX,
      startY: clientY,
      startScrollTop: scrollContainerRef.current?.scrollTop || 0,
      origX: resolvedOrigX,
      origY: resolvedOrigY,
    });

    if (type === 'text') {
      setSelectedTextId(id);
      setSelectedStickerId(null);
      setActiveToolMode('text');
    } else {
      bringStickerToFront(id);
      setSelectedStickerId(id);
      setSelectedTextId(null);
      setActiveToolMode(isPhotoItem ? 'photo' : 'sticker');
    }
  };

  // 오브젝트(스티커/텍스트) 직접 크기조절(resize)/너비조절(width) 및 회전(rotate) 시작 핸들러
  const handleTransformStart = (e, mode, itemType, item) => {
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();

    const boxEl = e.currentTarget.closest('[data-object-box="true"]');
    if (!boxEl) return;

    const { clientX, clientY } = getEventClientCoords(e);

    // 가로 너비 조절 모드 (텍스트 박스 전용: 줄바꿈 변경)
    if (mode === 'width') {
      setDraggingItem(null);
      setTransformingItem({
        mode: 'width',
        itemType, // 'text'
        id: item.id,
        startX: clientX,
        startY: clientY,
        origWidth: item.width || CANONICAL_WIDTH,
        origScale: item.scale || 1,
        origRotation: item.rotation || 0,
        origX: item.x || 0,
      });
      setSelectedTextId(item.id);
      setSelectedStickerId(null);
      setActiveToolMode('text');
      return;
    }

    const rect = boxEl.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    const startAngle = Math.atan2(clientY - centerY, clientX - centerX) * (180 / Math.PI);
    const startDist = Math.max(12, Math.hypot(clientX - centerX, clientY - centerY));

    const isPhotoItem = itemType !== 'text' && Boolean(item?.isPhoto || item?.type === 'photo');
    const resolvedOrigScale = isPhotoItem
      ? normalizePhotoLayout(item, CANONICAL_WIDTH).effectiveScale
      : (item.scale || 1);

    setDraggingItem(null);
    setTransformingItem({
      mode, // 'rotate' | 'resize'
      itemType, // 'sticker' | 'text'
      isPhoto: isPhotoItem,
      id: item.id,
      centerX,
      centerY,
      startAngle,
      startDist,
      origRotation: item.rotation || 0,
      origScale: resolvedOrigScale,
    });

    if (itemType === 'text') {
      setSelectedTextId(item.id);
      setSelectedStickerId(null);
      setActiveToolMode('text');
    } else {
      setSelectedStickerId(item.id);
      setSelectedTextId(null);
      setActiveToolMode(isPhotoItem ? 'photo' : 'sticker');
    }
  };

  // 전역 윈도우 드래그/변형 트래킹 (마우스가 컨테이너를 벗어나거나 모바일 고속 드래그 시에도 끊김 없이 100% 추적)
  useEffect(() => {
    if (!draggingItem && !transformingItem) return;

    const handleGlobalMove = (e) => {
      const { clientX, clientY } = getEventClientCoords(e);
      if (clientX === 0 && clientY === 0) return;

      if (transformingItem) {
        if (e.cancelable) e.preventDefault();

        // 1) 가로 너비 조절 (글상자 줄바꿈 변경)
        if (transformingItem.mode === 'width') {
          const paperRect = canvasContainerRef.current?.getBoundingClientRect();
          const uniformScale = paperRect && paperRect.width > 0 ? paperRect.width / CANONICAL_WIDTH : 1;
          const currentScale = transformingItem.origScale || 1;

          // 로컬 회전각 투영 계산 (회전된 글상자에서도 자연스럽게 너비 조절)
          const rad = ((transformingItem.origRotation || 0) * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          const rawDx = (clientX - transformingItem.startX) / uniformScale;
          const rawDy = (clientY - transformingItem.startY) / uniformScale;
          const localDeltaX = (rawDx * cos + rawDy * sin) / currentScale;

          const minW = 60;
          const maxW = CANONICAL_WIDTH;
          const newWidth = Math.max(minW, Math.min(maxW, Math.round(transformingItem.origWidth + localDeltaX)));
          updateTextBlock(transformingItem.id, { width: newWidth });
          return;
        }

        // 2) 회전 조절
        if (transformingItem.mode === 'rotate') {
          const currentAngle =
            Math.atan2(clientY - transformingItem.centerY, clientX - transformingItem.centerX) *
            (180 / Math.PI);
          const newRotation = Math.round(
            transformingItem.origRotation + (currentAngle - transformingItem.startAngle)
          );
          if (transformingItem.itemType === 'text') {
            updateTextBlock(transformingItem.id, { rotation: newRotation });
          } else {
            updateSticker(transformingItem.id, { rotation: newRotation });
          }
        } else if (transformingItem.mode === 'resize') {
          // 3) 전체 확대/축소 (CSS scale 변형으로 줄바꿈은 100% 동일하게 유지)
          const currentDist = Math.hypot(
            clientX - transformingItem.centerX,
            clientY - transformingItem.centerY
          );
          const ratio = currentDist / transformingItem.startDist;
          const maxScaleAllowed = transformingItem.isPhoto ? 1.0 : 4.0;
          const newScale = Math.min(
            maxScaleAllowed,
            Math.max(0.35, Number((transformingItem.origScale * ratio).toFixed(2)))
          );
          if (transformingItem.itemType === 'text') {
            updateTextBlock(transformingItem.id, { scale: newScale });
          } else if (transformingItem.isPhoto) {
            updateSticker(transformingItem.id, {
              scale: newScale,
              width: POLAROID_OUTER_CANONICAL_W,
              height: POLAROID_OUTER_CANONICAL_H,
            });
          } else {
            updateSticker(transformingItem.id, { scale: newScale });
          }
        }
        return;
      }

      if (draggingItem) {
        if (e.cancelable) e.preventDefault();
        const paperRect = canvasContainerRef.current?.getBoundingClientRect();
        const uniformScale = paperRect && paperRect.width > 0 ? paperRect.width / CANONICAL_WIDTH : 1;
        const currentScroll = scrollContainerRef.current?.scrollTop || 0;
        const scrollDeltaY = (currentScroll - (draggingItem.startScrollTop || 0)) / uniformScale;
        const deltaX = (clientX - draggingItem.startX) / uniformScale;
        const deltaY = ((clientY - draggingItem.startY) / uniformScale) + scrollDeltaY;
        const maxCanonicalY = paperRect && paperRect.height > 0 && uniformScale > 0 ? paperRect.height / uniformScale : CANONICAL_HEIGHT;

        // 폴라로이드는 transform-origin: center center로 축소되므로,
        // 축소된 실제 시각적 테두리(좌/우/상/하)가 캔버스 끝(0~360, 0~maxY)까지 자유롭게 닿도록 음수 오프셋 허용
        let minX = 0;
        let maxX = CANONICAL_WIDTH - 20;
        let minY = 0;
        let maxY = maxCanonicalY - 20;
        if (draggingItem.isPhoto) {
          const pScale = draggingItem.photoScale || 1;
          const halfShrinkX = (POLAROID_OUTER_CANONICAL_W * (1 - pScale)) / 2;
          const halfShrinkY = (POLAROID_OUTER_CANONICAL_H * (1 - pScale)) / 2;
          minX = -halfShrinkX;
          maxX = CANONICAL_WIDTH - POLAROID_OUTER_CANONICAL_W + halfShrinkX;
          minY = -halfShrinkY + 8;
          maxY = Math.max(minY, maxCanonicalY - POLAROID_OUTER_CANONICAL_H + halfShrinkY);
        }

        const newX = Math.max(minX, Math.min(maxX, draggingItem.origX + deltaX));
        const newY = Math.max(minY, Math.min(maxY, draggingItem.origY + deltaY));

        if (draggingItem.type === 'text') {
          updateTextBlock(draggingItem.id, { x: newX, y: newY });
        } else if (draggingItem.type === 'sticker') {
          updateSticker(draggingItem.id, { x: newX, y: newY });
        }

        // 모바일/태블릿 화면 상·하단 근처로 드래그 시 속지 부드러운 자동 스크롤 (글상자 & 폴라로이드 모두 지원)
        if ((draggingItem.type === 'text' || draggingItem.isPhoto) && scrollContainerRef.current) {
          const containerRect = scrollContainerRef.current.getBoundingClientRect();
          const bottomThreshold = containerRect.bottom - (keyboardOffsetRef.current > 0 ? 85 : 65);
          const topThreshold = containerRect.top + 40;

          if (clientY > bottomThreshold && clientY < containerRect.bottom + 60) {
            const scrollStep = Math.min(20, Math.max(4, (clientY - bottomThreshold) * 0.35));
            scrollContainerRef.current.scrollTop += scrollStep;
          } else if (clientY < topThreshold && clientY > containerRect.top - 40) {
            const scrollStep = Math.min(20, Math.max(4, (topThreshold - clientY) * 0.35));
            scrollContainerRef.current.scrollTop -= scrollStep;
          }
        }
      }
    };

    const handleGlobalUp = () => {
      const finishedDrag = draggingItem;
      if (draggingItem || transformingItem) {
        wasTransformingRef.current = true;
        setTimeout(() => {
          wasTransformingRef.current = false;
        }, 200);
      }
      setDraggingItem(null);
      setTransformingItem(null);

      // 드래그가 끝났을 때 글상자가 하단 키보드/툴바에 가려지지 않도록 안전 가시 영역으로 자동 보정
      if (finishedDrag && finishedDrag.type === 'text') {
        const finishedId = finishedDrag.id;
        setTimeout(() => ensureTextBlockVisible(finishedId), 50);
        setTimeout(() => ensureTextBlockVisible(finishedId), 200);
      }
    };

    window.addEventListener('pointermove', handleGlobalMove);
    window.addEventListener('pointerup', handleGlobalUp);
    window.addEventListener('pointercancel', handleGlobalUp);
    window.addEventListener('touchmove', handleGlobalMove, { passive: false });
    window.addEventListener('touchend', handleGlobalUp);

    return () => {
      window.removeEventListener('pointermove', handleGlobalMove);
      window.removeEventListener('pointerup', handleGlobalUp);
      window.removeEventListener('pointercancel', handleGlobalUp);
      window.removeEventListener('touchmove', handleGlobalMove);
      window.removeEventListener('touchend', handleGlobalUp);
    };
  }, [draggingItem, transformingItem]);

  // 텍스트 블록/스티커 2손가락 핀치 줌(확대/축소) 및 회전 제스처 처리
  useEffect(() => {
    const handleGlobalTouchMove = (e) => {
      if (!twoFingerTransformRef.current) return;
      if (!e.touches || e.touches.length < 2) return;

      if (e.cancelable) e.preventDefault();

      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const currentDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const currentAngle = Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX) * (180 / Math.PI);
      const currentMidX = (t1.clientX + t2.clientX) / 2;
      const currentMidY = (t1.clientY + t2.clientY) / 2;

      const {
        id,
        itemType,
        startDist,
        startAngle,
        startScale,
        startRotation,
        startX,
        startY,
        startMidX,
        startMidY,
      } = twoFingerTransformRef.current;

      // 1) 핀치 줌 (확대/축소: CSS scale 변형으로 줄바꿈은 그대로 유지)
      const ratio = currentDist / Math.max(10, startDist);
      const newScale = Math.min(4.0, Math.max(0.35, Number((startScale * ratio).toFixed(2))));

      // 2) 회전 (두 손가락 각도 변화)
      const deltaAngle = currentAngle - startAngle;
      const newRotation = Math.round((startRotation + deltaAngle) % 360);

      // 3) 이동 (두 손가락 중심점 이동)
      const paperRect = canvasContainerRef.current?.getBoundingClientRect();
      const uniformScale = paperRect && paperRect.width > 0 ? paperRect.width / CANONICAL_WIDTH : 1;
      const deltaX = (currentMidX - startMidX) / uniformScale;
      const deltaY = (currentMidY - startMidY) / uniformScale;
      const maxCanonicalY =
        paperRect && paperRect.height > 0 && uniformScale > 0
          ? paperRect.height / uniformScale
          : CANONICAL_HEIGHT;

      const newX = Math.max(0, Math.min(CANONICAL_WIDTH - 20, startX + deltaX));
      const newY = Math.max(0, Math.min(maxCanonicalY - 20, startY + deltaY));

      if (itemType === 'text') {
        updateTextBlock(id, {
          scale: newScale,
          rotation: newRotation,
          x: newX,
          y: newY,
        });
      } else {
        updateSticker(id, {
          scale: newScale,
          rotation: newRotation,
          x: newX,
          y: newY,
        });
      }
    };

    const handleGlobalTouchEnd = (e) => {
      if (twoFingerTransformRef.current && (!e.touches || e.touches.length < 2)) {
        wasTransformingRef.current = true;
        setTimeout(() => {
          wasTransformingRef.current = false;
        }, 200);
        twoFingerTransformRef.current = null;
      }
    };

    window.addEventListener('touchmove', handleGlobalTouchMove, { passive: false });
    window.addEventListener('touchend', handleGlobalTouchEnd);
    window.addEventListener('touchcancel', handleGlobalTouchEnd);

    return () => {
      window.removeEventListener('touchmove', handleGlobalTouchMove);
      window.removeEventListener('touchend', handleGlobalTouchEnd);
      window.removeEventListener('touchcancel', handleGlobalTouchEnd);
    };
  }, []);

  // 데스크톱 트랙패드 핀치-투-줌 (Ctrl + Wheel) 지원
  useEffect(() => {
    const handleWheel = (e) => {
      if (e.ctrlKey && selectedTextId) {
        e.preventDefault();
        const block = textBlocks.find(b => b.id === selectedTextId);
        if (block) {
          const factor = e.deltaY < 0 ? 1.05 : 0.95;
          const currentScale = block.scale || 1;
          const newScale = Math.min(4.0, Math.max(0.35, Number((currentScale * factor).toFixed(2))));
          updateTextBlock(block.id, { scale: newScale });
        }
      }
    };

    window.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      window.removeEventListener('wheel', handleWheel);
    };
  }, [selectedTextId, textBlocks]);

  // 와이드 화면 저장 완료 토스트 팝업 상태
  const [toastMessage, setToastMessage] = useState('');
  const toastTimerRef = useRef(null);

  const showToast = (message = '저장되었습니다.') => {
    setToastMessage(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage('');
    }, 2400);
  };

  // 현재 일기 인덱스 및 이전/다음 존재 여부 계산
  const { hasNextDiary, hasPrevDiary } = useMemo(() => {
    const sorted = [...(diaries || [])].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const currentIdx = sorted.findIndex(
      (d) => d.id === diary?.id || d.date === date
    );
    return {
      hasNextDiary: currentIdx !== -1 && currentIdx < sorted.length - 1,
      hasPrevDiary: currentIdx > 0,
    };
  }, [diaries, diary?.id, date]);

  const pendingNavRef = useRef(null);
  const exitFallbackTimerRef = useRef(null);

  const finishExitSwipe = useCallback(() => {
    if (exitFallbackTimerRef.current) {
      clearTimeout(exitFallbackTimerRef.current);
      exitFallbackTimerRef.current = null;
    }
    const pending = pendingNavRef.current;
    if (!pending) return;
    pendingNavRef.current = null;
    // 들어온 페이지 DOM을 핸드오프 레이어로 유지 (같은 key → 동일 DOM 노드 재사용, 재래스터 없음)
    if (pending.incoming) setHandoffDiary(pending.incoming);
    setExitAnimation(null);
    setDragX(0);
    setIsPageDragging(false);
    onNavigateDiary?.(pending.dir);
  }, [onNavigateDiary]);

  const startExitSwipe = (direction) => {
    if (exitFallbackTimerRef.current) clearTimeout(exitFallbackTimerRef.current);
    pendingNavRef.current = {
      dir: direction,
      incoming: direction === 'next' ? nextDiary : prevDiary,
    };
    triggerHaptic('pageTurn');
    setExitAnimation(direction === 'next' ? 'anim-page-exit-left' : 'anim-page-exit-right');
    setDragX(direction === 'next' ? -getSlideDistance() : getSlideDistance());
    // transitionend 미발생 환경 대비 안전 폴백
    exitFallbackTimerRef.current = setTimeout(() => {
      finishExitSwipe();
    }, 280);
  };

  // 핸드오프 해제: 새 일기가 본문에 실제로 페인트된 뒤(2프레임 + 여유) 덮개 레이어 제거
  useEffect(() => {
    if (!handoffDiary) return;
    const handoffKey = String(handoffDiary.id || handoffDiary.date);
    const currentDiaryKey = String(diary?.id || diary?.date);
    let raf1 = 0;
    let raf2 = 0;
    let timer = 0;
    if (handoffKey === currentDiaryKey) {
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          timer = setTimeout(() => setHandoffDiary(null), 60);
        });
      });
    } else {
      // 네비게이션이 반영되지 않은 예외 상황 안전 해제
      timer = setTimeout(() => setHandoffDiary(null), 400);
    }
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      clearTimeout(timer);
    };
  }, [handoffDiary, diary?.id, diary?.date]);

  // 뷰 모드에서 좌우 스와이프로 이전/이후 일기 탐색 (3D 달력 책장 넘김 전환 및 햅틱 효과)
  const handleSwipeNavigation = (direction) => {
    if (!onNavigateDiary || exitAnimation) return;
    if (direction === 'next') {
      if (hasNextDiary) {
        startExitSwipe('next');
      } else {
        triggerHaptic('boundary');
        showToast('가장 최근 일기입니다.');
        setDragX(0);
      }
    } else if (direction === 'prev') {
      if (hasPrevDiary) {
        startExitSwipe('prev');
      } else {
        triggerHaptic('boundary');
        showToast('가장 첫 번째 일기입니다.');
        setDragX(0);
      }
    }
  };

  const viewSwipeTouchStartRef = useRef(null);
  const isSwipingHorizontallyRef = useRef(false);
  const viewSwipeMouseDownRef = useRef(null);

  // 터치 스와이프 시작
  const handleViewTouchStart = (e) => {
    if (!isViewMode || !e.touches || e.touches.length !== 1 || exitAnimation) return;
    if (handoffDiary) setHandoffDiary(null);
    viewSwipeTouchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      time: Date.now()
    };
    isSwipingHorizontallyRef.current = false;
  };

  // 터치 스와이프 드래그 (실시간 달력 넘김 이동)
  const handleViewTouchMove = (e) => {
    if (!isViewMode || !viewSwipeTouchStartRef.current || !e.touches || e.touches.length !== 1 || exitAnimation) return;
    const touch = e.touches[0];
    const dx = touch.clientX - viewSwipeTouchStartRef.current.x;
    const dy = touch.clientY - viewSwipeTouchStartRef.current.y;

    if (!isSwipingHorizontallyRef.current && Math.abs(dx) > 10) {
      if (Math.abs(dx) > Math.abs(dy) * 1.2) {
        isSwipingHorizontallyRef.current = true;
        setIsPageDragging(true);
      }
    }

    if (isSwipingHorizontallyRef.current) {
      if (e.cancelable) e.preventDefault();
      // 경계 도달 시 고무줄 저항감 (Rubber-band effect)
      let effectiveDx = dx;
      if (dx < 0 && !hasNextDiary) effectiveDx = dx * 0.25;
      if (dx > 0 && !hasPrevDiary) effectiveDx = dx * 0.25;
      setDragX(effectiveDx);
    }
  };

  // 터치 스와이프 종료 (임계값 도달 시 책장 넘김 전환 및 햅틱)
  const handleViewTouchEnd = () => {
    if (!isViewMode || !viewSwipeTouchStartRef.current) {
      viewSwipeTouchStartRef.current = null;
      isSwipingHorizontallyRef.current = false;
      setIsPageDragging(false);
      setDragX(0);
      return;
    }
    viewSwipeTouchStartRef.current = null;
    const wasSwiping = isSwipingHorizontallyRef.current;
    isSwipingHorizontallyRef.current = false;
    setIsPageDragging(false);

    if (!wasSwiping) {
      setDragX(0);
      return;
    }

    const currentDx = dragX;
    if (currentDx < -50) {
      if (hasNextDiary) {
        startExitSwipe('next');
      } else {
        triggerHaptic('boundary');
        showToast('가장 최근 일기입니다.');
        setDragX(0);
      }
    } else if (currentDx > 50) {
      if (hasPrevDiary) {
        startExitSwipe('prev');
      } else {
        triggerHaptic('boundary');
        showToast('가장 첫 번째 일기입니다.');
        setDragX(0);
      }
    } else {
      setDragX(0);
    }
  };

  // 마우스 드래그 시작
  const handleViewMouseDown = (e) => {
    if (!isViewMode || e.button !== 0 || exitAnimation) return;
    if (handoffDiary) setHandoffDiary(null);
    viewSwipeMouseDownRef.current = {
      x: e.clientX,
      y: e.clientY,
      time: Date.now()
    };
    isSwipingHorizontallyRef.current = false;
  };

  // 마우스 드래그 이동
  const handleViewMouseMove = (e) => {
    if (!isViewMode || !viewSwipeMouseDownRef.current || exitAnimation) return;
    const dx = e.clientX - viewSwipeMouseDownRef.current.x;
    const dy = e.clientY - viewSwipeMouseDownRef.current.y;

    if (!isSwipingHorizontallyRef.current && Math.abs(dx) > 10) {
      if (Math.abs(dx) > Math.abs(dy) * 1.2) {
        isSwipingHorizontallyRef.current = true;
        setIsPageDragging(true);
      }
    }

    if (isSwipingHorizontallyRef.current) {
      let effectiveDx = dx;
      if (dx < 0 && !hasNextDiary) effectiveDx = dx * 0.25;
      if (dx > 0 && !hasPrevDiary) effectiveDx = dx * 0.25;
      setDragX(effectiveDx);
    }
  };

  // 마우스 드래그 종료
  const handleViewMouseUp = () => {
    if (!isViewMode || !viewSwipeMouseDownRef.current) {
      viewSwipeMouseDownRef.current = null;
      isSwipingHorizontallyRef.current = false;
      setIsPageDragging(false);
      setDragX(0);
      return;
    }
    viewSwipeMouseDownRef.current = null;
    const wasSwiping = isSwipingHorizontallyRef.current;
    isSwipingHorizontallyRef.current = false;
    setIsPageDragging(false);

    if (!wasSwiping) {
      setDragX(0);
      return;
    }

    const currentDx = dragX;
    if (currentDx < -50) {
      if (hasNextDiary) {
        startExitSwipe('next');
      } else {
        triggerHaptic('boundary');
        showToast('가장 최근 일기입니다.');
        setDragX(0);
      }
    } else if (currentDx > 50) {
      if (hasPrevDiary) {
        startExitSwipe('prev');
      } else {
        triggerHaptic('boundary');
        showToast('가장 첫 번째 일기입니다.');
        setDragX(0);
      }
    } else {
      setDragX(0);
    }
  };

  // 저장할 내용(텍스트, 손글씨 드로잉, 스티커, 날씨/대표기분 등)이 존재하는지 판단
  const hasContent = useMemo(() => {
    const hasText = (textBlocks || []).some(
      (t) => t && t.text && t.text.trim().length > 0
    );
    const activeStrokes = strokesHistory.slice(0, historyIndex + 1);
    const hasStrokes = activeStrokes.some(
      (s) => s && s.tool !== 'eraser' && Array.isArray(s.points) && s.points.length > 0
    );
    const hasStickers = (stickers || []).length > 0;
    const hasWeather = Boolean(weather);
    const hasCustomTitle = Boolean(title && title.trim());
    return hasText || hasStrokes || hasStickers || hasWeather || hasCustomTitle;
  }, [textBlocks, strokesHistory, historyIndex, stickers, weather, title]);

  // 저장 (저장 완료 후 뷰 모드로 전환 및 편집 아이콘 노출)
  const handleSaveDiary = () => {
    if (isSaving || !hasContent) return;
    setIsSaving(true);
    const sanitizedTextBlocks = (textBlocks || []).filter(t => t && t.text && t.text.trim().length > 0);
    setTextBlocks(sanitizedTextBlocks);

    const upgradedWeather = upgradePresetSvgUrl(weather);
    const finalDiary = {
      id: diary?.id || `entry-${date}-${Date.now()}`,
      title: title || `${yearNum}.${monthNum}.${dayNum} 기록`,
      date,
      weather: upgradedWeather,
      thumbnailMood: upgradedWeather,
      paperStyle,
      textBlocks: sanitizedTextBlocks,
      stickers,
      strokes: strokesHistory.slice(0, historyIndex + 1),
      summary: sanitizedTextBlocks.map(t => t.text).filter(Boolean).join('\n') || ''
    };

    onSave(finalDiary);
    setIsViewMode(true);
    triggerHaptic('medium');
    setTimeout(() => setIsSaving(false), 500);

    // 모바일/와이드 모든 화면에서 저장 토스트 알림 표시
    showToast('저장되었습니다.');
  };

  // 편집 취소: 기존 일기면 원래 저장된 내용으로 원복하고 뷰 모드로 전환, 새 일기면 이전 목록/달력으로 복귀
  const handleCancelEdit = () => {
    triggerHaptic('light');
    const isExisting = (diaries || []).some(
      (d) => d && (d.id === diary?.id || (d.date && d.date === (diary?.date || date)))
    );

    if (isExisting) {
      const original = (diaries || []).find(
        (d) => d && (d.id === diary?.id || d.date === (diary?.date || date))
      ) || diary;
      const normalized = normalizeDiaryLayers(original);
      layerOrderCounterRef.current = normalized.maxOrder;
      setTitle(original.title || '');
      setDate(original.date || getLocalTodayStr());
      setWeather(upgradePresetSvgUrl(original.weather || original.thumbnailMood || ''));
      setPaperStyle(original.paperStyle || 'lined');
      setTextBlocks(normalized.textBlocks);
      setStickers(normalized.stickers);
      setStrokesHistory(normalized.strokes);
      setHistoryIndex(normalized.strokes.length ? normalized.strokes.length - 1 : -1);
      setSelectedTextId(null);
      setSelectedStickerId(null);
      setIsWeatherOpen(false);
      setIsDatePickerOpen(false);
      setIsPaperModalOpen(false);
      setIsStickerPaletteOpen(false);
      setIsViewMode(true);
    } else {
      if (onBack) {
        onBack();
      } else {
        setIsViewMode(true);
      }
    }
  };

  const currentPaperClass = PAPER_STYLES.find(p => p.id === activePaperStyle)?.class || 'paper-minimal-lined';
  const selectedText = (activeTextBlocks || []).find(t => t.id === selectedTextId);
  const selectedSticker = (activeStickers || []).find(s => s.id === selectedStickerId);

  return (
    <div 
      ref={editorRootRef}
      style={{ height: 'var(--app-height, 100%)' }}
      className="flex flex-col h-full app-paper-bg select-none overflow-hidden relative"
    >
      {/* 
        ================================================================
        [상단] 1. 모바일 전용 상단 바: 뒤로가기 + 다이어리 이름 레이블 ─── [ ✔ ]
        - 와이드 화면(lg: >=1024px)에서는 이전 버튼 및 다이어리명이 불필요하므로 완전히 숨김(lg:hidden)
        - 이로써 상단 세로 공간을 최소화함
        ================================================================
      */}
      <div className="w-full px-6 pt-[calc(0.375rem+env(safe-area-inset-top,0px))] pb-2 shrink-0 flex lg:hidden items-center justify-between bg-transparent z-30 relative">
        {/* 에디터/뷰 상단 인디케이터와 종이 질감 경계를 부드럽게 연결하는 배경 전용 페더링 */}
        <div
          aria-hidden="true"
          className="ios-indicator-bg-feather absolute top-0 left-0 right-0 z-0 pointer-events-none"
          style={{
            height: 'calc(env(safe-area-inset-top, 0px) + 32px)',
            background:
              'linear-gradient(to bottom, #f7f7f7 0%, #f7f7f7 env(safe-area-inset-top, 0px), rgba(247, 247, 247, 0.78) calc(env(safe-area-inset-top, 0px) + 8px), rgba(247, 247, 247, 0.36) calc(env(safe-area-inset-top, 0px) + 18px), rgba(247, 247, 247, 0) 100%)',
          }}
        />
        <div className="relative z-10 flex items-center space-x-2.5">
          <button
            onClick={() => {
              triggerHaptic('light');
              onBack();
            }}
            className="text-black hover:opacity-70 transition p-1.5 -ml-1.5 rounded-full"
            title="뒤로가기"
          >
            <ArrowLeft size={22} strokeWidth={2.5} />
          </button>
          <span className="text-[10px] font-semibold text-neutral-400 tracking-tight">
            {diaryName || 'Diary'}
          </span>
        </div>

        {/* 모바일 화면 전용 상단 우측 버튼: 뷰 모드일 때는 [ 연필(편집) ], 편집 모드일 때는 [ 취소(라인 버튼) ] + [ ✔(저장 완료) ] */}
        {isViewMode ? (
          <div className="relative z-10 flex items-center space-x-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setIsDeleteModalOpen(true);
              }}
              className="w-11 h-11 rounded-full border border-neutral-200/80 bg-white text-neutral-700 hover:text-red-500 hover:border-red-200 hover:bg-red-50 transition flex items-center justify-center shadow-2xs active:scale-95 cursor-pointer"
              title="일기 삭제"
            >
              <Trash2 size={19} strokeWidth={2.2} />
            </button>
            <button
              type="button"
              onClick={handleEnterEditMode}
              className="w-11 h-11 rounded-full bg-neutral-900 text-white transition flex items-center justify-center shadow-xs hover:bg-neutral-800 active:scale-95 cursor-pointer"
              title="일기 편집하기"
            >
              <Pencil size={19} strokeWidth={2.4} />
            </button>
          </div>
        ) : (
          <div className="relative z-10 flex items-center space-x-2">
            <button
              type="button"
              onClick={handleCancelEdit}
              className="h-11 px-4 rounded-full border border-neutral-200/80 bg-white text-neutral-700 hover:text-black hover:border-neutral-300 active:scale-95 transition text-xs sm:text-sm font-bold flex items-center justify-center cursor-pointer shadow-2xs"
              title="편집 취소"
            >
              취소
            </button>
            <button
              type="button"
              disabled={!hasContent || isSaving}
              onClick={handleSaveDiary}
              className={`w-11 h-11 rounded-full bg-black text-white transition flex items-center justify-center shadow-xs ${
                !hasContent
                  ? 'opacity-25 cursor-not-allowed pointer-events-none'
                  : 'hover:bg-neutral-800 active:scale-95 cursor-pointer'
              }`}
              title={hasContent ? "다이어리 저장" : "저장할 내용이 없습니다"}
            >
              <Check size={20} strokeWidth={3} />
            </button>
          </div>
        )}
      </div>

      {/* 
        ================================================================
        [본문 슬라이더 래퍼]
        - 뷰 모드 좌우 스와이프 시 실제 책장/달력이 사각거리며 넘어가는 3D 전환 애니메이션 적용
        - 스와이프 도중 이전/다음 다이어리를 양옆에 실시간으로 나란히 배치하여 연속적인 페이지 전환 연출
        ================================================================
      */}
      <div ref={sliderWrapperRef} className="w-full flex-1 flex flex-col min-h-0 relative overflow-hidden">
        {/* 현재 다이어리 페이지 (GPU 레이어 고정으로 잔상 및 깜박임 원천 차단) */}
        <div 
          onTransitionEnd={(e) => {
            if (exitAnimation && e.target === e.currentTarget && e.propertyName === 'transform') {
              finishExitSwipe();
            }
          }}
          style={{
            transform: (isPageDragging || exitAnimation) && dragX !== 0
              ? `translate3d(${dragX}px, 0, 0)`
              : (isViewMode ? 'translate3d(0, 0, 0)' : undefined),
            transition: exitAnimation ? 'transform 0.2s cubic-bezier(0.2, 0.9, 0.3, 1)' : 'none',
            willChange: (isPageDragging || exitAnimation) ? 'transform' : 'auto',
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            zIndex: 20,
          }}
          className="w-full flex-1 flex flex-col min-h-0 relative app-paper-bg"
        >
        {/* 
          ================================================================
          [상단] 2. 날짜 헤더: 반응형 가로 100% 풀 핏
                   2026
                   11.17 THU                  [ ○ 스티커 ] [ ✔ 완료 (와이드 전용) ]
                   ────────────────────────────────
                   - 와이드 화면에서는 상단 바가 없으므로 pt-5 pb-3으로 최적화하여 
                     전체 상단 세로 사이즈를 최소화하고, 체크 버튼이 날짜 스티커 옆에 위치
          ================================================================
        */}
        <div className="w-full px-6 pt-5 lg:pt-[calc(1.5rem+env(safe-area-inset-top,0px))] pb-1.5 shrink-0 relative z-20">
          {/* 연도 + 날짜(좌측 스택) + 우측 대표 스티커(확대) & 와이드 버튼 */}
          <div className="flex items-end justify-between gap-3">
            {/* 날짜 블록 (탭하면 날짜 변경 - 이미 작성된 날짜는 선택 불가) */}
            <div 
              className={`relative flex flex-col ${!isViewMode ? 'cursor-pointer group' : 'cursor-default'}`} 
              title={!isViewMode ? "날짜 변경" : undefined}
              onClick={() => {
                if (!isViewMode) {
                  setIsDatePickerOpen(true);
                }
              }}
            >
              {/* 1) 연도 (20px) */}
              <div className="text-[20px] font-black text-black leading-tight tracking-tight">
                {yearNum}
              </div>
              {/* 2) 월.일 요일 (34px) */}
              <div className={`text-[34px] font-black text-black tracking-tight leading-none mt-1 ${!isViewMode ? 'group-hover:opacity-75' : ''} transition-opacity`}>
                {monthNum}.{dayNum} {dayEn}
              </div>
            </div>

            {/* 우측 대표 날씨/스티커 아이콘 영역 (92px, 바닥선을 날짜 바닥과 정확히 정렬) + 와이드 전용 버튼 */}
            <div className="flex items-end space-x-2.5 shrink-0">
              <div className={`diary-header-sticker-slot ${activeWeather ? (isImageAsset(activeWeather) ? 'slot-has-image' : 'slot-has-emoji') : 'slot-empty'} relative z-10 w-[92px] h-[92px] -mt-7 flex items-end justify-center shrink-0 overflow-visible`}>
                {activeWeather ? (
                  !isViewMode ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setIsWeatherOpen(!isWeatherOpen)}
                        className="diary-header-sticker-btn w-[92px] h-[92px] bg-transparent border-0 p-0 active:scale-95 cursor-pointer transition flex items-end justify-center overflow-visible"
                        title="날씨 / 대표 스티커 변경"
                      >
                        {isImageAsset(activeWeather) ? (
                          <img
                            src={upgradePresetSvgUrl(typeof activeWeather === 'string' ? activeWeather : activeWeather?.imageUrl || '')}
                            alt="대표 아이콘"
                            decoding="sync"
                            style={{ imageRendering: '-webkit-optimize-contrast' }}
                            className="diary-header-sticker-img w-[92px] h-[92px] object-contain object-bottom block select-none overflow-visible"
                          />
                        ) : (
                          <span className="diary-header-sticker-emoji text-7xl leading-none select-none">
                            {typeof activeWeather === 'string' || typeof activeWeather === 'number'
                              ? String(activeWeather)
                              : (activeWeather?.icon || activeWeather?.label || '')}
                          </span>
                        )}
                      </button>
                      {/* 편집 모드에서 날짜 옆 대표 스티커 바로 삭제 버튼 */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerHaptic('light');
                          setWeather('');
                          setIsWeatherOpen(false);
                        }}
                        className="diary-header-sticker-delete-btn absolute top-0 right-0 z-20 w-5 h-5 rounded-full bg-white text-neutral-900 border border-neutral-200 shadow-xs flex items-center justify-center active:scale-90 [@media(hover:hover)]:hover:bg-neutral-50 cursor-pointer transition"
                        title="대표 스티커 삭제"
                        aria-label="대표 스티커 삭제"
                      >
                        <X size={11} strokeWidth={2.6} />
                      </button>
                    </>
                  ) : (
                    isImageAsset(activeWeather) ? (
                      <img
                        src={upgradePresetSvgUrl(typeof activeWeather === 'string' ? activeWeather : activeWeather?.imageUrl || '')}
                        alt="대표 아이콘"
                        decoding="sync"
                        loading="eager"
                        style={{ imageRendering: '-webkit-optimize-contrast' }}
                        className="diary-header-sticker-img w-[92px] h-[92px] object-contain object-bottom block select-none overflow-visible"
                      />
                    ) : (
                      <span className="diary-header-sticker-emoji text-7xl leading-none select-none">
                        {typeof activeWeather === 'string' || typeof activeWeather === 'number'
                          ? String(activeWeather)
                          : (activeWeather?.icon || activeWeather?.label || '')}
                      </span>
                    )
                  )
                ) : (
                  !isViewMode ? (
                    <button
                      type="button"
                      onClick={() => setIsWeatherOpen(!isWeatherOpen)}
                      className="diary-header-sticker-btn diary-header-sticker-empty w-[92px] h-[92px] bg-transparent border-0 p-0 active:scale-95 cursor-pointer transition flex items-center justify-center overflow-visible"
                      title="날씨 / 대표 스티커 선택"
                    >
                      <Plus size={38} className="diary-header-sticker-plus text-black" strokeWidth={2.5} />
                    </button>
                  ) : null
                )}

              <RepStickerFullscreenModal
                isOpen={isWeatherOpen}
                onClose={() => setIsWeatherOpen(false)}
                date={activeDate}
                selectedWeather={weather}
                onSelect={(imageUrl) => {
                  setWeather(imageUrl);
                  setIsWeatherOpen(false);
                }}
                onClear={() => {
                  setWeather('');
                  setIsWeatherOpen(false);
                }}
                decorations={decorations}
                myStickers={myStickers}
                repStickerCategories={repStickerCategories}
              />
          </div>

          {/* 와이드 버전(lg: >=1024px) 전용 [ 삭제 / 연필(편집) / 취소 및 ✔(저장 완료) ] 버튼 */}
          {isViewMode ? (
            <div className="hidden lg:flex items-center space-x-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setIsDeleteModalOpen(true);
                }}
                className="w-10 h-10 rounded-full border border-neutral-200/80 bg-white text-neutral-700 hover:text-red-500 hover:border-red-200 hover:bg-red-50 transition flex items-center justify-center shadow-2xs active:scale-95 cursor-pointer shrink-0"
                title="일기 삭제"
              >
                <Trash2 size={18} strokeWidth={2} />
              </button>
              <button
                type="button"
                onClick={handleEnterEditMode}
                className="w-10 h-10 rounded-full bg-neutral-900 text-white transition flex items-center justify-center shadow-xs shrink-0 hover:bg-neutral-800 active:scale-95 cursor-pointer"
                title="일기 편집하기"
              >
                <Pencil size={18} strokeWidth={2.4} />
              </button>
            </div>
          ) : (
            <div className="hidden lg:flex items-center space-x-1.5 shrink-0">
              <button
                type="button"
                onClick={handleCancelEdit}
                className="h-10 px-3.5 rounded-full border border-neutral-200/80 bg-white text-neutral-700 hover:text-black hover:border-neutral-300 active:scale-95 transition text-xs font-bold flex items-center justify-center cursor-pointer shadow-2xs"
                title="편집 취소"
              >
                취소
              </button>
              <button
                type="button"
                disabled={!hasContent || isSaving}
                onClick={handleSaveDiary}
                className={`w-10 h-10 rounded-full bg-black text-white transition flex items-center justify-center shadow-xs shrink-0 ${
                  !hasContent
                    ? 'opacity-25 cursor-not-allowed pointer-events-none'
                    : 'hover:bg-neutral-800 active:scale-95 cursor-pointer'
                }`}
                title={hasContent ? "다이어리 저장" : "저장할 내용이 없습니다"}
              >
                <Check size={18} strokeWidth={3} />
              </button>
            </div>
          )}
        </div>
      </div>

        {/* 선명한 블랙 가로 구분선 (margin-top: 0.1rem) */}
        <div className="w-full h-[1.5px] bg-black mt-[0.1rem] relative z-0" />
      </div>

      {/* 
        ================================================================
        [본문 스크롤 영역] 세로로 긴 이미지나 컨텐츠가 있을 때 자유롭게 세로 스크롤 가능
        - 라운드 박스를 감싸는 스트로크(border)를 제거하여 깨끗한 아날로그 종이 질감 연출
        - 뷰 모드일 때는 좌우 터치/마우스 스와이프로 이전/이후 일기로 전환
        ================================================================
      */}
      <div 
        ref={scrollContainerRef}
        onTouchStart={isViewMode ? handleViewTouchStart : undefined}
        onTouchMove={isViewMode ? handleViewTouchMove : undefined}
        onTouchEnd={isViewMode ? handleViewTouchEnd : undefined}
        onMouseDown={isViewMode ? handleViewMouseDown : undefined}
        onMouseMove={isViewMode ? handleViewMouseMove : undefined}
        onMouseUp={isViewMode ? handleViewMouseUp : undefined}
        onMouseLeave={isViewMode ? handleViewMouseUp : undefined}
        onContextMenu={(e) => {
          if (activeToolMode === 'pen') {
            e.preventDefault();
            e.stopPropagation();
            return false;
          }
        }}
        style={{
          WebkitOverflowScrolling: isViewMode && !isContentOverflowing ? 'auto' : 'touch',
          overscrollBehaviorY: isViewMode && !isContentOverflowing ? 'none' : 'auto',
          touchAction: isViewMode 
            ? (isContentOverflowing ? 'pan-y' : 'pan-x') 
            : (activeToolMode === 'pen' ? 'none' : 'pan-y'),
          WebkitTouchCallout: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
        className={`flex-1 w-full overflow-x-hidden no-scrollbar px-6 relative select-none ${
          isViewMode && !isContentOverflowing ? 'overflow-y-hidden' : 'overflow-y-auto'
        }`}
      >
        <div className={`min-h-full -mx-6 px-6 app-paper-bg flex flex-col ${isViewMode && !isContentOverflowing ? 'h-full' : ''}`}>
        <div 
          ref={canvasContainerRef}
          onClick={(e) => {
            if (isViewMode || wasTransformingRef.current) return;
            // 빈 속지 배경 또는 캔버스를 직접 클릭했을 때
            const isDirectPaperClick = e.target === canvasContainerRef.current || e.target?.tagName === 'CANVAS';
            if (isDirectPaperClick && activeToolMode !== 'pen') {
              if (activeToolMode === 'text' && !selectedTextId) {
                // 모바일 최초 진입 등 T 모드에서 선택된 글상자가 없을 때 빈 공간 클릭 시 맨 상단에 글상자 생성 및 포커스
                handleAddTextBlock();
              } else {
                setSelectedTextId(null);
                setSelectedStickerId(null);
              }
            }
          }}
          onTouchStart={(e) => {
            if (isViewMode) return;
            if (e.touches && e.touches.length >= 2 && selectedTextId && activeToolMode === 'text') {
              const block = textBlocks.find(b => b.id === selectedTextId);
              if (block) {
                if (e.cancelable) e.preventDefault();
                const t1 = e.touches[0];
                const t2 = e.touches[1];
                const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
                const angle = Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX) * (180 / Math.PI);
                const midX = (t1.clientX + t2.clientX) / 2;
                const midY = (t1.clientY + t2.clientY) / 2;

                twoFingerTransformRef.current = {
                  id: block.id,
                  itemType: 'text',
                  startDist: dist,
                  startAngle: angle,
                  startScale: block.scale || 1,
                  startRotation: block.rotation || 0,
                  startX: block.x || 0,
                  startY: block.y || 0,
                  startMidX: midX,
                  startMidY: midY,
                };
              }
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            return false;
          }}
          style={{
            minHeight: isViewMode && !isContentOverflowing ? '100%' : `${paperHeightPx}px`,
            touchAction: isViewMode 
              ? (isContentOverflowing ? 'pan-y' : 'pan-x') 
              : (activeToolMode === 'pen' ? 'none' : 'pan-y'),
            WebkitTouchCallout: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
          }}
          className={`flex-1 w-full relative isolate ${currentPaperClass} transition-colors duration-200 select-none`}
        >
        {/* (1-A) 생성 순서(layerOrder)별 드로잉 밴드 캔버스 레이어 */}
        {strokeBands.map((band) => (
          <StrokeBandCanvas key={band.id} band={band} />
        ))}

        {/* (1-B) 현재 그리는 중인 획을 입력받는 최상단 인터랙티브 드로잉 캔버스 */}
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            return false;
          }}
          style={{
            zIndex: !isViewMode && activeToolMode === 'pen' ? 9999 : 0,
            touchAction: 'none',
            WebkitTouchCallout: 'none',
            WebkitUserSelect: 'none',
            userSelect: 'none',
            pointerEvents: !isViewMode && activeToolMode === 'pen' ? 'auto' : 'none',
          }}
          className={`absolute inset-0 w-full h-full block ${
            !isViewMode && activeToolMode === 'pen' ? 'cursor-crosshair touch-none' : 'pointer-events-none'
          }`}
        />

        {/* (2) 텍스트 블록 레이어 (캔버스 직접 입력 박스 형태) */}
        {(isViewMode ? activeTextBlocks : textBlocks).map((block, idx) => {
          const isSelected = selectedTextId === block.id;
          const blockScale = block.scale || 1;
          const blockRotation = block.rotation || 0;
          const invScale = 1 / blockScale;
          const blockZIndex = typeof block.layerOrder === 'number' ? block.layerOrder : idx + 1;

          const leftPx = Math.round((block.x || 0) * scaleRatio);
          const topPx = Math.round((block.y || 0) * scaleRatio);
          const canonicalW = typeof block.width === 'number' ? block.width : CANONICAL_WIDTH;
          const widthPx = Math.round(canonicalW * scaleRatio);
          const scaledFontSize = Math.max(10, Math.round((block.fontSize || 18) * scaleRatio));
          const singleLineBoxHeight = Math.round(scaledFontSize * 1.5);
          // 편집 모드 기본 글쓰기 상자 높이는 약 3줄 분량으로 여유 있게 표시, 뷰 모드는 실제 내용 높이에 맞춤
          const minBoxHeight = !isViewMode ? Math.round(scaledFontSize * 1.5 * 3) : singleLineBoxHeight;
          let textColor = block.color || '#111111';
          let bgClass = '';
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
              key={block.id}
              data-object-box="true"
              onClick={(e) => {
                if (isViewMode) return;
                e.stopPropagation();
                setSelectedTextId(block.id);
                setSelectedStickerId(null);
                setActiveToolMode('text');
              }}
              onTouchStart={(e) => {
                if (isViewMode) return;
                if (e.touches && e.touches.length >= 2) {
                  if (e.cancelable) e.preventDefault();
                  e.stopPropagation();
                  const t1 = e.touches[0];
                  const t2 = e.touches[1];
                  const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
                  const angle = Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX) * (180 / Math.PI);
                  const midX = (t1.clientX + t2.clientX) / 2;
                  const midY = (t1.clientY + t2.clientY) / 2;

                  twoFingerTransformRef.current = {
                    id: block.id,
                    itemType: 'text',
                    startDist: dist,
                    startAngle: angle,
                    startScale: block.scale || 1,
                    startRotation: block.rotation || 0,
                    startX: block.x || 0,
                    startY: block.y || 0,
                    startMidX: midX,
                    startMidY: midY,
                  };
                  setSelectedTextId(block.id);
                  setSelectedStickerId(null);
                  setActiveToolMode('text');
                }
              }}
              style={{
                left: `${leftPx}px`,
                top: `${topPx}px`,
                width: `${widthPx}px`,
                minHeight: `${minBoxHeight + 8}px`,
                maxWidth: `${Math.max(60, paperWidth - leftPx)}px`,
                zIndex: blockZIndex,
                transform: `rotate(${blockRotation}deg) scale(${blockScale})`,
                transformOrigin: 'center center',
                touchAction: isViewMode ? 'auto' : 'pan-y',
                backgroundColor: 'transparent',
                border: isSelected && !isViewMode ? '1px solid rgba(0, 0, 0, 0.1)' : '1px solid transparent',
                boxSizing: 'border-box',
                pointerEvents: isViewMode ? 'none' : 'auto',
              }}
              className={`absolute select-text ${isSelected && !isViewMode && draggingItem?.id === block.id ? '' : 'transition-[border,box-shadow]'} p-1.5 rounded-lg`}
            >
              {/* 선택 시 상단 미니멀 이동 바 및 우측 세로 핸들 (배경/원형버튼 제거, 미니멀 디자인) */}
              {isSelected && !isViewMode && (
                <>
                  {/* 상단 중앙: 흰색 배경 + 검은 테두리 둥근네모 이동 드래그 바 */}
                  <div
                    onPointerDown={(e) => handleItemDragStart(e, 'text', block.id, block.x, block.y)}
                    onTouchStart={(e) => handleItemDragStart(e, 'text', block.id, block.x, block.y)}
                    style={{ transform: `translateX(-50%) scale(${invScale})`, touchAction: 'none' }}
                    className="text-box-move-handle absolute -top-3 left-1/2 w-14 h-6 flex items-center justify-center cursor-move z-30 touch-none group select-none"
                    title="드래그하여 이동"
                  >
                    <div className="w-11 h-2 rounded-full bg-white border-[1.5px] border-black group-hover:scale-105 transition-transform shadow-2xs" />
                  </div>

                  {/* 우측 중앙: 흰색 배경 + 검은 테두리 둥근네모 가로 너비 조절 핸들 */}
                  <div
                    onPointerDown={(e) => handleTransformStart(e, 'width', 'text', block)}
                    onTouchStart={(e) => handleTransformStart(e, 'width', 'text', block)}
                    style={{ transform: `translateY(-50%) scale(${invScale})`, touchAction: 'none' }}
                    className="text-box-resize-handle absolute -right-3 top-1/2 w-6 h-14 flex items-center justify-center cursor-ew-resize z-30 touch-none group select-none"
                    title="드래그하여 가로 너비 조절 (줄바꿈 변경)"
                  >
                    <div className="w-2 h-11 rounded-full bg-white border-[1.5px] border-black group-hover:scale-105 transition-transform shadow-2xs" />
                  </div>
                </>
              )}

              {/* 뷰 모드일 때는 정적 페이지 프리뷰와 100% 동일한 div 렌더링, 편집 모드일 때는 textarea */}
              {isViewMode ? (
                <div
                  style={{
                    fontFamily: block.fontFamily || "'Paperlogy', sans-serif",
                    fontWeight: block.fontWeight || (block.fontFamily && !block.fontFamily.includes('Paperlogy') ? 'normal' : 600),
                    fontSize: `${scaledFontSize}px`,
                    color: textColor,
                    textAlign: block.textAlign || 'left',
                    lineHeight: 1.5,
                    minHeight: `${minBoxHeight}px`,
                    boxSizing: 'border-box',
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'break-word',
                    wordBreak: 'break-word',
                    letterSpacing: getFontLetterSpacing(block.fontFamily),
                    ...customBgStyle,
                  }}
                  className={`w-full select-none pointer-events-none ${bgClass}`}
                >
                  {block.text || ''}
                </div>
              ) : (
                <textarea
                  ref={(el) => {
                    if (el) {
                      textareaRefs.current[block.id] = el;
                      el.style.height = 'auto';
                      el.style.height = `${Math.max(minBoxHeight, el.scrollHeight)}px`;
                    } else {
                      delete textareaRefs.current[block.id];
                    }
                  }}
                  value={block.text || ''}
                  placeholder={isSelected ? '텍스트를 입력하세요...' : ''}
                  onClick={(e) => {
                    e.stopPropagation();
                    requestAnimationFrame(() => ensureTextBlockVisible(block.id, { instant: false }));
                  }}
                  onKeyUp={() => {
                    requestAnimationFrame(() => ensureTextBlockVisible(block.id, { instant: true }));
                  }}
                  onFocus={() => {
                    setSelectedTextId(block.id);
                    setSelectedStickerId(null);
                    setActiveToolMode('text');
                    if (window.scrollY > 2 || window.scrollX > 2) {
                      window.scrollTo(0, 0);
                    }
                    setTimeout(() => ensureTextBlockVisible(block.id), 80);
                    setTimeout(() => ensureTextBlockVisible(block.id), 250);
                  }}
                  onChange={(e) => {
                    const targetEl = e.target;
                    updateTextBlock(block.id, { text: targetEl.value });
                    targetEl.style.height = 'auto';
                    targetEl.style.height = `${Math.max(minBoxHeight, targetEl.scrollHeight)}px`;
                    // 내용이 길어지거나 지워질 때 키보드/툴바 기준점에 맞춰 실시간 자동 스크롤 보정
                    ensureTextBlockVisible(block.id, { instant: true });
                    requestAnimationFrame(() => {
                      ensureTextBlockVisible(block.id, { instant: true });
                    });
                  }}
                  style={{
                    fontFamily: block.fontFamily || "'Paperlogy', sans-serif",
                    fontWeight: block.fontWeight || (block.fontFamily && !block.fontFamily.includes('Paperlogy') ? 'normal' : 600),
                    fontSize: `${scaledFontSize}px`,
                    color: textColor,
                    textAlign: block.textAlign || 'left',
                    lineHeight: 1.5,
                    minHeight: `${minBoxHeight}px`,
                    boxSizing: 'border-box',
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'break-word',
                    wordBreak: 'break-word',
                    letterSpacing: getFontLetterSpacing(block.fontFamily),
                    touchAction: 'pan-y',
                    ...customBgStyle,
                  }}
                  className={`w-full bg-transparent border-0 focus:ring-0 p-0 m-0 resize-none overflow-hidden outline-none block touch-pan-y ${bgClass}`}
                  rows={3}
                />
              )}
            </div>
          );
        })}

        {/* (3) 스티커 / 꾸미기 에셋 레이어 (만들어진 순서 layerOrder 기준 zIndex 적용) */}
        {((isViewMode ? activeStickers : stickers) || []).filter(Boolean).map((sticker, idx) => {
          const isSelected = selectedStickerId === sticker.id;
          const isTape = sticker.category === 'tape' || sticker.type === 'tape';
          const isPhoto = sticker.isPhoto || sticker.type === 'photo';
          const photoLayout = isPhoto ? normalizePhotoLayout(sticker, CANONICAL_WIDTH) : null;
          const stickerScale = isPhoto ? photoLayout.effectiveScale : (sticker.scale || 1);
          const stickerRotation = sticker.rotation || 0;
          const invScale = 1 / stickerScale;
          const stickerZIndex = typeof sticker.layerOrder === 'number' ? sticker.layerOrder : idx + 1;

          const effectiveX = isPhoto ? photoLayout.effectiveX : (sticker.x || 0);
          const effectiveY = isPhoto ? photoLayout.effectiveY : (sticker.y || 0);
          const leftPercent = (effectiveX / CANONICAL_WIDTH) * 100;
          const topPx = Math.round(effectiveY * scaleRatio);
          const basePixelW = isTape ? 112 : isPhoto ? POLAROID_OUTER_CANONICAL_W : 56;
          const scaledPixelW = isPhoto
            ? Math.max(160, Math.round(paperWidth || (CANONICAL_WIDTH * scaleRatio)))
            : Math.max(24, Math.round(basePixelW * scaleRatio));

          return (
            <div
              key={sticker.id}
              data-object-box="true"
              onPointerDown={(e) => {
                if (isViewMode) return;
                handleItemDragStart(e, 'sticker', sticker.id, effectiveX, effectiveY, {
                  isPhoto,
                  scale: stickerScale,
                });
              }}
              onTouchStart={(e) => {
                if (isViewMode) return;
                handleItemDragStart(e, 'sticker', sticker.id, effectiveX, effectiveY, {
                  isPhoto,
                  scale: stickerScale,
                });
              }}
              onClick={(e) => {
                if (isViewMode) return;
                e.stopPropagation();
                bringStickerToFront(sticker.id);
                setSelectedStickerId(sticker.id);
                setSelectedTextId(null);
                setActiveToolMode(isPhoto ? 'photo' : 'sticker');
              }}
              style={{
                left: `${leftPercent}%`,
                top: `${topPx}px`,
                zIndex: stickerZIndex,
                transform: `rotate(${stickerRotation}deg) scale(${stickerScale})`,
                transformOrigin: 'center center',
                transformBox: 'fill-box',
                touchAction: 'none',
                pointerEvents: isViewMode ? 'none' : 'auto',
                boxShadow: isSelected && !isViewMode ? '0 0 0 1px rgba(0, 0, 0, 0.2)' : 'none',
                borderRadius: isPhoto ? '0px' : '5px',
              }}
              className={`canvas-sticker-item canvas-sticker-category-${sticker.category || (isTape ? 'tape' : isPhoto ? 'photo' : 'sticker')} ${sticker.isGif ? 'canvas-sticker-type-gif' : 'canvas-sticker-type-image'} ${isSelected ? 'sticker-is-selected' : ''} absolute select-none touch-none p-0 ${
                !isViewMode ? 'cursor-move' : ''
              }`}
            >
              {/* 선택된 스티커 모서리 직접 조작 핸들 (삭제 / 회전 / 크기조절) - 스티커 사이즈에 타이트하게 밀착 */}
              {isSelected && !isViewMode && (
                <>
                  {/* 좌측 상단: 삭제 버튼 */}
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteSticker(sticker.id);
                    }}
                    style={{ transform: `scale(${invScale})`, transformOrigin: 'center center' }}
                    className="absolute -top-2 -left-2 w-5 h-5 rounded-full bg-white text-neutral-900 border border-neutral-200 shadow-xs flex items-center justify-center z-30 active:scale-95 hover:bg-neutral-50"
                    title="스티커 삭제"
                  >
                    <X size={10} strokeWidth={2.6} />
                  </button>

                  {/* 우측 상단: 직접 회전(Rotate) 드래그 핸들 */}
                  <div
                    onPointerDown={(e) => handleTransformStart(e, 'rotate', 'sticker', sticker)}
                    onTouchStart={(e) => handleTransformStart(e, 'rotate', 'sticker', sticker)}
                    style={{ transform: `scale(${invScale})`, transformOrigin: 'center center', touchAction: 'none' }}
                    className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-white text-neutral-900 border border-neutral-200 shadow-xs flex items-center justify-center cursor-grab active:cursor-grabbing z-30 touch-none hover:bg-neutral-50"
                    title="드래그하여 회전"
                  >
                    <RotateCw size={10} strokeWidth={2.4} />
                  </div>

                  {/* 우측 하단: 직접 크기조절(Resize) 드래그 핸들 */}
                  <div
                    onPointerDown={(e) => handleTransformStart(e, 'resize', 'sticker', sticker)}
                    onTouchStart={(e) => handleTransformStart(e, 'resize', 'sticker', sticker)}
                    style={{ transform: `scale(${invScale})`, transformOrigin: 'center center', touchAction: 'none' }}
                    className="absolute -bottom-2 -right-2 w-5 h-5 rounded-full bg-white text-neutral-900 border border-neutral-200 shadow-xs flex items-center justify-center cursor-nwse-resize z-30 touch-none active:scale-110 hover:bg-neutral-50"
                    title="드래그하여 크기 조절"
                  >
                    <Maximize2 size={10} strokeWidth={2.4} />
                  </div>
                </>
              )}

              {(() => {
                const resolvedImg = resolveStickerImage(sticker);
                if (resolvedImg) {
                  if (isPhoto) {
                    const fallbackCaptionFont = editorPrefs?.defaultFontFamily || "'Paperlogy', sans-serif";
                    const fallbackCaptionFontObj = FONTS.find((f) => f.family === fallbackCaptionFont);
                    const fallbackCaptionWeight =
                      fallbackCaptionFontObj?.weight || (fallbackCaptionFont.includes('Paperlogy') ? 600 : 'normal');
                    const fallbackCaptionSize = Number(editorPrefs?.defaultFontSize) || 18;

                    return (
                      <PolaroidPhoto
                        src={resolvedImg}
                        caption={sticker.caption || ''}
                        captionFontFamily={sticker.captionFontFamily || fallbackCaptionFont}
                        captionFontWeight={sticker.captionFontWeight || fallbackCaptionWeight}
                        captionFontSize={sticker.captionFontSize || fallbackCaptionSize}
                        captionAlign={sticker.captionAlign || 'right'}
                        filterPresetId={sticker.filterPresetId}
                        filterParams={sticker.filterParams}
                        outerWidthPx={scaledPixelW}
                        scaleRatio={scaleRatio}
                        alt={sticker.label || '일기 폴라로이드 사진'}
                        isViewMode={isViewMode}
                        editable={!isViewMode}
                        onSelectPhoto={() => {
                          if (isViewMode) return;
                          bringStickerToFront(sticker.id);
                          setSelectedStickerId(sticker.id);
                          setSelectedTextId(null);
                          setActiveToolMode('photo');
                        }}
                        onChangeCaption={(nextCaption) => updateSticker(sticker.id, { caption: nextCaption })}
                        onCaptionEditStart={handlePhotoCaptionEditStart}
                        onCaptionEditEnd={handlePhotoCaptionEditEnd}
                      />
                    );
                  }
                  return (
                    <img
                      src={resolvedImg}
                      alt={sticker.label || sticker.category || 'decoration'}
                      draggable={false}
                      decoding="sync"
                      loading="eager"
                      onLoad={(e) => {
                        if (isViewMode) return;
                        const naturalW = e.currentTarget.naturalWidth || 1;
                        const naturalH = e.currentTarget.naturalHeight || 1;
                        const isTapeItem = sticker.category === 'tape' || sticker.type === 'tape';
                        const baseW = isTapeItem ? 112 : 56;
                        const maxH = isTapeItem ? 32 : 56;
                        const canonicalImgH = Math.min(maxH, Math.round(baseW * (naturalH / naturalW)));
                        if (!sticker.height || Math.abs(sticker.height - canonicalImgH) > 4) {
                          updateSticker(sticker.id, { height: canonicalImgH });
                        }
                      }}
                      style={{
                        width: `${scaledPixelW}px`,
                        height: 'auto',
                        imageRendering: '-webkit-optimize-contrast',
                      }}
                      className="object-contain select-none pointer-events-none block"
                    />
                  );
                }
                if (sticker.type === 'tape' || sticker.category === 'tape') {
                  return (
                    <div
                      className="rounded shadow-xs relative overflow-hidden"
                      style={{
                        width: `${scaledPixelW}px`,
                        height: `${Math.round(24 * scaleRatio)}px`,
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
                    <span 
                      style={{ fontSize: `${Math.round(36 * scaleRatio)}px` }}
                      className="filter drop-shadow-xs block leading-none select-none"
                    >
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

        {/* 하단 플로팅 툴바 및 가상 키보드에 가려지지 않도록 보장하는 안전 여백 스페이서 (편집 모드에서만 노출) */}
        {!isViewMode && (
          <div 
            style={{ height: keyboardOffset > 0 ? '360px' : undefined }}
            className="w-full h-44 sm:h-52 shrink-0 pointer-events-none transition-[height] duration-200" 
          />
        )}
        </div>
      </div>
    </div>

        {/* 이전/다음 다이어리 프리뷰 + 전환 직후 핸드오프 레이어
            - 하나의 key 기반 리스트로 렌더링하여, 들어온 페이지의 DOM 노드가 전환 완료 후에도 그대로 재사용됨
            - 모든 페이지가 동일한 px 좌표계(slideWidth + GAP)로 이동하여 속도/위치 오차 0 */}
        {(() => {
          const pages = [];
          const pageKey = (d) => String(d?.id || d?.date);
          if (isViewMode && (isPageDragging || exitAnimation === 'anim-page-exit-right') && prevDiary) {
            pages.push({ d: prevDiary, offset: -(slideWidth + SLIDE_GAP) + dragX, z: 10, animated: !!exitAnimation });
          }
          if (isViewMode && (isPageDragging || exitAnimation === 'anim-page-exit-left') && nextDiary) {
            pages.push({ d: nextDiary, offset: slideWidth + SLIDE_GAP + dragX, z: 10, animated: !!exitAnimation });
          }
          if (handoffDiary && !pages.some((p) => pageKey(p.d) === pageKey(handoffDiary))) {
            pages.push({ d: handoffDiary, offset: 0, z: 30, animated: false });
          }
          return pages.map((p) => (
            <div
              key={`side-${pageKey(p.d)}`}
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: 0,
                right: 0,
                transform: `translate3d(${p.offset}px, 0, 0)`,
                transition: p.animated ? 'transform 0.2s cubic-bezier(0.2, 0.9, 0.3, 1)' : 'none',
                willChange: 'transform',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                zIndex: p.z,
                pointerEvents: 'none',
              }}
            >
              <DiaryStaticPage diary={p.d} scaleRatio={scaleRatio} paperHeightPx={paperHeightPx} />
            </div>
          ));
        })()}
      </div>

      {/* 
        ================================================================
        [하단 도구 모음 통합 컨테이너] (뷰 모드일 때는 숨김, 편집 모드에서만 노출)
        (Visual Viewport 기준으로 키보드 활성화 시 키보드 바로 위에 완벽 고정)
        ================================================================
      */}
      {!isViewMode && (
        <div
          ref={bottomToolbarRef}
          style={{
            bottom: keyboardOffset > 0 ? '0.75rem' : 'max(1rem, env(safe-area-inset-bottom, 1rem))'
          }}
          className="editor-bottom-toolbar-container absolute bottom-4 left-1/2 transform -translate-x-1/2 z-40 w-[90%] max-w-lg flex flex-col space-y-2 pointer-events-none transition-[bottom] duration-150 ease-out"
        >
        
        {/* 숨겨진 사진 선택 인풋 (iOS에서 사진 보관함 / 사진 찍기 / 파일 선택 3가지 네이티브 메뉴 즉시 호출) */}
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          onChange={handlePhotoFileSelected}
          onCancel={() => {
            photoBtnRef.current?.blur();
            if (!existingPhoto && !isUploadingPhoto && activeToolMode === 'photo') {
              setActiveToolMode(getDefaultToolMode());
            }
          }}
          className="hidden"
          aria-label="사진 불러오기"
        />

        {/* (1) 위쪽 상세 컨트롤 패널 (메뉴하위 툴바: 펜/텍스트/사진/속지 모드일 때 표시) */}
        {(activeToolMode === 'pen' || activeToolMode === 'text' || (activeToolMode === 'photo' && (isUploadingPhoto || Boolean(existingPhoto))) || activeToolMode === 'paper') && (
        <div className="editor-sub-toolbar pointer-events-auto bg-[#fff] border border-[#FFF] rounded-[20px] p-2 sm:p-2.5 shadow-[0_2px_10px_0_rgba(0,0,0,0.10)] flex flex-col justify-center overflow-visible">
          
          {/* 펜 모드 상세 컨트롤 */}
          {activeToolMode === 'pen' && (
            <div className="flex flex-col space-y-1.5 sm:space-y-2 animate-fadeIn">
              {/* 상단: 펜 종류 & 되돌리기 */}
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-1 bg-[#F8F8F8] p-0.5 rounded-xl text-xs border border-neutral-200/60">
                  {PEN_TOOLS.map(tool => (
                    <button
                      key={tool.id}
                      onClick={() => {
                        setActivePenTool(tool.id);
                        if (tool.size) setPenSize(tool.size);
                      }}
                      className={`px-2.5 sm:px-3 py-1 rounded-lg font-medium text-xs sm:text-sm transition ${
                        activePenTool === tool.id ? 'bg-black text-white shadow-xs font-bold' : 'text-neutral-600 hover:text-black'
                      }`}
                    >
                      {tool.name}
                    </button>
                  ))}
                </div>

                <div className="flex items-center space-x-1 text-neutral-600">
                  <button 
                    onClick={handleUndo} 
                    disabled={historyIndex < 0}
                    className="p-1.5 rounded-lg hover:bg-white disabled:opacity-30 transition"
                    title="되돌리기"
                  >
                    <RotateCcw className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
                  </button>
                  <button 
                    onClick={handleRedo} 
                    disabled={historyIndex >= strokesHistory.length - 1}
                    className="p-1.5 rounded-lg hover:bg-white disabled:opacity-30 transition"
                    title="다시 실행"
                  >
                    <RotateCw className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
                  </button>
                  <button 
                    onClick={handleClearStrokes} 
                    className="p-1.5 rounded-lg hover:bg-red-50 text-neutral-400 hover:text-red-500 transition"
                    title="모두 지우기"
                  >
                    <Trash2 className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
                  </button>
                </div>
              </div>

              {/* 하단: 스크롤바 없는 완벽한 한 줄 컬러 스와치 & 굵기 슬라이더 */}
              {activePenTool !== 'eraser' && (
                <div className="flex items-center justify-between pt-1 border-t border-neutral-200/50">
                  
                  {/* 컬러 스와치 영역 */}
                  <div className="flex items-center space-x-1 sm:space-x-1.5 overflow-x-auto no-scrollbar py-0.5">
                    {/* 1. 고정 기본 10대 컬러 */}
                    {FIXED_PRESET_COLORS.map((c) => {
                      const isSelected = penColor.toLowerCase() === c.value.toLowerCase();
                      return (
                        <button
                          key={c.value}
                          onClick={() => setPenColor(c.value)}
                          className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full shrink-0 flex items-center justify-center p-0.5 box-border transition-all ${
                            isSelected
                              ? 'border-2 border-black'
                              : 'border-2 border-transparent hover:opacity-80'
                          }`}
                          title={c.name}
                        >
                          <span
                            className={`w-full h-full rounded-full block ${
                              c.value === '#ffffff' ? 'border border-neutral-300' : ''
                            }`}
                            style={{ backgroundColor: c.value }}
                          />
                        </button>
                      );
                    })}

                    {/* 2. 구분 얇은 선 */}
                    <div className="w-[1px] h-3.5 bg-neutral-300 shrink-0 mx-0.5" />

                    {/* 3. 커스텀 컬러 칩 */}
                    <button
                      onClick={() => setPenColor(customColor)}
                      className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full shrink-0 flex items-center justify-center p-0.5 box-border transition-all ${
                        penColor.toLowerCase() === customColor.toLowerCase()
                          ? 'border-2 border-black'
                          : 'border-2 border-transparent hover:opacity-80'
                      }`}
                      title={`직접 고른 색상: ${customColor}`}
                    >
                      <span
                        className="w-full h-full rounded-full block shadow-2xs"
                        style={{ backgroundColor: customColor }}
                      />
                    </button>

                    {/* 4. 무지개 컬러 피커 버튼 */}
                    <div className="relative flex items-center shrink-0">
                      <button
                        onClick={() => colorPickerInputRef.current && colorPickerInputRef.current.click()}
                        className="w-5 h-5 sm:w-6 sm:h-6 rounded-full border border-neutral-300 shadow-2xs hover:opacity-80 active:scale-95 transition flex items-center justify-center box-border p-0.5"
                        style={{
                          background: 'conic-gradient(from 90deg, #ff0000, #ff8000, #ffff00, #00ff00, #00ffff, #0000ff, #8000ff, #ff0080, #ff0000)'
                        }}
                        title="컬러 차트에서 색상 직접 선택"
                      >
                        <div className="w-1.5 h-1.5 rounded-full bg-white/80" />
                      </button>

                      {/* 보이지 않는 시스템 컬러 인풋 */}
                      <input
                        ref={colorPickerInputRef}
                        type="color"
                        value={customColor}
                        onChange={handleCustomColorChange}
                        className="opacity-0 absolute inset-0 w-full h-full cursor-pointer pointer-events-none"
                      />
                    </div>
                  </div>

                  {/* 굵기 조절 */}
                  <div className="flex items-center space-x-1.5 shrink-0 pl-1">
                    <span className="text-xs text-neutral-500 font-medium">굵기</span>
                    <input
                      type="range"
                      min={activePenTool === 'highlighter' ? 8 : 0.5}
                      max={activePenTool === 'highlighter' ? 32 : 8}
                      step={activePenTool === 'highlighter' ? 1 : 0.1}
                      value={penSize}
                      onChange={(e) => setPenSize(Number(e.target.value))}
                      className="w-16 sm:w-20 accent-black cursor-pointer"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 타이핑 모드 상세 컨트롤 (글상자 전용 서체/크기/정렬/색상 - 만년필 색상과 완전 독립) */}
          {activeToolMode === 'text' && (
            <div className="editor-text-sub-controls flex flex-col w-full gap-1.5 animate-fadeIn text-xs sm:text-sm">
              {!selectedText ? (
                /* 글상자가 선택되지 않은 기본 상태: flex-1로 가로 전체 확장되는 블랙 버튼 */
                <button
                  type="button"
                  onClick={handleAddTextBlock}
                  className="flex-1 w-full py-2 px-4 rounded-xl bg-black text-white hover:bg-neutral-800 active:scale-95 transition shadow-2xs flex items-center justify-center space-x-1.5 font-medium text-xs sm:text-sm cursor-pointer"
                  title="새 글상자 추가"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  <span>글상자 추가</span>
                </button>
              ) : (() => {
                const activeTextHex = (selectedText.color || textColor || '#111111').toLowerCase();
                return (
                  <>
                    {/* 1줄: 서체 / 크기 / 정렬 / 삭제 툴바 + 블랙 + 추가 버튼 */}
                    <div className="flex items-center justify-between w-full space-x-1.5 overflow-x-auto no-scrollbar">
                      <button
                        type="button"
                        onClick={handleAddTextBlock}
                        className="w-8 h-8 rounded-xl bg-black text-white hover:bg-neutral-800 active:scale-95 transition shadow-2xs flex items-center justify-center shrink-0 cursor-pointer"
                        title="새 글상자 추가"
                      >
                        <Plus className="w-4 h-4 stroke-[2.5]" />
                      </button>

                      {/* 폰트 선택 드롭다운 (기본: 페이퍼로지) */}
                      <select
                        value={selectedText.fontFamily || "'Paperlogy', sans-serif"}
                        onChange={(e) => {
                          const selectedFamily = e.target.value;
                          const fontObj = FONTS.find(f => f.family === selectedFamily);
                          updateTextBlock(selectedText.id, { 
                            fontFamily: selectedFamily,
                            fontWeight: fontObj?.weight || (selectedFamily.includes('Paperlogy') ? 600 : 'normal')
                          });
                        }}
                        className="bg-white rounded-xl border border-neutral-200/90 px-2 py-1.5 text-xs text-neutral-800 font-medium cursor-pointer shadow-2xs outline-none shrink-0"
                      >
                        {FONTS.map(f => (
                          <option key={f.id} value={f.family}>{f.name}</option>
                        ))}
                      </select>

                      {/* 폰트 크기 드롭다운 (기본: 18px) */}
                      <select
                        value={selectedText.fontSize || 18}
                        onChange={(e) => updateTextBlock(selectedText.id, { fontSize: Number(e.target.value) })}
                        className="bg-white rounded-xl border border-neutral-200/90 px-2 py-1.5 text-xs text-neutral-800 font-medium cursor-pointer shadow-2xs outline-none shrink-0"
                      >
                        {[12, 14, 16, 18, 20, 24, 28, 32].map(sz => (
                          <option key={sz} value={sz}>{sz}px</option>
                        ))}
                      </select>

                      {/* 정렬 버튼 그룹 */}
                      <div className="flex items-center bg-white rounded-xl border border-neutral-200/90 p-0.5 shadow-2xs shrink-0">
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => updateTextBlock(selectedText.id, { textAlign: 'left' })}
                          className={`p-1.5 rounded-lg transition ${(selectedText.textAlign || 'left') === 'left' ? 'bg-black text-white' : 'text-neutral-500 hover:text-black'}`}
                          title="왼쪽 정렬"
                        >
                          <AlignLeft size={14} />
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => updateTextBlock(selectedText.id, { textAlign: 'center' })}
                          className={`p-1.5 rounded-lg transition ${selectedText.textAlign === 'center' ? 'bg-black text-white' : 'text-neutral-500 hover:text-black'}`}
                          title="가운데 정렬"
                        >
                          <AlignCenter size={14} />
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => updateTextBlock(selectedText.id, { textAlign: 'right' })}
                          className={`p-1.5 rounded-lg transition ${selectedText.textAlign === 'right' ? 'bg-black text-white' : 'text-neutral-500 hover:text-black'}`}
                          title="오른쪽 정렬"
                        >
                          <AlignRight size={14} />
                        </button>
                      </div>

                      {/* 삭제 버튼 */}
                      <button
                        type="button"
                        onClick={() => deleteTextBlock(selectedText.id)}
                        className="p-1.5 text-neutral-500 hover:text-red-500 rounded-lg hover:bg-neutral-100 transition shrink-0"
                        title="글상자 삭제"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>

                    {/* 2줄: 글상자 전용 컬러 스와치 (만년필 색상과 완전 독립, 키보드 포커스 유지) */}
                    <div className="editor-text-color-bar flex items-center justify-between pt-1 border-t border-neutral-200/50">
                      <div className="flex items-center space-x-1 sm:space-x-1.5 overflow-x-auto no-scrollbar py-0.5 w-full">
                        {FIXED_PRESET_COLORS.map((c) => {
                          const isSelected = activeTextHex === c.value.toLowerCase();
                          return (
                            <button
                              key={c.value}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                triggerHaptic('light');
                                handleSelectTextColor(c.value);
                              }}
                              data-text-color={c.value}
                              className={`editor-text-color-swatch w-5 h-5 sm:w-6 sm:h-6 rounded-full shrink-0 flex items-center justify-center p-0.5 box-border transition-all cursor-pointer ${
                                isSelected
                                  ? 'border-2 border-black'
                                  : 'border-2 border-transparent hover:opacity-80'
                              }`}
                              title={`글자 색상: ${c.name}`}
                              aria-label={`글자 색상 ${c.name}`}
                            >
                              <span
                                className={`w-full h-full rounded-full block ${
                                  c.value === '#ffffff' ? 'border border-neutral-300' : ''
                                }`}
                                style={{ backgroundColor: c.value }}
                              />
                            </button>
                          );
                        })}

                        <div className="w-[1px] h-3.5 bg-neutral-300 shrink-0 mx-0.5" />

                        {/* 글상자 커스텀 컬러 칩 */}
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            triggerHaptic('light');
                            handleSelectTextColor(textCustomColor);
                          }}
                          className={`editor-text-custom-color-swatch w-5 h-5 sm:w-6 sm:h-6 rounded-full shrink-0 flex items-center justify-center p-0.5 box-border transition-all cursor-pointer ${
                            activeTextHex === textCustomColor.toLowerCase()
                              ? 'border-2 border-black'
                              : 'border-2 border-transparent hover:opacity-80'
                          }`}
                          title={`직접 고른 글자 색상: ${textCustomColor}`}
                          aria-label="직접 고른 글자 색상"
                        >
                          <span
                            className="w-full h-full rounded-full block shadow-2xs"
                            style={{ backgroundColor: textCustomColor }}
                          />
                        </button>

                        {/* 글상자 무지개 컬러 피커 버튼 */}
                        <div className="relative flex items-center shrink-0">
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => textColorPickerInputRef.current && textColorPickerInputRef.current.click()}
                            className="editor-text-color-picker-btn w-5 h-5 sm:w-6 sm:h-6 rounded-full border border-neutral-300 shadow-2xs hover:opacity-80 active:scale-95 transition flex items-center justify-center box-border p-0.5 cursor-pointer"
                            style={{
                              background: 'conic-gradient(from 90deg, #ff0000, #ff8000, #ffff00, #00ff00, #00ffff, #0000ff, #8000ff, #ff0080, #ff0000)'
                            }}
                            title="글자 색상 직접 선택"
                            aria-label="글자 색상 직접 선택"
                          >
                            <div className="w-1.5 h-1.5 rounded-full bg-white/80" />
                          </button>

                          <input
                            ref={textColorPickerInputRef}
                            type="color"
                            value={textCustomColor}
                            onChange={handleTextCustomColorChange}
                            className="opacity-0 absolute inset-0 w-full h-full cursor-pointer pointer-events-none"
                            aria-label="글자 색상 선택기"
                          />
                        </div>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          {/* 사진 모드 상세 컨트롤 (v2.0: 캡션 폰트/크기/정렬 + 사진 변경/삭제, 최대 1장 제한) */}
          {activeToolMode === 'photo' && (
            <div className="editor-photo-sub-controls flex flex-col w-full gap-1.5 animate-fadeIn text-xs sm:text-sm">
              {isUploadingPhoto ? (
                <div className="w-full py-2 px-3 rounded-xl bg-[#F8F8F8] text-neutral-700 flex items-center justify-center space-x-2 font-medium text-xs">
                  <Loader2 className="w-4 h-4 animate-spin text-black" />
                  <span>사진을 불러오는 중...</span>
                </div>
              ) : existingPhoto ? (() => {
                const activeCapFont =
                  existingPhoto.captionFontFamily || editorPrefs?.defaultFontFamily || "'Paperlogy', sans-serif";
                const activeCapSize =
                  existingPhoto.captionFontSize || Number(editorPrefs?.defaultFontSize) || 18;
                const activeCapAlign = existingPhoto.captionAlign || 'right';
                const savedPresets = filterLibrary?.presets || [];
                const activeFilterPresetId =
                  existingPhoto.filterPresetId ||
                  filterLibrary?.defaultPresetId ||
                  savedPresets[0]?.id ||
                  'default';

                return (
                  <div className="flex flex-col gap-1.5 w-full">
                    {/* 0줄: 저장된 필터 프리셋 선택 바 (키보드 미활성 시 노출) */}
                    {keyboardOffset <= 0 && (
                      <div className="editor-photo-filter-bar flex items-center gap-1.5 w-full overflow-x-auto no-scrollbar pb-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            updateSticker(existingPhoto.id, {
                              filterPresetId: ORIGINAL_FILTER_PRESET_ID,
                              filterParams: null,
                            });
                          }}
                          className={`editor-photo-filter-chip shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer border ${
                            activeFilterPresetId === ORIGINAL_FILTER_PRESET_ID
                              ? 'bg-black text-white border-black shadow-2xs'
                              : 'bg-[#F8F8F8] text-neutral-700 border-neutral-200/90 [@media(hover:hover)]:hover:border-neutral-400'
                          }`}
                        >
                          원본
                        </button>
                        {savedPresets.map((preset) => {
                          const isCurrent = activeFilterPresetId === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => {
                                triggerHaptic('light');
                                updateSticker(existingPhoto.id, {
                                  filterPresetId: preset.id,
                                  filterParams: preset.params,
                                });
                              }}
                              className={`editor-photo-filter-chip shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer border ${
                                isCurrent
                                  ? 'bg-black text-white border-black shadow-2xs'
                                  : 'bg-[#F8F8F8] text-neutral-700 border-neutral-200/90 [@media(hover:hover)]:hover:border-neutral-400'
                              }`}
                            >
                              {preset.name}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* 1줄: 폴라로이드 텍스트 폰트 · 크기 · 정렬 컨트롤 */}
                    <div className="flex items-center justify-between w-full space-x-1.5 overflow-x-auto no-scrollbar">
                      {/* 폰트 선택 드롭다운 */}
                      <select
                        value={activeCapFont}
                        onChange={(e) => {
                          const selectedFamily = e.target.value;
                          const fontObj = FONTS.find((f) => f.family === selectedFamily);
                          updateSticker(existingPhoto.id, {
                            captionFontFamily: selectedFamily,
                            captionFontWeight:
                              fontObj?.weight || (selectedFamily.includes('Paperlogy') ? 600 : 'normal'),
                          });
                        }}
                        aria-label="폴라로이드 글꼴 선택"
                        className="editor-photo-font-select flex-1 min-w-[92px] bg-[#F8F8F8] rounded-xl border border-neutral-200/90 px-2 py-1.5 text-xs text-neutral-800 font-medium cursor-pointer outline-none"
                      >
                        {FONTS.map((f) => (
                          <option key={f.id} value={f.family}>{f.name}</option>
                        ))}
                      </select>

                      {/* 글자 크기 드롭다운 */}
                      <select
                        value={activeCapSize}
                        onChange={(e) => updateSticker(existingPhoto.id, { captionFontSize: Number(e.target.value) })}
                        aria-label="폴라로이드 글자 크기 선택"
                        className="editor-photo-size-select bg-[#F8F8F8] rounded-xl border border-neutral-200/90 px-2 py-1.5 text-xs text-neutral-800 font-medium cursor-pointer outline-none shrink-0"
                      >
                        {FONT_SIZES.map((sz) => (
                          <option key={sz} value={sz}>{sz}px</option>
                        ))}
                      </select>

                      {/* 정렬 버튼 그룹 (왼쪽 / 가운데 / 오른쪽) */}
                      <div className="flex items-center bg-[#F8F8F8] rounded-xl border border-neutral-200/90 p-0.5 shrink-0">
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            triggerHaptic('light');
                            updateSticker(existingPhoto.id, { captionAlign: 'left' });
                          }}
                          className={`editor-photo-align-btn p-1.5 rounded-lg transition cursor-pointer ${
                            activeCapAlign === 'left' ? 'bg-black text-white' : 'text-neutral-500 hover:text-black'
                          }`}
                          title="왼쪽 정렬"
                          aria-label="폴라로이드 왼쪽 정렬"
                        >
                          <AlignLeft size={14} />
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            triggerHaptic('light');
                            updateSticker(existingPhoto.id, { captionAlign: 'center' });
                          }}
                          className={`editor-photo-align-btn p-1.5 rounded-lg transition cursor-pointer ${
                            activeCapAlign === 'center' ? 'bg-black text-white' : 'text-neutral-500 hover:text-black'
                          }`}
                          title="가운데 정렬"
                          aria-label="폴라로이드 가운데 정렬"
                        >
                          <AlignCenter size={14} />
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            triggerHaptic('light');
                            updateSticker(existingPhoto.id, { captionAlign: 'right' });
                          }}
                          className={`editor-photo-align-btn p-1.5 rounded-lg transition cursor-pointer ${
                            activeCapAlign === 'right' ? 'bg-black text-white' : 'text-neutral-500 hover:text-black'
                          }`}
                          title="오른쪽 정렬"
                          aria-label="폴라로이드 오른쪽 정렬"
                        >
                          <AlignRight size={14} />
                        </button>
                      </div>

                      {/* 키보드 입력 중일 때 빠른 입력 완료 버튼 */}
                      {isEditingPhotoCaption && (
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            if (document.activeElement instanceof HTMLElement) {
                              document.activeElement.blur();
                            }
                            handlePhotoCaptionEditEnd();
                          }}
                          className="editor-photo-caption-done-btn px-2.5 py-1.5 rounded-xl bg-black text-white text-xs font-bold shrink-0 active:scale-95 transition cursor-pointer"
                          title="텍스트 입력 완료"
                        >
                          완료
                        </button>
                      )}
                    </div>

                    {/* 2줄: 사진 변경 / 삭제 (키보드가 올라와 있을 때는 숨겨 입력 공간 확보) */}
                    {keyboardOffset <= 0 && (
                      <div className="flex items-center gap-1.5 w-full pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            galleryInputRef.current?.click();
                          }}
                          className="editor-photo-gallery-btn flex-1 py-1.5 px-3 rounded-xl bg-[#F8F8F8] text-neutral-800 hover:bg-neutral-200/70 border border-neutral-200/70 active:scale-95 transition flex items-center justify-center space-x-1.5 font-medium text-xs cursor-pointer"
                          title="사진 변경 (사진 보관함 / 사진 찍기 / 파일 선택)"
                        >
                          <ImageIcon className="w-3.5 h-3.5" strokeWidth={2.2} />
                          <span>사진 변경</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleDeleteExistingPhoto}
                          className="editor-photo-delete-btn py-1.5 px-3.5 rounded-xl bg-red-50 text-red-600 hover:bg-red-100 border border-red-200/60 active:scale-95 transition flex items-center justify-center space-x-1 font-medium text-xs cursor-pointer shrink-0"
                          title="첨부된 사진 삭제"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={2.2} />
                          <span>삭제</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })() : null}
            </div>
          )}

          {/* 속지 모드 상세 컨트롤 */}
          {activeToolMode === 'paper' && (
            <div className="flex items-center justify-between animate-fadeIn text-xs sm:text-sm">
              <div className="flex items-center space-x-1.5 overflow-x-auto no-scrollbar w-full">
                {PAPER_STYLES.map(style => (
                  <button
                    key={style.id}
                    onClick={() => setPaperStyle(style.id)}
                    className={`flex-1 py-1.5 px-2.5 rounded-xl text-xs sm:text-sm font-medium transition ${
                      paperStyle === style.id
                        ? 'bg-black text-white shadow-2xs'
                        : 'bg-[#F8F8F8] text-neutral-700 hover:bg-neutral-200/70 border border-neutral-200/60'
                    }`}
                  >
                    {style.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        )}

        {/* (2) 아래쪽 아이콘 독 툴박스 (메뉴툴바: 키보드가 활성화되었을 때는 키보드 위 공간 확보를 위해 숨김) */}
        {keyboardOffset <= 0 && (
          <div className="editor-menu-toolbar pointer-events-auto bg-[#F8F8F8] border border-[#FFF] rounded-[20px] px-5 py-2.5 sm:py-3 shadow-[0_2px_10px_0_rgba(0,0,0,0.10)] flex items-center justify-between animate-fadeIn">
            
            {/* 1. 타이핑 아이콘 (Type) */}
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                setSelectedStickerId(null);
                if (activeToolMode !== 'text') {
                  setActiveToolMode('text');
                  if (textBlocks.length === 0) {
                    handleAddTextBlock();
                  } else if (!selectedTextId) {
                    setSelectedTextId(textBlocks[textBlocks.length - 1].id);
                  }
                } else {
                  handleAddTextBlock();
                }
              }}
              className={`p-1.5 rounded-full transition-all outline-none [-webkit-tap-highlight-color:transparent] ${
                activeToolMode === 'text'
                  ? 'text-black scale-110 font-bold'
                  : 'text-neutral-400 [@media(hover:hover)]:hover:text-neutral-700'
              }`}
              title="새 글상자 작성"
            >
              <Type className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={activeToolMode === 'text' ? 2.6 : 2} />
            </button>

            {/* 2. 손글씨/펜 아이콘 (PenTool) */}
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                setSelectedStickerId(null);
                setSelectedTextId(null);
                setActiveToolMode(activeToolMode === 'pen' ? 'none' : 'pen');
              }}
              className={`p-1.5 rounded-full transition-all outline-none [-webkit-tap-highlight-color:transparent] ${
                activeToolMode === 'pen'
                  ? 'text-black scale-110'
                  : 'text-neutral-400 [@media(hover:hover)]:hover:text-neutral-700'
              }`}
              title="손글씨/펜"
            >
              <PenTool className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={activeToolMode === 'pen' ? 2.6 : 2} />
            </button>

            {/* 2.5. 사진 첨부 아이콘 (ImagePlus - 최대 1장, 미첨부 시 네이티브 3종 메뉴 바로 실행) */}
            <button
              ref={photoBtnRef}
              type="button"
              onClick={(e) => {
                // iOS/모바일에서 파일 선택창 X(취소) 복귀 시 버튼 :focus/:hover 잔상으로 진한 블랙처럼 보이는 현상 방지
                e.currentTarget.blur();
                triggerHaptic('light');
                setSelectedTextId(null);
                if (!existingPhoto) {
                  galleryInputRef.current?.click();
                } else if (activeToolMode === 'photo') {
                  setActiveToolMode('none');
                } else {
                  setActiveToolMode('photo');
                  setSelectedStickerId(existingPhoto.id);
                }
              }}
              className={`editor-menu-photo-btn relative p-1.5 rounded-full transition-all cursor-pointer outline-none [-webkit-tap-highlight-color:transparent] ${
                activeToolMode === 'photo' && (Boolean(existingPhoto) || isUploadingPhoto)
                  ? 'text-black scale-110'
                  : 'text-neutral-400 [@media(hover:hover)]:hover:text-neutral-700'
              }`}
              title={existingPhoto ? '사진 관리 (1/1장)' : '사진 추가 (최대 1장)'}
            >
              <ImagePlus
                className="w-5 h-5 sm:w-6 sm:h-6"
                strokeWidth={activeToolMode === 'photo' && (Boolean(existingPhoto) || isUploadingPhoto) ? 2.6 : 2}
              />
              {existingPhoto && (
                <span
                  aria-hidden="true"
                  className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-black ring-2 ring-[#F8F8F8]"
                />
              )}
            </button>

            {/* 3. 스티커 아이콘 (Sparkles) */}
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                setSelectedTextId(null);
                setActiveToolMode('sticker');
                setIsStickerPaletteOpen(true);
              }}
              className={`p-1.5 rounded-full transition-all outline-none [-webkit-tap-highlight-color:transparent] ${
                activeToolMode === 'sticker' || isStickerPaletteOpen
                  ? 'text-black scale-110'
                  : 'text-neutral-400 [@media(hover:hover)]:hover:text-neutral-700'
              }`}
              title="스티커 꾸미기"
            >
              <Sparkles className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={activeToolMode === 'sticker' || isStickerPaletteOpen ? 2.6 : 2} />
            </button>

            {/* 4. 속지 아이콘 (LayoutGrid) */}
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                setSelectedStickerId(null);
                setSelectedTextId(null);
                setActiveToolMode(activeToolMode === 'paper' ? 'none' : 'paper');
              }}
              className={`p-1.5 rounded-full transition-all outline-none [-webkit-tap-highlight-color:transparent] ${
                activeToolMode === 'paper'
                  ? 'text-black scale-110'
                  : 'text-neutral-400 [@media(hover:hover)]:hover:text-neutral-700'
              }`}
              title="속지 설정"
            >
              <LayoutGrid className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={activeToolMode === 'paper' ? 2.6 : 2} />
            </button>

            {/* 5. 일기 삭제 휴지통 아이콘 (Trash2) */}
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                setIsDeleteModalOpen(true);
              }}
              className="p-1.5 rounded-full transition-all outline-none [-webkit-tap-highlight-color:transparent] text-neutral-400 [@media(hover:hover)]:hover:text-red-500 active:scale-95"
              title="일기 삭제"
            >
              <Trash2 className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={2} />
            </button>
          </div>
        )}

      </div>
      )}

      {/* 날짜 변경 모달 (이미 작성된 날짜는 선택 불가) */}
      <DatePickerModal
        isOpen={isDatePickerOpen}
        onClose={() => setIsDatePickerOpen(false)}
        currentDate={date}
        onSelectDate={(newDate) => {
          setDate(newDate);
        }}
        existingDates={existingDatesForPicker}
        title="일기 날짜 변경"
      />

      {/* 일기 삭제 확인 팝업 모달 */}
      {isDeleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-fadeIn">
          <div className="bg-white w-full max-w-xs sm:max-w-sm rounded-3xl shadow-2xl border border-neutral-200 p-6 flex flex-col items-center text-center">
            <div className="w-12 h-12 rounded-full bg-red-50 text-red-500 flex items-center justify-center mb-3">
              <Trash2 size={24} strokeWidth={2.2} />
            </div>
            <h3 className="text-base sm:text-lg font-black text-black tracking-tight">
              삭제하시겠습니까?
            </h3>
            <p className="text-xs sm:text-sm text-neutral-500 mt-2 leading-relaxed">
              선택한 일기가 영구적으로 삭제되며 복구할 수 없습니다.
            </p>
            <div className="flex items-center space-x-2.5 w-full mt-6">
              <button
                type="button"
                onClick={() => setIsDeleteModalOpen(false)}
                className="flex-1 py-2.5 px-3 rounded-xl border border-neutral-200 bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 text-xs font-bold transition cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  setIsDeleteModalOpen(false);
                  const targetId = diary?.id || (diaries || []).find(d => d.date === activeDate)?.id;
                  if (onDelete && targetId) {
                    onDelete(targetId);
                  } else if (onBack) {
                    onBack();
                  }
                }}
                className="flex-1 py-2.5 px-3 rounded-xl bg-red-600 hover:bg-red-700 active:scale-95 text-white text-xs font-bold transition shadow-xs cursor-pointer"
              >
                삭제
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 스티커 보관함 모달 */}
      <StickerPalette
        isOpen={isStickerPaletteOpen}
        onClose={() => setIsStickerPaletteOpen(false)}
        onAddSticker={handleAddSticker}
      />

      {/* 속지 선택 팝업 모달 */}
      <PaperSelectModal
        isOpen={isPaperModalOpen}
        onClose={() => setIsPaperModalOpen(false)}
        selectedStyle={paperStyle}
        onSelectStyle={setPaperStyle}
      />

      {/* 
        와이드 버전(2분할 뷰) 저장 완료 알림 토스트 팝업
        - 모바일은 저장 시 캘린더/목록으로 페이지 전환이 일어나며,
        - 와이드는 페이지 전환이 없으므로 감성적인 플로팅 토스트로 저장 완료를 명확히 안내
        - 하단 도구 모음(툴바)과 겹치지 않고 다이어리 상단 중앙에 우아하게 표시
      */}
      {toastMessage && (
        <div className="absolute top-5 left-1/2 -translate-x-1/2 z-50 pointer-events-none animate-fadeIn transition-all">
          <div className="flex items-center space-x-2 bg-black/90 text-white px-5 py-2.5 rounded-full shadow-lg backdrop-blur-md text-sm font-medium tracking-tight">
            <Check size={16} className="text-emerald-400 stroke-[3]" />
            <span>{toastMessage}</span>
          </div>
        </div>
      )}
    </div>
  );
}
