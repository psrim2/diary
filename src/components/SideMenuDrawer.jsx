import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  LogOut,
  LogIn,
  Info,
  Share2,
  ExternalLink,
  Check,
  User,
  Shield,
  ChevronRight,
  Edit3,
  Type,
  FileText,
  SlidersHorizontal,
} from 'lucide-react';
import { triggerHaptic } from '../utils/haptics';
import { ADMIN_EMAIL, FONTS, FONT_SIZES, PAPER_STYLES, DEFAULT_EDITOR_PREFS, getFontLetterSpacing } from '../constants';
import { restoreIOSChromeAfterKeyboard, refreshIOSStatusBarTint } from '../utils/iosViewport';

// 화면 한 줄 표기를 위한 시각적 문자 길이 계산 (한글/전각 1.5, 영문/숫자/공백 1)
const MAX_DIARY_NAME_CHARS = 18;
const MAX_DIARY_NAME_VISUAL = 18;

function getVisualLength(str) {
  let len = 0;
  for (const ch of String(str || '')) {
    // 한글, 한자, 전각 문자, 이모지 등은 1.5배 폭으로 계산
    if (/[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF\u3000-\u9FFF\uFF00-\uFFEF]/.test(ch)) {
      len += 1.5;
    } else {
      len += 1;
    }
  }
  return len;
}

