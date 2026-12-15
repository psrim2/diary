import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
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
  ShieldAlert,
  Loader2,
  CloudUpload,
  Plus,
  Star,
  Trash2,
  Pencil,
  X,
} from 'lucide-react';
import {
  DEFAULT_FILTER_PARAMS,
  DEFAULT_SKIN_GLOW_VALUE,
  FILTER_SLIDER_SPECS,
  getPolaroidFilterLibrary,
  areFilterLibrariesEqual,
  preparePreviewBufferFromFile,
  createSamplePreviewBuffer,
  renderFilteredToCanvas,
} from '../utils/polaroidFilterEngine';
import {
  ADMIN_EMAIL,
  subscribeToAuthChanges,
  loginWithGoogle,
  handleRedirectLoginResult,
  subscribeToPolaroidFilterConfig,
  savePolaroidFilterLibrary,
} from '../firebase';
import { triggerHaptic } from '../utils/haptics';
import { restoreIOSChromeAfterKeyboard } from '../utils/iosViewport';

function cloneLibrary(lib) {
  return {
    presets: (lib?.presets || []).map((p) => ({
      ...p,
      params: { ...p.params },
    })),
    defaultPresetId: lib?.defaultPresetId || lib?.presets?.[0]?.id || 'default',
    updatedAtMs: lib?.updatedAtMs || 0,
  };
}

