import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  Upload,
  Eye,
  RotateCcw,
  Copy,
  Check,
  Image as ImageIcon,
  SlidersHorizontal,
  Sparkles,
  Frame,
} from 'lucide-react';
import {
  DEFAULT_FILTER_PARAMS,
  FILTER_SLIDER_SPECS,
  preparePreviewBufferFromFile,
  createSamplePreviewBuffer,
  renderFilteredToCanvas,
} from '../utils/polaroidFilterEngine';
import { triggerHaptic } from '../utils/haptics';

export default function FilterTunerPage({ onBack }) {
  const [params, setParams] = useState(() => ({ ...DEFAULT_FILTER_PARAMS }));
  const [imageMeta, setImageMeta] = useState(null); // { name, width, height, originalWidth, originalHeight }
  const [isLoadingImage, setIsLoadingImage] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [isPolaroidFramePreview, setIsPolaroidFramePreview] = useState(false);
  const [toastMessage, setToastMessage] = useState('');

  const fileInputRef = useRef(null);
  const canvasRef = useRef(null);
  const previewBufferRef = useRef(null);
  const rafIdRef = useRef(null);
  const toastTimerRef = useRef(null);

  // 원본 비교 버튼: 길게 누르는 동안 원본 보기 + 짧게 탭 시 토글 모두 자연스럽게 지원
  const comparePressStartRef = useRef(0);
  const compareWasActiveOnDownRef = useRef(false);

  const showToast = useCallback((msg) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage('');
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // rAF 기반 60fps 실시간 Canvas 렌더링
  const scheduleRender = useCallback((nextParams, nextShowOriginal) => {
    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
    }
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      if (canvasRef.current && previewBufferRef.current) {
        renderFilteredToCanvas(
          canvasRef.current,
          previewBufferRef.current,
          nextParams,
          nextShowOriginal
        );
      }
    });
  }, []);

  useEffect(() => {
    if (!imageMeta || !previewBufferRef.current) return;
    scheduleRender(params, showOriginal);
  }, [params, showOriginal, imageMeta, isPolaroidFramePreview, scheduleRender]);

  // 이미지 파일 로드 & 미리보기용 리사이징 버퍼 준비
  const handleFileLoad = async (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/') && !/\.(heic|heif|jpg|jpeg|png|webp|gif)$/i.test(file.name || '')) {
      showToast('이미지 파일만 업로드할 수 있습니다.');
      return;
    }

    setIsLoadingImage(true);
    try {
      const buffer = await preparePreviewBufferFromFile(file, 900);
      previewBufferRef.current = buffer;
      setShowOriginal(false);
      setImageMeta({
        name: file.name || '업로드된 사진',
        width: buffer.width,
        height: buffer.height,
        originalWidth: buffer.originalWidth,
        originalHeight: buffer.originalHeight,
      });
      // 다음 프레임에 즉시 렌더링 보장
      requestAnimationFrame(() => {
        if (canvasRef.current && previewBufferRef.current) {
          renderFilteredToCanvas(canvasRef.current, previewBufferRef.current, params, false);
        }
      });
    } catch (err) {
      console.error('[FilterTuner] 이미지 로드 오류:', err);
      showToast('이미지를 불러오지 못했습니다.');
    } finally {
      setIsLoadingImage(false);
    }
  };

  const handleLoadSample = () => {
    triggerHaptic('light');
    const buffer = createSamplePreviewBuffer(760, 570);
    previewBufferRef.current = buffer;
    setShowOriginal(false);
    setImageMeta({
      name: '샘플 테스트 이미지',
      width: buffer.width,
      height: buffer.height,
      originalWidth: buffer.originalWidth,
      originalHeight: buffer.originalHeight,
    });
    requestAnimationFrame(() => {
      if (canvasRef.current && previewBufferRef.current) {
        renderFilteredToCanvas(canvasRef.current, previewBufferRef.current, params, false);
      }
    });
  };

  const handleFileInputChange = (e) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = '';
    if (file) handleFileLoad(file);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFileLoad(file);
  };

  const handleSliderChange = (key, value) => {
    const numeric = Number(value);
    setParams((prev) => {
      if (prev[key] === numeric) return prev;
      return { ...prev, [key]: numeric };
    });
  };

  const handleResetAll = () => {
    triggerHaptic('light');
    setParams({ ...DEFAULT_FILTER_PARAMS });
    setShowOriginal(false);
    showToast('모든 수치가 기본값(0)으로 초기화되었습니다.');
  };

  const handleCopyJson = async () => {
    triggerHaptic('light');
    const jsonString = JSON.stringify(params, null, 2);

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(jsonString);
      } else {
        throw new Error('Clipboard API unavailable');
      }
      showToast('복사되었습니다');
    } catch {
      // 비-HTTPS 로컬 환경 및 구형 브라우저 폴백
      try {
        const ta = document.createElement('textarea');
        ta.value = jsonString;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        showToast('복사되었습니다');
      } catch {
        showToast('클립보드 복사에 실패했습니다.');
      }
    }
  };

  // 원본 비교: 누르고 있으면 원본 표시 (220ms 이상 홀드 후 떼면 복귀, 짧은 탭은 토글)
  const handleComparePointerDown = (e) => {
    e.preventDefault();
    comparePressStartRef.current = Date.now();
    compareWasActiveOnDownRef.current = showOriginal;
    if (!showOriginal) {
      setShowOriginal(true);
    }
  };

  const handleComparePointerUp = () => {
    const heldMs = Date.now() - comparePressStartRef.current;
    if (compareWasActiveOnDownRef.current) {
      // 이미 토글 ON 상태였다면 탭/클릭으로 OFF
      setShowOriginal(false);
    } else if (heldMs >= 220) {
      // 길게 누르고 있던 상태면 손을 떼는 즉시 필터 화면으로 복귀
      setShowOriginal(false);
    }
    // 220ms 미만 짧은 탭이었다면 토글 ON 유지
  };

  const handleComparePointerLeave = () => {
    if (!compareWasActiveOnDownRef.current && Date.now() - comparePressStartRef.current >= 220) {
      setShowOriginal(false);
    }
  };

  const hasModifiedAny = Object.values(params).some((v) => v !== 0);

  return (
    <div className="filter-tuner-page w-full h-[100dvh] flex flex-col app-paper-bg text-neutral-900 overflow-hidden select-none">
      {/* 숨겨진 파일 인풋 */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileInputChange}
        className="hidden"
        aria-label="필터 튜닝 사진 업로드"
      />

      {/* 상단 헤더 */}
      <header className="w-full shrink-0 px-4 sm:px-6 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-3 border-b border-black/10 bg-[#f7f7f7]/90 backdrop-blur-sm flex items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              if (onBack) {
                onBack();
              } else {
                window.location.hash = '';
              }
            }}
            className="p-2 -ml-1.5 rounded-full hover:bg-black/5 active:scale-95 transition cursor-pointer shrink-0"
            title="다이어리로 돌아가기"
            aria-label="다이어리로 돌아가기"
          >
            <ArrowLeft size={20} strokeWidth={2.4} />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-black truncate">
                폴라로이드 필터 튜닝
              </h1>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-black text-white tracking-wider shrink-0">
                DEV
              </span>
            </div>
            <p className="text-[11px] text-neutral-500 truncate hidden sm:block">
              HTML5 Canvas 실시간 픽셀 색감 튜닝 · JSON 수치 추출
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {imageMeta && (
            <>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setIsPolaroidFramePreview((prev) => !prev);
                }}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition flex items-center gap-1 cursor-pointer ${
                  isPolaroidFramePreview
                    ? 'bg-black text-white border-black'
                    : 'bg-white text-neutral-700 border-neutral-200/90 hover:bg-neutral-50'
                }`}
                title="폴라로이드 종이 프레임 미리보기 전환"
              >
                <Frame size={13} />
                <span className="hidden xs:inline">프레임</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-white text-neutral-800 border border-neutral-200/90 hover:bg-neutral-50 active:scale-95 transition flex items-center gap-1 cursor-pointer"
                title="다른 사진 불러오기"
              >
                <ImageIcon size={13} />
                <span>사진 변경</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* 메인 2분할 워크스페이스: 데스크톱(좌 미리보기 / 우 슬라이더), 모바일(상 고정 미리보기 / 하 스크롤 슬라이더) */}
      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_390px] overflow-hidden">
        {/* ============================================================== */}
        {/* [좌측 / 상단] 사진 업로드 & HTML5 Canvas 실시간 미리보기 영역 */}
        {/* ============================================================== */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={handleDrop}
          className={`filter-tuner-preview-area relative flex flex-col items-center justify-center p-4 sm:p-6 shrink-0 h-[44vh] min-h-[250px] lg:h-full lg:min-h-0 border-b lg:border-b-0 lg:border-r border-black/10 transition-colors overflow-hidden ${
            isDragOver ? 'bg-black/[0.04]' : 'bg-transparent'
          }`}
        >
          {!imageMeta ? (
            <div className="w-full max-w-md flex flex-col items-center justify-center text-center bg-white/85 border border-dashed border-neutral-300 rounded-3xl p-6 sm:p-10 shadow-2xs">
              <div className="w-12 h-12 rounded-2xl bg-neutral-100 border border-neutral-200/80 flex items-center justify-center text-neutral-700 mb-3">
                <Upload size={22} strokeWidth={2.2} />
              </div>
              <h2 className="text-sm sm:text-base font-extrabold text-black tracking-tight">
                튜닝할 사진을 올려주세요
              </h2>
              <p className="text-[11px] sm:text-xs text-neutral-500 mt-1.5 leading-relaxed">
                클릭하거나 사진을 이곳으로 드래그하세요.<br />
                고해상도 사진도 60fps 실시간 미리보기에 맞게 자동 최적화됩니다.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 mt-5 w-full">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="filter-tuner-upload-btn flex-1 min-w-[130px] py-2.5 px-4 rounded-xl bg-black hover:bg-neutral-800 active:scale-95 text-white text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ImageIcon size={15} />
                  <span>사진 업로드</span>
                </button>
                <button
                  type="button"
                  onClick={handleLoadSample}
                  className="filter-tuner-sample-btn flex-1 min-w-[130px] py-2.5 px-4 rounded-xl bg-neutral-100 hover:bg-neutral-200/80 active:scale-95 text-neutral-800 border border-neutral-200 text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Sparkles size={15} />
                  <span>샘플 사진 열기</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-between gap-2.5 min-h-0">
              {/* 캔버스 컨테이너 */}
              <div className="flex-1 min-h-0 w-full flex items-center justify-center relative overflow-hidden">
                <div
                  className={`relative max-w-full max-h-full flex flex-col items-center justify-center transition-all ${
                    isPolaroidFramePreview
                      ? 'bg-[#FEFEFE] border border-black/10 p-3 pb-10 sm:p-3.5 sm:pb-12'
                      : ''
                  }`}
                >
                  <canvas
                    ref={canvasRef}
                    className={`filter-tuner-canvas block max-w-full ${
                      isPolaroidFramePreview
                        ? 'max-h-[calc(44vh-132px)] lg:max-h-[calc(100dvh-230px)] aspect-square object-cover'
                        : 'max-h-[calc(44vh-88px)] lg:max-h-[calc(100dvh-175px)] w-auto h-auto object-contain border border-black/10 bg-white'
                    }`}
                  />

                  {isPolaroidFramePreview && (
                    <div
                      style={{ fontFamily: "'Cafe24Ssukssuk', sans-serif", letterSpacing: '0.5px' }}
                      className="w-full text-right text-xs sm:text-sm text-[#111111] pt-3 pr-0.5 select-none"
                    >
                      오늘의 폴라로이드 색감 테스트
                    </div>
                  )}

                  {/* 원본 비교 상태 배지 */}
                  {showOriginal && (
                    <div className="filter-tuner-original-badge absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-black/80 text-white text-[11px] font-bold tracking-wide shadow-sm pointer-events-none animate-fadeIn">
                      원본 (필터 미적용)
                    </div>
                  )}

                  {isLoadingImage && (
                    <div className="absolute inset-0 bg-white/70 backdrop-blur-[1px] flex items-center justify-center">
                      <div className="w-6 h-6 rounded-full border-2 border-neutral-300 border-t-black animate-spin" />
                    </div>
                  )}
                </div>
              </div>

              {/* 미리보기 하단 컨트롤 바 (원본 비교 버튼 + 해상도 정보) */}
              <div className="w-full flex items-center justify-between gap-2 shrink-0 px-1">
                <div className="text-[11px] text-neutral-500 truncate min-w-0">
                  <span className="font-semibold text-neutral-700">{imageMeta.name}</span>
                  <span className="mx-1.5 text-neutral-300">|</span>
                  <span className="tabular-nums">
                    미리보기 {imageMeta.width}×{imageMeta.height}
                    {imageMeta.originalWidth !== imageMeta.width
                      ? ` (원본 ${imageMeta.originalWidth}×${imageMeta.originalHeight})`
                      : ''}
                  </span>
                </div>

                <button
                  type="button"
                  onPointerDown={handleComparePointerDown}
                  onPointerUp={handleComparePointerUp}
                  onPointerLeave={handleComparePointerLeave}
                  onPointerCancel={() => setShowOriginal(false)}
                  className={`filter-tuner-compare-btn shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold border transition flex items-center gap-1.5 cursor-pointer touch-none ${
                    showOriginal
                      ? 'bg-black text-white border-black shadow-sm'
                      : 'bg-white text-neutral-800 border-neutral-300 hover:bg-neutral-50 shadow-2xs'
                  }`}
                  title="누르고 있거나 클릭해 원본 사진 비교"
                >
                  <Eye size={14} strokeWidth={2.3} />
                  <span>{showOriginal ? '원본 보는 중' : '원본 비교'}</span>
                </button>
              </div>
            </div>
          )}
        </section>

        {/* ============================================================== */}
        {/* [우측 / 하단] 실시간 색감 조절 슬라이더 & JSON 복사 패널 */}
        {/* ============================================================== */}
        <aside className="filter-tuner-controls-panel flex-1 min-h-0 flex flex-col bg-white/95 lg:bg-[#FAFAFA] overflow-hidden">
          {/* 패널 헤더 */}
          <div className="px-4 sm:px-5 py-3 border-b border-neutral-200/80 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal size={14} className="text-neutral-700" />
              <span className="text-xs font-extrabold text-neutral-900">색감 파라미터 (8종)</span>
            </div>
            <span className="text-[10px] text-neutral-400">수치 클릭 시 개별 0 초기화</span>
          </div>

          {/* 슬라이더 목록 (스크롤 가능) */}
          <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-3.5 space-y-4">
            {FILTER_SLIDER_SPECS.map((spec) => {
              const val = params[spec.key];
              const isNonZero = val !== 0;
              const formattedVal = val > 0 ? `+${val}` : String(val);

              return (
                <div key={spec.key} className="filter-tuner-slider-row space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-baseline gap-1.5 min-w-0">
                      <label
                        htmlFor={`slider-${spec.key}`}
                        className="text-xs font-bold text-neutral-900 cursor-pointer"
                      >
                        {spec.label}
                      </label>
                      <span className="text-[10px] font-medium text-neutral-400 truncate">
                        {spec.enLabel}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSliderChange(spec.key, spec.defaultValue)}
                      className={`filter-tuner-value-badge min-w-[42px] px-2 py-0.5 rounded-lg text-[11px] font-extrabold tabular-nums text-center transition cursor-pointer ${
                        isNonZero
                          ? 'bg-black text-white'
                          : 'bg-neutral-100 text-neutral-500 hover:bg-neutral-200'
                      }`}
                      title="클릭하여 0으로 초기화"
                    >
                      {formattedVal}
                    </button>
                  </div>

                  <div className="relative flex items-center">
                    <input
                      id={`slider-${spec.key}`}
                      data-filter-key={spec.key}
                      type="range"
                      min={spec.min}
                      max={spec.max}
                      step={spec.step}
                      value={val}
                      onChange={(e) => handleSliderChange(spec.key, e.target.value)}
                      style={
                        spec.trackGradient
                          ? { background: spec.trackGradient }
                          : undefined
                      }
                      className={`filter-tuner-range w-full h-1.5 rounded-full appearance-none cursor-pointer accent-black ${
                        spec.trackGradient ? '' : 'bg-neutral-200'
                      }`}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-neutral-400 px-0.5">
                    <span>
                      {spec.min} · {spec.minHint}
                    </span>
                    {spec.min < 0 && <span className="text-neutral-300">0</span>}
                    <span>
                      {spec.maxHint} · {spec.max}
                    </span>
                  </div>
                </div>
              );
            })}

            {/* 현재 JSON 수치 미리보기 */}
            <div className="pt-2">
              <div className="text-[10px] font-bold text-neutral-400 mb-1.5 px-0.5">
                현재 필터 JSON 미리보기
              </div>
              <pre className="filter-tuner-json-preview w-full rounded-2xl bg-neutral-900 text-neutral-100 text-[11px] font-mono p-3 overflow-x-auto leading-relaxed select-text">
                {JSON.stringify(params, null, 2)}
              </pre>
            </div>
          </div>

          {/* 하단 고정 액션 버튼: 전체 초기화 + 현재 수치 JSON 복사 */}
          <div className="px-4 sm:px-5 pt-3 pb-[max(0.85rem,env(safe-area-inset-bottom,0.85rem))] border-t border-neutral-200/80 bg-white flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetAll}
              disabled={!hasModifiedAny}
              className="filter-tuner-reset-btn py-2.5 px-3.5 rounded-xl border border-neutral-200 bg-neutral-100 hover:bg-neutral-200 disabled:opacity-45 active:scale-95 text-neutral-800 text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed shrink-0"
            >
              <RotateCcw size={14} strokeWidth={2.3} />
              <span>전체 초기화</span>
            </button>

            <button
              type="button"
              onClick={handleCopyJson}
              className="filter-tuner-copy-json-btn flex-1 py-2.5 px-4 rounded-xl bg-black hover:bg-neutral-800 active:scale-95 text-white text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Copy size={14} strokeWidth={2.3} />
              <span>현재 수치 JSON 복사</span>
            </button>
          </div>
        </aside>
      </div>

      {/* 토스트 알림 ("복사되었습니다" 등) */}
      {toastMessage && (
        <div
          role="status"
          className="filter-tuner-toast fixed bottom-20 left-1/2 -translate-x-1/2 z-[120] bg-neutral-900/95 text-white text-xs font-bold py-2.5 px-4 rounded-full shadow-lg backdrop-blur-xs animate-fadeIn flex items-center gap-2 pointer-events-none"
        >
          <Check size={14} className="text-emerald-400 shrink-0" strokeWidth={2.8} />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