export default function SideMenuDrawer({
  isOpen,
  onClose,
  user,
  diaryName,
  onChangeDiaryName,
  onLogin,
  onLogout,
  onOpenAdmin,
  onOpenFilterTuner,
  editorPrefs = DEFAULT_EDITOR_PREFS,
  onUpdateEditorPrefs,
}) {
  const [isVersionModalOpen, setIsVersionModalOpen] = useState(false);
  const [isRenameModalOpen, setIsRenameModalOpen] = useState(false);
  const [isFontPrefModalOpen, setIsFontPrefModalOpen] = useState(false);
  const [isPaperPrefModalOpen, setIsPaperPrefModalOpen] = useState(false);
  const [tempDiaryName, setTempDiaryName] = useState(diaryName || '');
  const [tempFontFamily, setTempFontFamily] = useState(editorPrefs?.defaultFontFamily || DEFAULT_EDITOR_PREFS.defaultFontFamily);
  const [tempFontSize, setTempFontSize] = useState(editorPrefs?.defaultFontSize || DEFAULT_EDITOR_PREFS.defaultFontSize);
  const [tempPaperStyle, setTempPaperStyle] = useState(editorPrefs?.defaultPaperStyle || DEFAULT_EDITOR_PREFS.defaultPaperStyle);
  const [toastMessage, setToastMessage] = useState(null);
  const renameInputRef = useRef(null);
  const prevOpenRef = useRef(isOpen);

  const currentFontObj =
    FONTS.find((f) => f.family === (editorPrefs?.defaultFontFamily || DEFAULT_EDITOR_PREFS.defaultFontFamily)) || FONTS[0];
  const currentFontSize = Number(editorPrefs?.defaultFontSize) || DEFAULT_EDITOR_PREFS.defaultFontSize;
  const currentPaperObj =
    PAPER_STYLES.find((p) => p.id === (editorPrefs?.defaultPaperStyle || DEFAULT_EDITOR_PREFS.defaultPaperStyle)) || PAPER_STYLES[1];

  // 사이드바가 닫힐 때 iOS 상태바/인디케이터 색상이 어둡게 남지 않도록 복원
  useEffect(() => {
    if (prevOpenRef.current && !isOpen) {
      restoreIOSChromeAfterKeyboard();
    }
    prevOpenRef.current = isOpen;
  }, [isOpen]);

  const closeRenameModal = () => {
    renameInputRef.current?.blur();
    setIsRenameModalOpen(false);
    restoreIOSChromeAfterKeyboard();
  };

  useEffect(() => {
    // 데스크톱 환경에서만 자동 포커스 (모바일에서는 키보드 즉시 상승 시 화면 충돌 및 잔 흔들림 방지)
    if (isRenameModalOpen && renameInputRef.current && typeof window !== 'undefined' && window.innerWidth >= 1024) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [isRenameModalOpen]);

  // ESC 키로 드로어/모달 닫기
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isOpen) {
        if (isRenameModalOpen) {
          closeRenameModal();
        } else if (isFontPrefModalOpen) {
          setIsFontPrefModalOpen(false);
          refreshIOSStatusBarTint();
        } else if (isPaperPrefModalOpen) {
          setIsPaperPrefModalOpen(false);
          refreshIOSStatusBarTint();
        } else if (isVersionModalOpen) {
          setIsVersionModalOpen(false);
          refreshIOSStatusBarTint();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isVersionModalOpen, isRenameModalOpen, isFontPrefModalOpen, isPaperPrefModalOpen, onClose]);

  // 토스트 메시지 2.5초 후 자동 숨김
  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => {
      setToastMessage(null);
    }, 2500);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const showToast = (msg) => {
    setToastMessage(msg);
  };

  // 앱 공유 기능 (Web Share API 지원 시 네이티브 시트 호출, 미지원 시 클립보드 복사)
  const handleShareApp = async () => {
    triggerHaptic('light');
    const shareUrl = typeof window !== 'undefined' ? window.location.origin : '';
    const shareData = {
      title: diaryName || '아날로그 다이어리 - My Analog Diary',
      text: '나만의 감성으로 기록하는 아날로그 다이어리',
      url: shareUrl,
    };

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share(shareData);
        return;
      } catch (err) {
        if (err.name === 'AbortError') {
          return;
        }
      }
    }

    // 클립보드 복사 폴백
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        showToast('다이어리 링크가 클립보드에 복사되었습니다!');
      } else {
        showToast('주소를 복사할 수 없습니다.');
      }
    } catch {
      showToast('주소 복사 중 오류가 발생했습니다.');
    }
  };

  if (!isOpen) return null;

  // 오직 관리자 계정(psrim2@gmail.com)에게만 관리자 페이지 노출
  const isAdmin = !!user && (user.email || '').trim().toLowerCase() === ADMIN_EMAIL.trim().toLowerCase();

  return createPortal(
    <>
      {/* 1. 배경 어두운 딤드 오버레이 */}
      <div
        className="fixed inset-0 z-50 bg-black/40 backdrop-blur-2xs transition-opacity duration-300 animate-fadeIn"
        onClick={() => {
          triggerHaptic('light');
          onClose();
        }}
      />

      {/* 2. 좌측 슬라이드 사이드 드로어 패널 */}
      <div
        role="dialog"
        aria-modal="true"
        className="fixed top-0 left-0 bottom-0 z-50 w-[300px] max-w-[85vw] bg-[#F8F8F8] shadow-2xl flex flex-col justify-between border-r border-neutral-200/90 animate-slideInLeft overflow-hidden"
      >
        {/* 상단 헤더 & 컨텐츠 영역 */}
        <div className="flex-1 flex flex-col overflow-y-auto">
          {/* 드로어 상단 바 (앱 이름 & 닫기 버튼) */}
          <div className="px-5 pt-[calc(0.5rem+env(safe-area-inset-top,0px))] pb-3 flex items-center justify-between border-b border-neutral-200/70 shrink-0">
            <div className="flex items-center space-x-2">
              <span className="text-lg">📓</span>
              <span className="font-black text-neutral-900 text-sm tracking-tight truncate max-w-[170px]">
                {diaryName || 'My Analog Diary'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onClose();
              }}
              className="w-8 h-8 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-600 flex items-center justify-center transition active:scale-95 cursor-pointer"
              title="메뉴 닫기"
            >
              <X size={16} strokeWidth={2.4} />
            </button>
          </div>

          <div className="p-4 space-y-4">
            {/* 1. 상단: 구글 계정 연동 프로필 영역 */}
            {user ? (
              <div className="p-3.5 bg-white rounded-2xl border border-neutral-200/80 shadow-2xs flex items-center space-x-3">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || '구글 프로필'}
                    className="w-11 h-11 rounded-full object-cover border border-neutral-200 shrink-0 select-none"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-full bg-neutral-100 text-neutral-700 font-bold flex items-center justify-center text-sm border border-neutral-200 shrink-0 select-none">
                    {(user.displayName || user.email || 'G')[0].toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center space-x-1.5">
                    <span className="text-xs font-bold text-neutral-900 truncate block">
                      {user.displayName || 'Google 사용자'}
                    </span>
                    <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold shrink-0">
                      연동됨
                    </span>
                  </div>
                  <p className="text-[11px] text-neutral-500 truncate mt-0.5">
                    {user.email}
                  </p>
                </div>
              </div>
            ) : (
              <div className="p-3.5 bg-white rounded-2xl border border-neutral-200/80 shadow-2xs space-y-2.5">
                <div className="flex items-center space-x-2.5">
                  <div className="w-9 h-9 rounded-full bg-neutral-100 border border-neutral-200 flex items-center justify-center shrink-0 text-neutral-400">
                    <User size={18} />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-neutral-900">게스트 모드</div>
                    <div className="text-[10px] text-neutral-400">기기 로컬에 저장 중</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    onLogin();
                    onClose();
                  }}
                  className="w-full py-2 px-3 rounded-xl bg-neutral-900 hover:bg-black active:scale-98 transition flex items-center justify-center space-x-2 shadow-2xs cursor-pointer font-bold text-xs text-white"
                >
                  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.8-2.4 3.65v3.03h3.88c2.27-2.09 3.66-5.17 3.66-9.12z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.03c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.27v3.13C3.25 21.31 7.31 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.29c-.25-.72-.38-1.49-.38-2.29s.13-1.57.38-2.29V6.57H1.27C.46 8.19 0 10.04 0 12s.46 3.81 1.27 5.43l4.01-3.14z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.69 1.27 6.57l4.01 3.14c.95-2.83 3.6-4.96 6.72-4.96z"
                    />
                  </svg>
                  <span>Google 계정 연동하기</span>
                </button>
                <p className="text-[10px] text-neutral-400 text-center leading-tight">
                  로그인 시 다른 기기에서도 실시간 동기화됩니다.
                </p>
              </div>
            )}

            {/* 1.5. 설정 분류 (다이어리명 변경) */}
            <div className="space-y-1">
              <div className="text-[10px] font-bold text-neutral-400 px-2 pb-1">설정</div>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setTempDiaryName(diaryName || '');
                  setIsRenameModalOpen(true);
                }}
                className="side-menu-rename-btn w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-neutral-100 transition active:scale-98 text-left text-neutral-700 group cursor-pointer"
              >
                <div className="flex items-center space-x-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-neutral-100 group-hover:bg-neutral-200/80 text-neutral-600 flex items-center justify-center transition shrink-0">
                    <Edit3 size={16} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold">다이어리명 변경</div>
                    <div className="text-[10px] text-neutral-400 truncate max-w-[165px]">
                      {diaryName || 'My Analog Diary'}
                    </div>
                  </div>
                </div>
                <ChevronRight size={14} className="text-neutral-300 group-hover:text-neutral-500 shrink-0" />
              </button>

              {/* 기본 글꼴 · 크기 설정 */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setTempFontFamily(editorPrefs?.defaultFontFamily || DEFAULT_EDITOR_PREFS.defaultFontFamily);
                  setTempFontSize(Number(editorPrefs?.defaultFontSize) || DEFAULT_EDITOR_PREFS.defaultFontSize);
                  setIsFontPrefModalOpen(true);
                }}
                className="side-menu-font-pref-btn w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-neutral-100 transition active:scale-98 text-left text-neutral-700 group cursor-pointer"
              >
                <div className="flex items-center space-x-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-neutral-100 group-hover:bg-neutral-200/80 text-neutral-600 flex items-center justify-center transition shrink-0">
                    <Type size={16} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold">기본 글꼴 · 크기</div>
                    <div className="text-[10px] text-neutral-400 truncate max-w-[165px]">
                      {currentFontObj.name} · {currentFontSize}px
                    </div>
                  </div>
                </div>
                <ChevronRight size={14} className="text-neutral-300 group-hover:text-neutral-500 shrink-0" />
              </button>

              {/* 기본 속지 배경 설정 */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setTempPaperStyle(editorPrefs?.defaultPaperStyle || DEFAULT_EDITOR_PREFS.defaultPaperStyle);
                  setIsPaperPrefModalOpen(true);
                }}
                className="side-menu-paper-pref-btn w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-neutral-100 transition active:scale-98 text-left text-neutral-700 group cursor-pointer"
              >
                <div className="flex items-center space-x-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-neutral-100 group-hover:bg-neutral-200/80 text-neutral-600 flex items-center justify-center transition shrink-0">
                    <FileText size={16} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold">기본 속지 배경</div>
                    <div className="text-[10px] text-neutral-400 truncate max-w-[165px]">
                      {currentPaperObj.name} ({currentPaperObj.desc})
                    </div>
                  </div>
                </div>
                <ChevronRight size={14} className="text-neutral-300 group-hover:text-neutral-500 shrink-0" />
              </button>
            </div>

            {/* 2. 핵심 요청 3가지 메뉴 (로그아웃 / 앱 버전 보기 / 앱 공유) */}
            <div className="space-y-1">
              <div className="text-[10px] font-bold text-neutral-400 px-2 pb-1">계정 및 앱 관리</div>

              {/* 2-1. 로그아웃 버튼 (로그인 시 로그아웃, 미로그인 시 로그인) */}
              {user ? (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    onClose();
                    onLogout();
                  }}
                  className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-neutral-100 transition active:scale-98 text-left text-neutral-700 hover:text-red-600 group cursor-pointer"
                >
                  <div className="flex items-center space-x-3">
                    <div className="w-8 h-8 rounded-lg bg-neutral-100 group-hover:bg-red-50 group-hover:text-red-500 flex items-center justify-center transition shrink-0">
                      <LogOut size={16} />
                    </div>
                    <div>
                      <div className="text-xs font-bold">로그아웃</div>
                      <div className="text-[10px] text-neutral-400">계정 연동 해제 및 데이터 정리</div>
                    </div>
                  </div>
                  <ChevronRight size={14} className="text-neutral-300 group-hover:text-neutral-500 shrink-0" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    onClose();
                    onLogin();
                  }}
                  className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-neutral-100 transition active:scale-98 text-left text-neutral-700 hover:text-blue-600 group cursor-pointer"
                >
                  <div className="flex items-center space-x-3">
                    <div className="w-8 h-8 rounded-lg bg-neutral-100 group-hover:bg-blue-50 group-hover:text-blue-500 flex items-center justify-center transition shrink-0">
                      <LogIn size={16} />
                    </div>
                    <div>
                      <div className="text-xs font-bold">Google 계정 로그인</div>
                      <div className="text-[10px] text-neutral-400">클라우드 데이터 연동</div>
                    </div>
                  </div>
                  <ChevronRight size={14} className="text-neutral-300 group-hover:text-neutral-500 shrink-0" />
                </button>
              )}

              {/* 2-2. 앱 버전 보기 버튼 */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setIsVersionModalOpen(true);
                }}
                className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-neutral-100 transition active:scale-98 text-left text-neutral-700 group cursor-pointer"
              >
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-lg bg-neutral-100 group-hover:bg-neutral-200/80 text-neutral-600 flex items-center justify-center transition shrink-0">
                    <Info size={16} />
                  </div>
                  <div>
                    <div className="text-xs font-bold">앱 버전 보기</div>
                    <div className="text-[10px] text-neutral-400">버전 정보 및 업데이트 내역</div>
                  </div>
                </div>
                <span className="text-[10px] font-bold text-neutral-500 bg-neutral-200/70 px-2 py-0.5 rounded-full shrink-0">
                  v2.0
                </span>
              </button>

              {/* 2-3. 앱 공유 버튼 */}
              <button
                type="button"
                onClick={handleShareApp}
                className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-neutral-100 transition active:scale-98 text-left text-neutral-700 group cursor-pointer"
              >
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-lg bg-neutral-100 group-hover:bg-neutral-200/80 text-neutral-600 flex items-center justify-center transition shrink-0">
                    <Share2 size={16} />
                  </div>
                  <div>
                    <div className="text-xs font-bold">앱 공유하기</div>
                    <div className="text-[10px] text-neutral-400">다이어리 링크 전달하기</div>
                  </div>
                </div>
                <ChevronRight size={14} className="text-neutral-300 group-hover:text-neutral-500 shrink-0" />
              </button>

              {/* 관리자 전용 메뉴 (오직 psrim2@gmail.com 계정에게만 노출 & SPA 모드로 404 없이 즉시 이동) */}
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      onClose();
                      if (onOpenAdmin) {
                        onOpenAdmin();
                      } else {
                        window.location.hash = 'admin';
                      }
                    }}
                    className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-neutral-100 text-neutral-900 transition active:scale-98 group cursor-pointer mt-2 border-t border-neutral-200/60 pt-3 text-left"
                  >
                    <div className="flex items-center space-x-3">
                      <div className="w-8 h-8 rounded-lg bg-neutral-200/80 text-neutral-800 flex items-center justify-center transition shrink-0">
                        <Shield size={16} />
                      </div>
                      <div>
                        <div className="text-xs font-bold flex items-center space-x-1">
                          <span>스티커 관리자 페이지</span>
                          <span className="text-[9px] font-extrabold px-1 py-0.2 rounded bg-black text-white">ADMIN</span>
                        </div>
                        <div className="text-[10px] text-neutral-500">에셋 등록 및 삭제 관리</div>
                      </div>
                    </div>
                    <ChevronRight size={14} className="text-neutral-400 group-hover:text-neutral-600 shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      onClose();
                      if (onOpenFilterTuner) {
                        onOpenFilterTuner();
                      } else {
                        window.location.hash = 'filter-tuner';
                      }
                    }}
                    className="side-menu-filter-tuner-btn w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-neutral-100 text-neutral-900 transition active:scale-98 group cursor-pointer text-left"
                  >
                    <div className="flex items-center space-x-3">
                      <div className="w-8 h-8 rounded-lg bg-neutral-200/80 text-neutral-800 flex items-center justify-center transition shrink-0">
                        <SlidersHorizontal size={16} />
                      </div>
                      <div>
                        <div className="text-xs font-bold flex items-center space-x-1">
                          <span>폴라로이드 필터 튜닝</span>
                          <span className="text-[9px] font-extrabold px-1 py-0.2 rounded bg-black text-white">ADMIN</span>
                        </div>
                        <div className="text-[10px] text-neutral-500">실시간 색감 조정 · 앱 즉시 적용</div>
                      </div>
                    </div>
                    <ChevronRight size={14} className="text-neutral-400 group-hover:text-neutral-600 shrink-0" />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* 하단 푸터 (버전 정보 및 카피라이트) */}
        <div className="px-5 py-3.5 border-t border-neutral-200/70 bg-neutral-50/70 shrink-0 text-center">
          <div className="text-[10px] font-bold text-neutral-400">
            My Analog Diary • v2.0
          </div>
        </div>
      </div>

      {/* 2.5. 다이어리명 변경 팝업 모달 */}
      {isRenameModalOpen && (() => {
        const trimmedName = tempDiaryName.trim();
        const visualLen = getVisualLength(tempDiaryName);
        const isTooLong = visualLen > MAX_DIARY_NAME_VISUAL;
        const canSave = trimmedName.length > 0 && !isTooLong;

        const handleSubmitRename = (e) => {
          e?.preventDefault();
          if (!canSave) return;
          triggerHaptic('light');
          onChangeDiaryName?.(trimmedName);
          closeRenameModal();
          showToast('다이어리명이 변경되었습니다!');
        };

        return createPortal(
          <div
            className="fixed inset-0 z-[110] flex items-start sm:items-center justify-center bg-black/45 px-4 pt-[calc(env(safe-area-inset-top,0px)+3.5rem)] sm:pt-4 pb-4 overflow-y-auto overscroll-contain"
            onClick={closeRenameModal}
          >
            <form
              onSubmit={handleSubmitRename}
              onClick={(e) => e.stopPropagation()}
              className="diary-rename-modal bg-white w-full max-w-xs sm:max-w-sm rounded-3xl shadow-2xl border border-neutral-200 p-6 flex flex-col"
            >
              <h3 className="text-base sm:text-lg font-black text-black tracking-tight text-center">
                다이어리명 변경
              </h3>
              <p className="text-[11px] sm:text-xs text-neutral-500 mt-1.5 text-center leading-relaxed">
                화면에 한 줄로 깔끔하게 표기되도록
                <br />
                <span className="font-semibold text-neutral-700">한글 12자 · 영문 18자 이내</span>로 입력해 주세요.
              </p>

              <div className="mt-4">
                <input
                  ref={renameInputRef}
                  type="text"
                  value={tempDiaryName}
                  onChange={(e) => setTempDiaryName(e.target.value)}
                  onBlur={() => restoreIOSChromeAfterKeyboard()}
                  maxLength={MAX_DIARY_NAME_CHARS}
                  placeholder="다이어리 이름을 입력하세요"
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-[16px] leading-snug font-bold text-neutral-900 bg-neutral-50 focus:bg-white focus:outline-none transition ${
                    isTooLong
                      ? 'border-orange-400 focus:ring-2 focus:ring-orange-200'
                      : 'border-neutral-200 focus:border-black focus:ring-2 focus:ring-black/10'
                  }`}
                />
                <div className="flex items-center justify-between mt-1.5 px-1">
                  <span className={`text-[10px] font-medium ${isTooLong ? 'text-orange-600' : 'text-neutral-400'}`}>
                    {isTooLong
                      ? '한 줄 표기 길이를 초과했어요. 조금 줄여주세요.'
                      : '한 줄 표기 기준: 한글 최대 12자 / 영문 최대 18자'}
                  </span>
                  <span className={`text-[10px] font-bold shrink-0 ml-2 ${isTooLong ? 'text-orange-600' : 'text-neutral-400'}`}>
                    {tempDiaryName.length}/{MAX_DIARY_NAME_CHARS}
                  </span>
                </div>
              </div>

              <div className="flex items-center space-x-2.5 w-full mt-5">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    closeRenameModal();
                  }}
                  className="flex-1 py-2.5 px-3 rounded-xl border border-neutral-200 bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 text-xs font-bold transition cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={!canSave}
                  className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold transition shadow-xs ${
                    canSave
                      ? 'bg-black hover:bg-neutral-800 active:scale-95 text-white cursor-pointer'
                      : 'bg-neutral-200 text-neutral-400 cursor-not-allowed'
                  }`}
                >
                  변경하기
                </button>
              </div>
            </form>
          </div>,
          document.body
        );
      })()}

      {/* 2.6. 기본 글꼴 · 크기 설정 모달 */}
      {isFontPrefModalOpen && (() => {
        const previewFontObj = FONTS.find((f) => f.family === tempFontFamily) || FONTS[0];
        const previewWeight = previewFontObj?.weight || (tempFontFamily.includes('Paperlogy') ? 600 : 'normal');
        const closeFontModal = () => {
          setIsFontPrefModalOpen(false);
          refreshIOSStatusBarTint();
        };

        return createPortal(
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/45 p-4 overflow-y-auto overscroll-contain animate-fadeIn"
            onClick={closeFontModal}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="diary-font-pref-modal bg-white w-full max-w-xs sm:max-w-sm rounded-3xl shadow-2xl border border-neutral-200 p-5 sm:p-6 flex flex-col"
            >
              <h3 className="text-base sm:text-lg font-black text-black tracking-tight text-center">
                기본 글꼴 · 크기
              </h3>
              <p className="text-[11px] text-neutral-500 mt-1 text-center">
                새 글상자 추가 시 기본으로 적용되는 글꼴과 크기입니다.
              </p>

              {/* 실시간 미리보기 */}
              <div className="mt-4 rounded-2xl border border-neutral-200/80 app-paper-bg px-4 py-3.5 min-h-[72px] flex items-center justify-center overflow-hidden">
                <p
                  style={{
                    fontFamily: tempFontFamily,
                    fontWeight: previewWeight,
                    fontSize: `${tempFontSize}px`,
                    letterSpacing: getFontLetterSpacing(tempFontFamily),
                    lineHeight: 1.5,
                  }}
                  className="text-neutral-900 text-center break-keep"
                >
                  오늘의 하루를 기록해 보세요.
                </p>
              </div>

              {/* 글꼴 선택 */}
              <div className="mt-4">
                <div className="text-[11px] font-bold text-neutral-500 mb-2 px-0.5">글꼴 종류</div>
                <div className="grid grid-cols-2 gap-2">
                  {FONTS.map((f) => {
                    const active = tempFontFamily === f.family;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setTempFontFamily(f.family);
                        }}
                        style={{
                          fontFamily: f.family,
                          fontWeight: f.weight || 'normal',
                          letterSpacing: getFontLetterSpacing(f.family),
                        }}
                        className={`px-3 py-2 rounded-xl border text-xs sm:text-sm transition cursor-pointer flex items-center justify-between ${
                          active
                            ? 'bg-black text-white border-black shadow-xs'
                            : 'bg-neutral-50 text-neutral-800 border-neutral-200/80 hover:border-neutral-400'
                        }`}
                      >
                        <span className="truncate">{f.name}</span>
                        {active && <Check size={13} strokeWidth={2.6} className="shrink-0 ml-1" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 글자 크기 선택 */}
              <div className="mt-4">
                <div className="text-[11px] font-bold text-neutral-500 mb-2 px-0.5">글자 크기</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {FONT_SIZES.map((sz) => {
                    const active = Number(tempFontSize) === sz;
                    return (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setTempFontSize(sz);
                        }}
                        className={`py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                          active
                            ? 'bg-black text-white border-black shadow-xs'
                            : 'bg-neutral-50 text-neutral-700 border-neutral-200/80 hover:border-neutral-400'
                        }`}
                      >
                        {sz}px
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center space-x-2.5 w-full mt-5">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    closeFontModal();
                  }}
                  className="flex-1 py-2.5 px-3 rounded-xl border border-neutral-200 bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 text-xs font-bold transition cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    onUpdateEditorPrefs?.({
                      defaultFontFamily: tempFontFamily,
                      defaultFontSize: Number(tempFontSize),
                    });
                    closeFontModal();
                    showToast('기본 글꼴·크기가 저장되었습니다!');
                  }}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-black hover:bg-neutral-800 active:scale-95 text-white text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  적용하기
                </button>
              </div>
            </div>
          </div>,
          document.body
        );
      })()}

      {/* 2.7. 기본 속지 배경 설정 모달 */}
      {isPaperPrefModalOpen && (() => {
        const closePaperModal = () => {
          setIsPaperPrefModalOpen(false);
          refreshIOSStatusBarTint();
        };

        return createPortal(
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/45 p-4 overflow-y-auto overscroll-contain animate-fadeIn"
            onClick={closePaperModal}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="diary-paper-pref-modal bg-white w-full max-w-xs sm:max-w-sm rounded-3xl shadow-2xl border border-neutral-200 p-5 sm:p-6 flex flex-col"
            >
              <h3 className="text-base sm:text-lg font-black text-black tracking-tight text-center">
                기본 속지 배경
              </h3>
              <p className="text-[11px] text-neutral-500 mt-1 text-center">
                새 일기 작성 시 기본으로 적용되는 종이 배경입니다.
              </p>

              <div className="grid grid-cols-2 gap-2.5 mt-4">
                {PAPER_STYLES.map((style) => {
                  const active = tempPaperStyle === style.id;
                  return (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        setTempPaperStyle(style.id);
                      }}
                      className={`relative flex flex-col rounded-2xl border-2 p-2.5 transition-all text-left cursor-pointer ${
                        active
                          ? 'border-black ring-2 ring-black/10 bg-neutral-50/60 shadow-xs'
                          : 'border-neutral-200/80 hover:border-neutral-300 bg-white'
                      }`}
                    >
                      <div className="w-full h-16 rounded-xl border border-neutral-200/70 app-paper-bg overflow-hidden mb-2">
                        <div className={`w-full h-full ${style.class}`} />
                      </div>
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-xs font-bold text-neutral-900">{style.name}</div>
                          <div className="text-[10px] text-neutral-400">{style.desc}</div>
                        </div>
                        {active && (
                          <div className="w-5 h-5 rounded-full bg-black text-white flex items-center justify-center shrink-0">
                            <Check size={12} strokeWidth={2.6} />
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center space-x-2.5 w-full mt-5">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    closePaperModal();
                  }}
                  className="flex-1 py-2.5 px-3 rounded-xl border border-neutral-200 bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 text-xs font-bold transition cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    onUpdateEditorPrefs?.({
                      defaultPaperStyle: tempPaperStyle,
                    });
                    closePaperModal();
                    showToast('기본 속지 배경이 저장되었습니다!');
                  }}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-black hover:bg-neutral-800 active:scale-95 text-white text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  적용하기
                </button>
              </div>
            </div>
          </div>,
          document.body
        );
      })()}

      {/* 3. 앱 버전 정보 상세 모달 */}
      {isVersionModalOpen && createPortal(
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-fadeIn">
          <div className="bg-white w-full max-w-xs sm:max-w-sm rounded-3xl shadow-2xl border border-neutral-200 p-6 flex flex-col items-center text-center animate-scaleUp">
            <div className="w-12 h-12 rounded-2xl bg-neutral-100 border border-neutral-200 flex items-center justify-center text-2xl mb-3 shadow-2xs">
              📓
            </div>
            <h3 className="text-base sm:text-lg font-black text-black tracking-tight">
              아날로그 다이어리
            </h3>
            <div className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full bg-neutral-100 border border-neutral-200 text-neutral-600 text-[11px] font-bold mt-1 mb-4">
              <span>Version 2.0</span>
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            </div>

            {/* 업데이트 내역 리스트 */}
            <div className="w-full text-left bg-neutral-50 rounded-2xl p-3.5 border border-neutral-200/80 space-y-2 text-xs">
              <div className="font-bold text-neutral-800 text-[11px] pb-1 border-b border-neutral-200/60">
                ✨ v2.0 주요 업데이트 내역
              </div>
              <div className="space-y-1.5 text-neutral-600 text-[11px] leading-relaxed">
                <div className="flex items-start space-x-1.5">
                  <span className="text-neutral-400">•</span>
                  <span>일기 사진 찍기 & 사진첩 불러오기 추가 (일기당 최대 1장)</span>
                </div>
                <div className="flex items-start space-x-1.5">
                  <span className="text-neutral-400">•</span>
                  <span>기본 글꼴·크기 및 기본 속지 배경 설정 (클라우드 동기화)</span>
                </div>
                <div className="flex items-start space-x-1.5">
                  <span className="text-neutral-400">•</span>
                  <span>카페24쑥쑥체 추가 및 전체 달력 연간 휴일·기록 카운팅</span>
                </div>
                <div className="flex items-start space-x-1.5">
                  <span className="text-neutral-400">•</span>
                  <span>아날로그 종이 질감 UI 및 모바일 편집 툴바 고도화</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setIsVersionModalOpen(false);
              }}
              className="w-full py-2.5 mt-5 rounded-xl bg-black hover:bg-neutral-800 active:scale-95 text-white text-xs font-bold transition shadow-xs cursor-pointer"
            >
              확인
            </button>
          </div>
        </div>,
        document.body
      )}

      {/* 4. 플로팅 토스트 알림 (공유 링크 복사 등) */}
      {toastMessage && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[120] bg-neutral-900/95 text-white text-xs font-medium py-2 px-4 rounded-full shadow-lg backdrop-blur-xs animate-fadeIn flex items-center space-x-2 pointer-events-none">
          <Check size={14} className="text-emerald-400 shrink-0" strokeWidth={2.5} />
          <span>{toastMessage}</span>
        </div>
      )}
    </>,
    document.body
  );
}