export default function FilterTunerPage({ onBack }) {
  // 관리자 계정(psrim2@gmail.com) 인증 가드 상태
  const [user, setUser] = useState(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // 현재 앱에 실시간 적용 중인 필터 프리셋 라이브러리 + 편집 중인 드래프트 라이브러리
  const [savedLibrary, setSavedLibrary] = useState(() => cloneLibrary(getPolaroidFilterLibrary()));
  const [draftPresets, setDraftPresets] = useState(() => cloneLibrary(getPolaroidFilterLibrary()).presets);
  const [draftDefaultPresetId, setDraftDefaultPresetId] = useState(
    () => getPolaroidFilterLibrary().defaultPresetId
  );
  const [selectedPresetId, setSelectedPresetId] = useState(
    () => getPolaroidFilterLibrary().defaultPresetId
  );
  const [isApplying, setIsApplying] = useState(false);
  const [lastAppliedAtMs, setLastAppliedAtMs] = useState(() => getPolaroidFilterLibrary().updatedAtMs || 0);
  const hasUserEditedRef = useRef(false);

  // 필터 이름 수정 / 기본 지정 / 삭제 / 새 필터 추가 팝업 모달 (모바일 키보드 위에 깔끔히 배치)
  // { mode: 'create' | 'edit', presetId?: string, name: string, isDefault: boolean } | null
  const [presetModal, setPresetModal] = useState(null);
  const modalNameInputRef = useRef(null);

  const selectedPreset =
    draftPresets.find((p) => p.id === selectedPresetId) || draftPresets[0];
  const params = selectedPreset?.params || DEFAULT_FILTER_PARAMS;

  useEffect(() => {
    if (presetModal && modalNameInputRef.current && typeof window !== 'undefined' && window.innerWidth >= 1024) {
      modalNameInputRef.current.focus();
      modalNameInputRef.current.select();
    }
  }, [Boolean(presetModal)]);

  const [imageMeta, setImageMeta] = useState(null); // { name, width, height, originalWidth, originalHeight }
  const [isLoadingImage, setIsLoadingImage] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [isPolaroidFramePreview, setIsPolaroidFramePreview] = useState(false);
  const [toastState, setToastState] = useState(null); // { message: string, type: 'success' | 'error' }

  const fileInputRef = useRef(null);
  const canvasRef = useRef(null);
  const previewBufferRef = useRef(null);
  const rafIdRef = useRef(null);
  const toastTimerRef = useRef(null);

  // 원본 비교 버튼: 길게 누르는 동안 원본 보기 + 짧게 탭 시 토글 모두 자연스럽게 지원
  const comparePressStartRef = useRef(0);
  const compareWasActiveOnDownRef = useRef(false);

  const showToast = useCallback((msg, type = 'success') => {
    setToastState({ message: msg, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastState(null);
    }, 2800);
  }, []);

  // 1. 인증 상태 감지 (오직 psrim2@gmail.com 관리자 계정만 접근 허용)
  useEffect(() => {
    handleRedirectLoginResult().catch(() => {});
    const unsubscribe = subscribeToAuthChanges((currentUser) => {
      setUser(currentUser || null);
      setIsAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  const isAuthorizedAdmin =
    Boolean(user) &&
    (user.email || '').trim().toLowerCase() === ADMIN_EMAIL.trim().toLowerCase();

  // 2. 관리자 인증 완료 시 Firestore 전역 폴라로이드 필터 프리셋 라이브러리 실시간 구독
  useEffect(() => {
    if (!isAuthorizedAdmin) return;
    const unsub = subscribeToPolaroidFilterConfig((liveLibrary, meta) => {
      const cloned = cloneLibrary(liveLibrary);
      setSavedLibrary(cloned);
      if (meta?.updatedAtMs || cloned.updatedAtMs) {
        setLastAppliedAtMs(meta?.updatedAtMs || cloned.updatedAtMs);
      }
      if (!hasUserEditedRef.current) {
        setDraftPresets(cloned.presets);
        setDraftDefaultPresetId(cloned.defaultPresetId);
        setSelectedPresetId((prevId) =>
          cloned.presets.some((p) => p.id === prevId) ? prevId : cloned.defaultPresetId
        );
      }
    });
    return () => unsub();
  }, [isAuthorizedAdmin]);

  const handleGoBack = () => {
    triggerHaptic('light');
    if (onBack) {
      onBack();
    } else {
      window.location.hash = '';
    }
  };

  const handleAdminLogin = async () => {
    setAuthError('');
    setIsLoggingIn(true);
    try {
      await loginWithGoogle(true);
    } catch (err) {
      if (err?.code !== 'auth/popup-closed-by-user') {
        setAuthError(err?.message || '로그인 중 오류가 발생했습니다.');
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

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
    if (!selectedPreset) return;
    const numeric = Number(value);
    hasUserEditedRef.current = true;
    setDraftPresets((prev) =>
      prev.map((preset) => {
        if (preset.id !== selectedPreset.id) return preset;
        if (preset.params[key] === numeric) return preset;
        return {
          ...preset,
          params: { ...preset.params, [key]: numeric },
        };
      })
    );
  };

  const closePresetModal = () => {
    setPresetModal(null);
    restoreIOSChromeAfterKeyboard();
  };

  const openCreatePresetModal = () => {
    triggerHaptic('light');
    setPresetModal({
      mode: 'create',
      name: `필터 ${draftPresets.length + 1}`,
      isDefault: false,
    });
  };

  const openEditPresetModal = (targetPreset = selectedPreset) => {
    if (!targetPreset) return;
    triggerHaptic('light');
    setPresetModal({
      mode: 'edit',
      presetId: targetPreset.id,
      name: targetPreset.name || '',
      isDefault: draftDefaultPresetId === targetPreset.id,
    });
  };

  const handleSubmitPresetModal = (e) => {
    e?.preventDefault();
    if (!presetModal) return;
    const cleanName = String(presetModal.name || '').trim().slice(0, 24);
    if (!cleanName) {
      showToast('필터 이름을 입력해 주세요.', 'error');
      return;
    }

    triggerHaptic('light');
    hasUserEditedRef.current = true;

    if (presetModal.mode === 'create') {
      const newId = `preset_${Date.now()}`;
      const newPreset = {
        id: newId,
        name: cleanName,
        params: { ...DEFAULT_FILTER_PARAMS, skinGlow: DEFAULT_SKIN_GLOW_VALUE },
        updatedAtMs: Date.now(),
      };
      setDraftPresets((prev) => [...prev, newPreset]);
      setSelectedPresetId(newId);
      if (presetModal.isDefault) {
        setDraftDefaultPresetId(newId);
      }
      setShowOriginal(false);
      closePresetModal();
      showToast(`'${cleanName}' 프리셋이 추가되었습니다. 슬라이더 조절 후 적용해 주세요.`);
    } else {
      const targetId = presetModal.presetId;
      setDraftPresets((prev) =>
        prev.map((preset) =>
          preset.id === targetId ? { ...preset, name: cleanName } : preset
        )
      );
      if (presetModal.isDefault) {
        setDraftDefaultPresetId(targetId);
      }
      closePresetModal();
      showToast(`'${cleanName}' 설정이 변경되었습니다. 적용 버튼으로 반영하세요.`);
    }
  };

  const handleDeletePresetFromModal = () => {
    if (!presetModal || presetModal.mode !== 'edit' || draftPresets.length <= 1) return;
    const targetId = presetModal.presetId;
    const target = draftPresets.find((p) => p.id === targetId);
    if (!target) return;
    triggerHaptic('light');
    hasUserEditedRef.current = true;
    const removedName = target.name || '필터';
    const nextList = draftPresets.filter((p) => p.id !== targetId);
    setDraftPresets(nextList);
    const nextSelected = nextList[0];
    setSelectedPresetId(nextSelected.id);
    if (draftDefaultPresetId === targetId) {
      setDraftDefaultPresetId(nextSelected.id);
    }
    closePresetModal();
    showToast(`'${removedName}' 프리셋을 삭제했습니다. 적용 버튼으로 반영하세요.`);
  };

  const handleResetAll = () => {
    if (!selectedPreset) return;
    triggerHaptic('light');
    hasUserEditedRef.current = true;
    setDraftPresets((prev) =>
      prev.map((preset) =>
        preset.id === selectedPreset.id
          ? { ...preset, params: { ...DEFAULT_FILTER_PARAMS } }
          : preset
      )
    );
    setShowOriginal(false);
    showToast('선택된 프리셋의 모든 수치가 0으로 초기화되었습니다.');
  };

  const handleRestoreApplied = () => {
    triggerHaptic('light');
    hasUserEditedRef.current = false;
    const cloned = cloneLibrary(savedLibrary);
    setDraftPresets(cloned.presets);
    setDraftDefaultPresetId(cloned.defaultPresetId);
    setSelectedPresetId((prevId) =>
      cloned.presets.some((p) => p.id === prevId) ? prevId : cloned.defaultPresetId
    );
    setShowOriginal(false);
    showToast('현재 앱에 적용된 프리셋 목록을 불러왔습니다.');
  };

  const handleApplyToApp = async () => {
    if (isApplying) return;
    triggerHaptic('medium');
    setIsApplying(true);
    try {
      const normalizedPresets = draftPresets.map((p, idx) => ({
        ...p,
        name: String(p.name || '').trim().slice(0, 24) || `필터 ${idx + 1}`,
      }));
      const result = await savePolaroidFilterLibrary({
        presets: normalizedPresets,
        defaultPresetId: draftDefaultPresetId,
      });
      hasUserEditedRef.current = false;
      const savedCloned = cloneLibrary(result.library);
      setSavedLibrary(savedCloned);
      setDraftPresets(savedCloned.presets);
      setDraftDefaultPresetId(savedCloned.defaultPresetId);
      setSelectedPresetId((prevId) =>
        savedCloned.presets.some((p) => p.id === prevId) ? prevId : savedCloned.defaultPresetId
      );
      if (result.updatedAtMs) {
        setLastAppliedAtMs(result.updatedAtMs);
      }
      if (result.savedToCloud) {
        showToast(`필터 ${savedCloned.presets.length}개가 앱 전체에 즉시 적용되었습니다!`, 'success');
      } else if (result.queuedOffline) {
        showToast('현재 기기에 즉시 적용됨 (온라인 연결 시 자동 동기화)', 'success');
      } else {
        showToast('로컬 앱에 즉시 적용되었습니다. (클라우드 미연결)', 'success');
      }
    } catch (err) {
      console.error('[FilterTuner] 앱 적용 오류:', err);
      showToast(`적용 실패: ${err?.message || '권한 또는 네트워크를 확인해 주세요.'}`, 'error');
    } finally {
      setIsApplying(false);
    }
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
  const draftLibrarySnapshot = {
    presets: draftPresets.map((p, idx) => ({
      ...p,
      name: String(p.name || '').trim().slice(0, 24) || `필터 ${idx + 1}`,
    })),
    defaultPresetId: draftDefaultPresetId,
  };
  const hasUnsavedChanges = !areFilterLibrariesEqual(draftLibrarySnapshot, savedLibrary);

  // 인증 확인 중 로딩 화면
  if (isAuthLoading) {
    return (
      <div className="filter-tuner-auth-loading w-full h-[100dvh] flex items-center justify-center app-paper-bg text-neutral-600 text-xs font-semibold gap-2">
        <Loader2 size={16} className="animate-spin" />
        <span>관리자 권한을 확인하는 중입니다...</span>
      </div>
    );
  }

  // 비로그인 또는 비인가 계정 접근 차단 게이트 (오직 psrim2@gmail.com만 허용)
  if (!isAuthorizedAdmin) {
    return (
      <div className="filter-tuner-auth-gate w-full h-[100dvh] overflow-y-auto app-paper-bg text-neutral-900">
        <div className="p-6 max-w-md mx-auto min-h-full flex flex-col justify-center">
          <button
            type="button"
            onClick={handleGoBack}
            className="self-start mb-6 text-sm font-semibold text-neutral-600 hover:text-black flex items-center space-x-1.5 px-3 py-1.5 rounded-xl hover:bg-black/5 transition cursor-pointer"
          >
            <ArrowLeft size={16} />
            <span>다이어리로 돌아가기</span>
          </button>

          <div className="rounded-3xl bg-white/95 border border-black/10 p-6 shadow-xs space-y-4">
            <div className="w-11 h-11 rounded-2xl bg-neutral-100 text-neutral-800 flex items-center justify-center">
              <ShieldAlert size={22} />
            </div>

            <div>
              <h1 className="text-lg font-extrabold text-black">
                관리자 전용 페이지
              </h1>
              <p className="text-xs text-neutral-500 mt-1 leading-relaxed">
                폴라로이드 필터 튜닝 및 실시간 적용 기능은 관리자 계정에서만 접근할 수 있습니다.
              </p>
            </div>

            {user && (
              <div
                role="alert"
                className="filter-tuner-access-denied rounded-2xl border border-red-200 bg-red-50/90 text-red-700 p-3.5 text-xs space-y-1"
              >
                <p className="font-bold">접근 권한이 없습니다</p>
                <p className="text-[11px] text-red-600/90">
                  현재 로그인 계정: {user.email || '알 수 없는 계정'}
                </p>
              </div>
            )}

            {authError && (
              <div className="rounded-2xl border border-red-200 bg-red-50 text-red-600 p-3 text-xs">
                {authError}
              </div>
            )}

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={handleAdminLogin}
                disabled={isLoggingIn}
                className="w-full py-2.5 px-4 rounded-xl bg-black hover:bg-neutral-800 disabled:opacity-50 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {isLoggingIn ? <Loader2 size={14} className="animate-spin" /> : null}
                <span>{user ? '관리자 계정으로 로그인' : '구글 로그인'}</span>
              </button>
              <button
                type="button"
                onClick={handleGoBack}
                className="w-full py-2.5 px-4 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-bold transition cursor-pointer"
              >
                다이어리로 돌아가기
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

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
            onClick={handleGoBack}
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
                ADMIN
              </span>
            </div>
            <p className="text-[11px] text-neutral-500 truncate hidden sm:block">
              HTML5 Canvas 실시간 색감 튜닝 · 재빌드 없이 앱 전체 즉시 적용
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
          className={`filter-tuner-preview-area relative flex flex-col items-center justify-center shrink-0 border-b lg:border-b-0 lg:border-r border-black/10 transition-colors overflow-hidden ${
            imageMeta
              ? 'h-[31vh] min-h-[196px] max-h-[270px] p-2.5 sm:p-4 lg:h-full lg:min-h-0 lg:max-h-none lg:p-6'
              : 'py-3 px-4 sm:py-4 lg:h-full lg:min-h-0 lg:p-6'
          } ${isDragOver ? 'bg-black/[0.04]' : 'bg-transparent'}`}
        >
          {!imageMeta ? (
            <div className="w-full max-w-md flex flex-col items-center justify-center text-center bg-white/85 border border-dashed border-neutral-300 rounded-2xl lg:rounded-3xl px-4 py-3.5 lg:p-10 shadow-2xs">
              <div className="hidden lg:flex w-12 h-12 rounded-2xl bg-neutral-100 border border-neutral-200/80 items-center justify-center text-neutral-700 mb-3">
                <Upload size={22} strokeWidth={2.2} />
              </div>
              <div className="flex items-center justify-center gap-1.5">
                <Upload size={14} strokeWidth={2.3} className="text-neutral-600 lg:hidden" />
                <h2 className="text-xs sm:text-sm lg:text-base font-extrabold text-black tracking-tight">
                  튜닝할 사진을 올려주세요
                </h2>
              </div>
              <p className="hidden lg:block text-xs text-neutral-500 mt-1.5 leading-relaxed">
                클릭하거나 사진을 이곳으로 드래그하세요.<br />
                고해상도 사진도 60fps 실시간 미리보기에 맞게 자동 최적화됩니다.
              </p>
              <div className="flex items-center justify-center gap-2 mt-2.5 lg:mt-5 w-full">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="filter-tuner-upload-btn flex-1 py-2 lg:py-2.5 px-3 lg:px-4 rounded-xl bg-black hover:bg-neutral-800 active:scale-95 text-white text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ImageIcon size={14} />
                  <span>사진 업로드</span>
                </button>
                <button
                  type="button"
                  onClick={handleLoadSample}
                  className="filter-tuner-sample-btn flex-1 py-2 lg:py-2.5 px-3 lg:px-4 rounded-xl bg-neutral-100 hover:bg-neutral-200/80 active:scale-95 text-neutral-800 border border-neutral-200 text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Sparkles size={14} />
                  <span>샘플 사진</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="w-full h-full flex items-center justify-center relative overflow-hidden">
              <div
                className={`relative max-w-full max-h-full flex flex-col items-center justify-center transition-all ${
                  isPolaroidFramePreview
                    ? 'bg-[#FEFEFE] border border-black/10 p-2 pb-7 sm:p-3 sm:pb-10'
                    : ''
                }`}
              >
                <canvas
                  ref={canvasRef}
                  className={`filter-tuner-canvas block max-w-full ${
                    isPolaroidFramePreview
                      ? 'max-h-[calc(31vh-56px)] lg:max-h-[calc(100dvh-210px)] aspect-square object-cover'
                      : 'max-h-[calc(31vh-20px)] lg:max-h-[calc(100dvh-135px)] w-auto h-auto object-contain border border-black/10 bg-white'
                  }`}
                />

                {isPolaroidFramePreview && (
                  <div
                    style={{ fontFamily: "'Cafe24Ssukssuk', sans-serif", letterSpacing: '0.5px' }}
                    className="w-full text-right text-[11px] sm:text-xs text-[#111111] pt-2 pr-0.5 select-none"
                  >
                    오늘의 폴라로이드 색감 테스트
                  </div>
                )}

                {/* 원본 비교 상태 배지 */}
                {showOriginal && (
                  <div className="filter-tuner-original-badge absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/80 text-white text-[10px] font-bold tracking-wide shadow-sm pointer-events-none animate-fadeIn">
                    원본
                  </div>
                )}

                {/* 원본 비교 오버레이 버튼 (이미지 우측 하단 겹침 배치 -> 세로 공간 절약) */}
                <button
                  type="button"
                  onPointerDown={handleComparePointerDown}
                  onPointerUp={handleComparePointerUp}
                  onPointerLeave={handleComparePointerLeave}
                  onPointerCancel={() => setShowOriginal(false)}
                  className={`filter-tuner-compare-btn absolute bottom-2 right-2 z-10 px-2.5 py-1 rounded-full text-[11px] font-bold border backdrop-blur-xs transition flex items-center gap-1 cursor-pointer touch-none shadow-sm ${
                    showOriginal
                      ? 'bg-black text-white border-black'
                      : 'bg-white/90 text-neutral-900 border-black/15 hover:bg-white'
                  }`}
                  title="누르고 있거나 클릭해 원본 사진 비교"
                >
                  <Eye size={12} strokeWidth={2.4} />
                  <span>{showOriginal ? '원본 중' : '원본 비교'}</span>
                </button>

                {isLoadingImage && (
                  <div className="absolute inset-0 bg-white/70 backdrop-blur-[1px] flex items-center justify-center">
                    <div className="w-6 h-6 rounded-full border-2 border-neutral-300 border-t-black animate-spin" />
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* ============================================================== */}
        {/* [우측 / 하단] 실시간 색감 조절 슬라이더 & JSON 복사 패널 */}
        {/* ============================================================== */}
        <aside className="filter-tuner-controls-panel flex-1 min-h-0 flex flex-col bg-white/95 lg:bg-[#FAFAFA] overflow-hidden">
          {/* 컴팩트 필터 프리셋 바 (이름 변경/기본 지정/삭제는 키보드 위 팝업으로 분리해 슬라이더 공간 극대화) */}
          <div className="filter-tuner-presets-section px-4 sm:px-5 py-2 border-b border-neutral-200/80 bg-neutral-50/80 space-y-1.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <SlidersHorizontal size={13} className="text-neutral-700 shrink-0" />
                <span className="text-xs font-extrabold text-neutral-900 truncate">
                  필터 ({draftPresets.length})
                </span>
                {hasUnsavedChanges ? (
                  <span className="filter-tuner-status-badge inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    미적용
                  </span>
                ) : (
                  <span className="filter-tuner-status-badge inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    적용 중
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {hasUnsavedChanges && (
                  <button
                    type="button"
                    onClick={handleRestoreApplied}
                    className="text-[10px] font-bold text-neutral-500 hover:text-black underline underline-offset-2 cursor-pointer"
                  >
                    복원
                  </button>
                )}
                {selectedPreset && (
                  <button
                    type="button"
                    onClick={() => openEditPresetModal(selectedPreset)}
                    className="filter-tuner-edit-preset-btn px-2 py-0.5 rounded-lg bg-white border border-neutral-200 hover:border-neutral-400 active:scale-95 text-[10px] font-bold text-neutral-700 flex items-center gap-1 transition cursor-pointer"
                    title="선택된 필터 이름 수정 · 기본 지정 · 삭제"
                  >
                    <Pencil size={10} />
                    <span>필터 설정</span>
                  </button>
                )}
              </div>
            </div>

            {/* 프리셋 칩 단일 행 + 새 필터 추가 버튼 */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {draftPresets.map((preset) => {
                const isSelected = preset.id === selectedPreset?.id;
                const isDefault = preset.id === draftDefaultPresetId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      if (isSelected) {
                        openEditPresetModal(preset);
                      } else {
                        triggerHaptic('light');
                        setSelectedPresetId(preset.id);
                        setShowOriginal(false);
                      }
                    }}
                    className={`filter-tuner-preset-chip shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                      isSelected
                        ? 'bg-black text-white border-black shadow-2xs'
                        : 'bg-white text-neutral-700 border-neutral-200 hover:border-neutral-400'
                    }`}
                    title={isSelected ? '다시 탭하여 이름 수정 / 설정 열기' : `${preset.name} 선택`}
                  >
                    {isDefault && (
                      <Star
                        size={10}
                        className={isSelected ? 'fill-amber-300 text-amber-300' : 'fill-amber-400 text-amber-400'}
                      />
                    )}
                    <span className="max-w-[96px] truncate">{preset.name || '이름 없음'}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={openCreatePresetModal}
                className="filter-tuner-add-preset-btn shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold bg-white text-neutral-800 border border-dashed border-neutral-400 hover:border-black hover:bg-neutral-100 active:scale-95 transition flex items-center gap-1 cursor-pointer"
                title="새 필터 프리셋 추가"
              >
                <Plus size={12} strokeWidth={2.5} />
                <span>새 필터</span>
              </button>
            </div>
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
              <div className="flex items-center justify-between text-[10px] font-bold text-neutral-400 mb-1.5 px-0.5">
                <span>현재 필터 JSON 미리보기</span>
                {lastAppliedAtMs > 0 && (
                  <span className="font-medium text-neutral-400">
                    최근 적용: {new Date(lastAppliedAtMs).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
              </div>
              <pre className="filter-tuner-json-preview w-full rounded-2xl bg-neutral-900 text-neutral-100 text-[11px] font-mono p-3 overflow-x-auto leading-relaxed select-text">
                {JSON.stringify(params, null, 2)}
              </pre>
            </div>
          </div>

          {/* 하단 고정 액션 버튼: 전체 초기화 + JSON 복사 + 앱 즉시 적용 */}
          <div className="px-4 sm:px-5 pt-3 pb-[max(0.85rem,env(safe-area-inset-bottom,0.85rem))] border-t border-neutral-200/80 bg-white flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetAll}
              disabled={!hasModifiedAny || isApplying}
              className="filter-tuner-reset-btn py-2.5 px-3 rounded-xl border border-neutral-200 bg-neutral-100 hover:bg-neutral-200 disabled:opacity-45 active:scale-95 text-neutral-800 text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed shrink-0"
              title="모든 수치를 0으로 초기화"
            >
              <RotateCcw size={14} strokeWidth={2.3} />
              <span>초기화</span>
            </button>

            <button
              type="button"
              onClick={handleCopyJson}
              className="filter-tuner-copy-json-btn py-2.5 px-3 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-100 active:scale-95 text-neutral-800 text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer shrink-0"
              title="현재 수치 JSON 복사"
            >
              <Copy size={14} strokeWidth={2.3} />
              <span>JSON</span>
            </button>

            <button
              type="button"
              onClick={handleApplyToApp}
              disabled={isApplying}
              className="filter-tuner-apply-btn flex-1 py-2.5 px-3.5 rounded-xl bg-black hover:bg-neutral-800 disabled:opacity-60 active:scale-95 text-white text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
            >
              {isApplying ? (
                <>
                  <Loader2 size={14} className="animate-spin" strokeWidth={2.5} />
                  <span>적용 중...</span>
                </>
              ) : (
                <>
                  <CloudUpload size={14} strokeWidth={2.3} />
                  <span>{hasUnsavedChanges ? '앱에 즉시 적용' : '현재 수치 적용됨'}</span>
                </>
              )}
            </button>
          </div>
        </aside>
      </div>

      {/* 필터 이름 수정 · 기본 지정 · 삭제 · 새 필터 추가 팝업 (모바일 키보드 위에 안전하게 배치) */}
      {presetModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="filter-tuner-preset-modal-backdrop fixed inset-0 z-[130] flex items-start sm:items-center justify-center bg-black/45 px-4 pt-[calc(env(safe-area-inset-top,0px)+3.5rem)] sm:pt-4 pb-4 overflow-y-auto overscroll-contain"
            onClick={closePresetModal}
          >
            <form
              onSubmit={handleSubmitPresetModal}
              onClick={(e) => e.stopPropagation()}
              className="filter-tuner-preset-modal bg-white w-full max-w-xs sm:max-w-sm rounded-3xl shadow-2xl border border-neutral-200 p-5 flex flex-col gap-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-black text-black tracking-tight">
                  {presetModal.mode === 'create' ? '새 필터 프리셋 추가' : '필터 프리셋 설정'}
                </h3>
                <button
                  type="button"
                  onClick={closePresetModal}
                  className="p-1.5 -mr-1 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 transition cursor-pointer"
                  aria-label="닫기"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="filter-preset-modal-name"
                  className="text-[11px] font-bold text-neutral-600 block px-0.5"
                >
                  필터 이름
                </label>
                <input
                  id="filter-preset-modal-name"
                  ref={modalNameInputRef}
                  type="text"
                  maxLength={24}
                  value={presetModal.name}
                  onChange={(e) =>
                    setPresetModal((prev) => (prev ? { ...prev, name: e.target.value } : prev))
                  }
                  onBlur={() => restoreIOSChromeAfterKeyboard()}
                  placeholder="예: 따뜻한 필름, 흑백 감성"
                  className="filter-tuner-preset-name-input w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 focus:border-black focus:ring-2 focus:ring-black/10 text-[16px] leading-snug font-bold text-neutral-900 bg-neutral-50 focus:bg-white outline-none transition select-text"
                />
              </div>

              {/* 새 사진 기본 필터 지정 토글 */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setPresetModal((prev) =>
                    prev
                      ? {
                          ...prev,
                          isDefault:
                            prev.mode === 'edit' && draftDefaultPresetId === prev.presetId
                              ? true
                              : !prev.isDefault,
                        }
                      : prev
                  );
                }}
                className={`filter-tuner-set-default-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-left transition cursor-pointer ${
                  presetModal.isDefault
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-neutral-50 text-neutral-800 border-neutral-200 hover:border-neutral-400'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Star
                    size={15}
                    className={
                      presetModal.isDefault
                        ? 'fill-amber-300 text-amber-300'
                        : 'text-neutral-400'
                    }
                  />
                  <div>
                    <div className="text-xs font-bold">새 사진 기본 필터로 지정</div>
                    <div
                      className={`text-[10px] ${
                        presetModal.isDefault ? 'text-neutral-300' : 'text-neutral-500'
                      }`}
                    >
                      사진 첨부 시 처음 자동 적용되는 필터
                    </div>
                  </div>
                </div>
                <span
                  className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                    presetModal.isDefault
                      ? 'bg-white/20 text-white'
                      : 'bg-neutral-200/80 text-neutral-600'
                  }`}
                >
                  {presetModal.isDefault ? '기본 ON' : 'OFF'}
                </span>
              </button>

              {/* 하단 액션 버튼 (삭제 + 취소/저장) */}
              <div className="flex items-center gap-2 pt-1">
                {presetModal.mode === 'edit' && (
                  <button
                    type="button"
                    onClick={handleDeletePresetFromModal}
                    disabled={draftPresets.length <= 1}
                    className="filter-tuner-delete-preset-btn py-2.5 px-3 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 disabled:opacity-35 disabled:cursor-not-allowed text-red-600 text-xs font-bold transition flex items-center gap-1 cursor-pointer shrink-0"
                    title={draftPresets.length <= 1 ? '최소 1개의 필터가 필요합니다' : '이 프리셋 삭제'}
                  >
                    <Trash2 size={14} />
                    <span>삭제</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={closePresetModal}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-bold transition cursor-pointer"
                >
                  취소
                </button>

                <button
                  type="submit"
                  disabled={!presetModal.name.trim()}
                  className="filter-tuner-modal-confirm-btn flex-1 py-2.5 px-3 rounded-xl bg-black hover:bg-neutral-800 disabled:opacity-40 text-white text-xs font-bold transition cursor-pointer"
                >
                  {presetModal.mode === 'create' ? '추가' : '확인'}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* 토스트 알림 ("복사되었습니다", "앱 전체 폴라로이드에 즉시 적용되었습니다!" 등) */}
      {toastState?.message && (
        <div
          role="status"
          className="filter-tuner-toast fixed bottom-20 left-1/2 -translate-x-1/2 z-[120] max-w-[90vw] bg-neutral-900/95 text-white text-xs font-bold py-2.5 px-4 rounded-full shadow-lg backdrop-blur-xs animate-fadeIn flex items-center gap-2 pointer-events-none"
        >
          {toastState.type === 'error' ? (
            <ShieldAlert size={14} className="text-red-400 shrink-0" strokeWidth={2.6} />
          ) : (
            <Check size={14} className="text-emerald-400 shrink-0" strokeWidth={2.8} />
          )}
          <span className="truncate">{toastState.message}</span>
        </div>
      )}
    </div>
  );
}
