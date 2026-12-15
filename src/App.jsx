import React, { useState, useEffect, useRef, useMemo, Suspense, lazy } from 'react';
import Header from './components/Header';
import CalendarView from './components/CalendarView';
import ListView from './components/ListView';
import { INITIAL_DIARIES, DEFAULT_EDITOR_PREFS } from './constants';
import { resolveStickerImage, upgradePresetSvgUrl } from './utils/canvasLayers';
import {
  loadDiariesFromIndexedDB,
  saveDiariesToIndexedDB,
  clearDiariesFromIndexedDB,
  saveFastBootDiariesToLocalStorage,
} from './utils/localDiaryDb';
import { triggerHaptic } from './utils/haptics';

// 초기 부팅 번들 극소화:
// - 819KB Firebase SDK는 첫 프레임 렌더링 직후 비동기 지연 로딩 (초기 렌더링 블로킹 0ms)
// - DiaryCanvas(4,200줄), AdminPage, YearlyCalendarModal은 필요 시 지연 로딩 + 백그라운드 프리패치
let firebaseModPromise = null;
function loadFirebase() {
  if (!firebaseModPromise) {
    firebaseModPromise = import('./firebase');
  }
  return firebaseModPromise;
}

const DiaryCanvas = lazy(() => import('./components/DiaryCanvas'));
const AdminPage = lazy(() => import('./components/AdminPage'));
const YearlyCalendarModal = lazy(() => import('./components/YearlyCalendarModal'));
const FilterTunerPage = lazy(() => import('./components/FilterTunerPage'));

// 이전 기본 샘플 더미 데이터 ID (초기 무데이터 상태를 위해 자동 필터링)
const LEGACY_SAMPLE_IDS = new Set(['entry-2026-11-15', 'entry-2026-11-17']);

// 로컬 타임존 기준 오늘 날짜 문자열 반환 (YYYY-MM-DD)
function getTodayDateStr() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function parseDiaryTimestampMs(val) {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const t = new Date(val).getTime();
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof val === 'object') {
    if (typeof val.toMillis === 'function') return val.toMillis();
    if (typeof val.seconds === 'number') return val.seconds * 1000;
  }
  return 0;
}

function hasDeferredImages(diary) {
  return Array.isArray(diary?.stickers) && diary.stickers.some((s) => s?._deferredLocalImage);
}

// 날짜별 단일 일기 원칙: 동일한 날짜(YYYY-MM-DD)를 가진 중복 일기를 1개로 병합/정리 (최신 수정본 updatedAt 우선)
function deduplicateDiariesByDate(diaryList) {
  if (!Array.isArray(diaryList)) return [];
  const map = new Map();
  diaryList.forEach((diary) => {
    if (!diary || !diary.date) return;
    const dateKey = String(diary.date).trim();
    const existing = map.get(dateKey);
    if (!existing) {
      map.set(dateKey, diary);
    } else {
      const existingDeferred = hasDeferredImages(existing);
      const currentDeferred = hasDeferredImages(diary);

      const existingTime = parseDiaryTimestampMs(existing.updatedAt || existing.createdAt);
      const currentTime = parseDiaryTimestampMs(diary.updatedAt || diary.createdAt);

      if (currentTime > existingTime && !(currentDeferred && !existingDeferred)) {
        map.set(dateKey, diary);
      } else if (existingTime > currentTime && !(existingDeferred && !currentDeferred)) {
        // 기존 문서가 더 최신이므로 유지
      } else if (existingDeferred && !currentDeferred) {
        // Fast-Boot 경량 스냅샷보다 원본 이미지가 포함된 IndexedDB/클라우드 문서를 우선 채택
        map.set(dateKey, diary);
      } else if (!existingDeferred && currentDeferred) {
        // 기존 원본 문서 유지
      } else {
        // 타임스탬프가 동일하거나 없는 경우 컨텐츠 점수 기준 비교
        const existingPhotoScore = (existing.stickers || []).filter((s) => s?.imageUrl?.length > 100).length * 20;
        const currentPhotoScore = (diary.stickers || []).filter((s) => s?.imageUrl?.length > 100).length * 20;
        const existingScore =
          (existing.textBlocks?.length || 0) * 10 +
          (existing.strokes?.length || 0) * 2 +
          (existing.stickers?.length || 0) * 5 +
          existingPhotoScore +
          (existing.weather ? 2 : 0) +
          (existing.summary ? 5 : 0);
        const currentScore =
          (diary.textBlocks?.length || 0) * 10 +
          (diary.strokes?.length || 0) * 2 +
          (diary.stickers?.length || 0) * 5 +
          currentPhotoScore +
          (diary.weather ? 2 : 0) +
          (diary.summary ? 5 : 0);

        if (currentScore >= existingScore) {
          map.set(dateKey, diary);
        }
      }
    }
  });
  return Array.from(map.values()).sort((a, b) =>
    (b.date || '').localeCompare(a.date || '')
  );
}

// 클라우드와 로컬 일기 목록 스마트 병합 (로컬 최신 작성본 보존 및 유실 방지)
function mergeCloudWithLocalDiaries(cloudDiaries = [], localDiaries = []) {
  if (!Array.isArray(localDiaries) || localDiaries.length === 0) {
    saveFastBootDiariesToLocalStorage(cloudDiaries || []);
    saveDiariesToIndexedDB(cloudDiaries || []);
    return cloudDiaries || [];
  }
  const merged = deduplicateDiariesByDate([...(localDiaries || []), ...(cloudDiaries || [])]);
  saveFastBootDiariesToLocalStorage(merged);
  saveDiariesToIndexedDB(merged);
  return merged;
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[ErrorBoundary caught error]:', error, errorInfo);
  }

  handleReset = () => {
    try {
      window.location.reload();
    } catch (e) {}
  };

  handleHardReset = () => {
    try {
      localStorage.removeItem('analog_diaries');
      localStorage.removeItem('analog_diary_entries');
      localStorage.removeItem('analog_diary_auth_user');
      clearDiariesFromIndexedDB().finally(() => {
        window.location.reload();
      });
    } catch (e) {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="w-full h-[100dvh] flex flex-col items-center justify-center p-6 app-paper-bg text-neutral-800 text-center font-sans">
          <div className="max-w-md w-full bg-white p-6 rounded-2xl border border-neutral-200 shadow-lg space-y-4">
            <h2 className="text-xl font-bold text-neutral-900">다이어리를 불러오는 중 문제가 발생했습니다</h2>
            <p className="text-sm text-neutral-600 leading-relaxed">
              최근 저장된 기록 또는 스티커 데이터 처리 중 일시적인 오류가 발생했습니다.<br />
              아래 버튼을 눌러 다시 시도하거나 임시 캐시를 정리하여 정상 복구할 수 있습니다.
            </p>
            {this.state.error && (
              <p className="text-xs text-red-500 font-mono bg-red-50 p-2 rounded-lg text-left overflow-auto max-h-24 break-all">
                {String(this.state.error?.message || this.state.error)}
              </p>
            )}
            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                onClick={this.handleReset}
                className="w-full py-2.5 px-4 bg-neutral-900 hover:bg-neutral-800 text-white font-medium rounded-xl text-sm transition"
              >
                다시 시도 (새로고침)
              </button>
              <button
                type="button"
                onClick={this.handleHardReset}
                className="w-full py-2.5 px-4 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 font-medium rounded-xl text-sm transition"
              >
                임시 캐시 정리 후 앱 복구
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const checkIsAdminPath = () => {
    if (typeof window === 'undefined') return false;
    const p = window.location.pathname.toLowerCase();
    const h = window.location.hash.toLowerCase();
    const s = window.location.search.toLowerCase();
    return (
      p === '/admin' ||
      p.endsWith('/admin') ||
      p.endsWith('/admin/') ||
      p.includes('/admin') ||
      h === '#admin' ||
      h.startsWith('#admin') ||
      s.includes('admin')
    );
  };

  const checkIsFilterTunerPath = () => {
    if (typeof window === 'undefined') return false;
    const p = window.location.pathname.toLowerCase();
    const h = window.location.hash.toLowerCase();
    const s = window.location.search.toLowerCase();
    return (
      p === '/filter-tuner' ||
      p.endsWith('/filter-tuner') ||
      p.endsWith('/filter-tuner/') ||
      p.includes('/filter-tuner') ||
      h === '#filter-tuner' ||
      h.startsWith('#filter-tuner') ||
      s.includes('filter-tuner')
    );
  };

  const [isAdminView, setIsAdminView] = useState(checkIsAdminPath);
  const [isFilterTunerView, setIsFilterTunerView] = useState(checkIsFilterTunerPath);

  useEffect(() => {
    const handleRouteCheck = () => {
      setIsAdminView(checkIsAdminPath());
      setIsFilterTunerView(checkIsFilterTunerPath());
    };
    window.addEventListener('popstate', handleRouteCheck);
    window.addEventListener('hashchange', handleRouteCheck);
    return () => {
      window.removeEventListener('popstate', handleRouteCheck);
      window.removeEventListener('hashchange', handleRouteCheck);
    };
  }, []);

  const handleOpenAdmin = () => {
    setIsFilterTunerView(false);
    setIsAdminView(true);
    try {
      window.history.pushState({ view: 'admin' }, '', '#admin');
    } catch {
      window.location.hash = 'admin';
    }
  };

  const handleCloseAdmin = () => {
    setIsAdminView(false);
    try {
      if (window.location.hash.includes('admin')) {
        window.history.back();
      } else if (window.location.pathname.includes('/admin')) {
        window.history.pushState(null, '', window.location.pathname.replace(/\/admin\/?$/, '') || '/');
      }
    } catch {
      window.location.hash = '';
    }
  };

  const handleOpenFilterTuner = () => {
    setIsAdminView(false);
    setIsFilterTunerView(true);
    try {
      window.history.pushState({ view: 'filter-tuner' }, '', '#filter-tuner');
    } catch {
      window.location.hash = 'filter-tuner';
    }
  };

  const handleCloseFilterTuner = () => {
    setIsFilterTunerView(false);
    try {
      if (window.location.hash.includes('filter-tuner')) {
        window.history.back();
      } else if (window.location.pathname.includes('/filter-tuner')) {
        window.history.pushState(null, '', window.location.pathname.replace(/\/filter-tuner\/?$/, '') || '/');
      }
    } catch {
      window.location.hash = '';
    }
  };

  // 독립된 개발자용 폴라로이드 필터 튜닝 화면 (#filter-tuner / /filter-tuner - Lazy Loading)
  if (isFilterTunerView) {
    return (
      <ErrorBoundary>
        <Suspense
          fallback={
            <div className="w-full h-[100dvh] flex items-center justify-center app-paper-bg text-neutral-500 text-xs font-medium">
              필터 튜닝 화면 불러오는 중...
            </div>
          }
        >
          <FilterTunerPage onBack={handleCloseFilterTuner} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // 독립된 관리자 페이지 (URL 직접 입력, #admin 해시, 사이드 메뉴 바로가기 모두 지원 - Lazy Loading)
  if (isAdminView) {
    return (
      <Suspense
        fallback={
          <div className="w-full h-[100dvh] flex items-center justify-center app-paper-bg text-neutral-500 text-xs font-medium">
            관리자 페이지 불러오는 중...
          </div>
        }
      >
        <AdminPage onBack={handleCloseAdmin} />
      </Suspense>
    );
  }

  return (
    <ErrorBoundary>
      <DiaryMainApp onOpenAdmin={handleOpenAdmin} onOpenFilterTuner={handleOpenFilterTuner} />
    </ErrorBoundary>
  );
}

const SYNC_CHANNEL_NAME = 'analog_diary_sync_channel';
function broadcastSyncEvent(msg) {
  try {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      const bc = new BroadcastChannel(SYNC_CHANNEL_NAME);
      bc.postMessage(msg);
      bc.close();
    }
  } catch {}
}

function sanitizeCloudDiaries(rawList) {
  const sanitized = (rawList || [])
    .filter((d) => d && typeof d === 'object' && !LEGACY_SAMPLE_IDS.has(String(d?.id)))
    .map((d) => {
      const rawStickers = Array.isArray(d?.stickers)
        ? d.stickers
        : (d?.stickers && typeof d.stickers === 'object' ? Object.values(d.stickers) : []);
      const rehydratedStickers = rawStickers.map((st) => {
        if (st && (!st.imageUrl || st.imageUrl === '')) {
          const resolved = resolveStickerImage(st);
          if (resolved) return { ...st, imageUrl: upgradePresetSvgUrl(resolved) };
        }
        if (st?.imageUrl) {
          return { ...st, imageUrl: upgradePresetSvgUrl(st.imageUrl) };
        }
        return st;
      });
      const upgradedWeather = upgradePresetSvgUrl(d?.weather);
      const upgradedMood = upgradePresetSvgUrl(d?.thumbnailMood || d?.weather);
      return {
        ...d,
        weather: upgradedWeather,
        thumbnailMood: upgradedMood,
        textBlocks: Array.isArray(d?.textBlocks)
          ? d.textBlocks
          : (d?.textBlocks && typeof d.textBlocks === 'object' ? Object.values(d.textBlocks) : []),
        stickers: rehydratedStickers,
        strokes: Array.isArray(d?.strokes)
          ? d.strokes
          : (d?.strokes && typeof d.strokes === 'object' ? Object.values(d.strokes) : []),
      };
    });
  return deduplicateDiariesByDate(sanitized);
}

function DiaryMainApp({ onOpenAdmin, onOpenFilterTuner }) {
  // 로컬스토리지에서 일기 불러오기 (기본값: 아무 데이터도 없는 빈 배열 [] & 날짜별 중복 자동 정리 & 방어적 파싱)
  const [diaries, setDiaries] = useState(() => {
    let saved = null;
    try {
      saved = localStorage.getItem('analog_diaries') || localStorage.getItem('analog_diary_entries');
    } catch (e) {
      console.warn('Failed to access localStorage:', e);
    }
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return sanitizeCloudDiaries(parsed);
        }
      } catch (e) {
        console.error('Failed to parse diaries', e);
      }
    }
    return INITIAL_DIARIES;
  });

  // 현재 뷰: 'calendar' | 'list' | 'editor'
  const [currentView, setCurrentView] = useState('calendar');
  const [previousView, setPreviousView] = useState('calendar');
  const [selectedDiary, setSelectedDiary] = useState(null);
  const [isDesktopSplit, setIsDesktopSplit] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsDesktopSplit(window.innerWidth >= 1024);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 첫 프레임(달력/일기) 표시 후 유휴 시간에 에디터 청크를 미리 백그라운드 프리패치 -> 날짜 탭 시 즉시 열림
  useEffect(() => {
    const timer = setTimeout(() => {
      import('./components/DiaryCanvas').catch(() => {});
    }, 1200);
    return () => clearTimeout(timer);
  }, []);

  // 현재 달력에서 조회 중인 월/날짜 (목록 탭 전환 시 해당 월로 스크롤 동기화)
  const [calendarViewingDate, setCalendarViewingDate] = useState(() => new Date());
  const [calendarTodayTrigger, setCalendarTodayTrigger] = useState(0);

  // 1년 단위 연력(Yearly Calendar) 모달 상태 & 조회 연도
  const [isYearViewOpen, setIsYearViewOpen] = useState(false);
  const [yearViewYear, setYearViewYear] = useState(() => new Date().getFullYear());

  // 목록 뷰 스크롤 위치 복원 상태 (상세 확인 후 목록 복귀 시 기존 스크롤 유지)
  const [savedListScrollTop, setSavedListScrollTop] = useState(0);
  const [isReturningFromEditor, setIsReturningFromEditor] = useState(false);
  const [listScrollTrigger, setListScrollTrigger] = useState(null);
  const [isViewMode, setIsViewMode] = useState(false);
  const [pageTurnDirection, setPageTurnDirection] = useState(null);

  // 목록 뷰 썸네일(격자) 보기 토글 상태 (로컬스토리지 연동)
  const [isThumbnailView, setIsThumbnailView] = useState(() => {
    try {
      return localStorage.getItem('analog_diary_thumbnail_view') === 'true';
    } catch {
      return false;
    }
  });

  const handleToggleThumbnailView = () => {
    setIsThumbnailView((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('analog_diary_thumbnail_view', String(next));
      } catch {}
      return next;
    });
  };

  // 다이어리 이름 상태 (로컬스토리지 연동, 기본값: 'Diary')
  const [diaryName, setDiaryName] = useState(() => {
    const saved = localStorage.getItem('analog_diary_name');
    if (!saved || saved === 'RIM’S DIARY' || saved === "RIM'S DIARY") {
      return 'Diary';
    }
    return saved;
  });

  // 기본 에디터 설정 (글상자 기본 글꼴/크기, 일기 기본 속지 배경)
  const [editorPrefs, setEditorPrefs] = useState(() => {
    try {
      const saved = localStorage.getItem('analog_diary_editor_prefs');
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          ...DEFAULT_EDITOR_PREFS,
          ...(parsed && typeof parsed === 'object' ? parsed : {}),
        };
      }
    } catch (e) {}
    return { ...DEFAULT_EDITOR_PREFS };
  });

  // Firebase 인증 및 클라우드 동기화 상태 (새로고침 시에도 즉시 자동로그인 상태 유지)
  const [user, setUser] = useState(() => {
    const cached = localStorage.getItem('analog_diary_auth_user');
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch (e) {
        return null;
      }
    }
    return null;
  });
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [authError, setAuthError] = useState(null);

  // 팝업 모달 상태: (1) 앱 최초 실행 시 계정 연동 여부 팝업, (2) 로그아웃 시 데이터 삭제 안내 팝업
  const [isAccountPromptOpen, setIsAccountPromptOpen] = useState(false);
  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);

  // 최신 로컬 일기 참조 (로그인 시 로컬 -> 클라우드 초기 병합용)
  const diariesRef = useRef(diaries);
  useEffect(() => {
    diariesRef.current = diaries;
  }, [diaries]);

  // 앱 시작 직후 IndexedDB에서 사진 포함 전체 일기 초고속 복원 (~15ms, 네트워크/인증 대기 없음)
  const hasHydratedIdbRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    loadDiariesFromIndexedDB().then((idbDiaries) => {
      hasHydratedIdbRef.current = true;
      if (cancelled || !Array.isArray(idbDiaries) || idbDiaries.length === 0) return;
      const sanitized = sanitizeCloudDiaries(idbDiaries);
      if (sanitized.length === 0) return;
      setDiaries((prev) => {
        if (!Array.isArray(prev) || prev.length === 0) {
          return sanitized;
        }
        return deduplicateDiariesByDate([...prev, ...sanitized]);
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 오프라인 듀얼 캐시 동기화 (IndexedDB 전체 원본 + localStorage 0ms Fast-Boot 스냅샷)
  useEffect(() => {
    if (!diaries) return;
    // 초기 IndexedDB 복원이 끝나기 전에 빈 배열로 기존 IndexedDB 캐시를 덮어쓰지 않도록 보호
    if (diaries.length === 0 && !hasHydratedIdbRef.current) return;
    saveFastBootDiariesToLocalStorage(diaries);
    saveDiariesToIndexedDB(diaries);
  }, [diaries]);

  // 1. Firebase 인증 상태 감지 및 리디렉션 로그인 결과 동기화
  //    - iOS/PWA에서 구글 로그인 복귀 직후 getRedirectResult 완료 전 onAuthStateChanged(null)이 먼저 오며
  //      "계정 연동 안내" 팝업이 다시 뜨는 시간차(Race Condition)를 원천 차단
  useEffect(() => {
    let isMounted = true;
    let latestAuthUser = undefined; // undefined: 최초 인증 확인 대기 중
    let redirectCheckDone = false;

    try {
      const pendingTs = Number(localStorage.getItem('analog_diary_auth_pending_ts') || '0');
      if (pendingTs > 0 && Date.now() - pendingTs < 120000) {
        setIsLoggingIn(true);
      } else if (pendingTs > 0) {
        localStorage.removeItem('analog_diary_auth_pending_ts');
      }
    } catch (e) {}

    const evaluateAuthReady = () => {
      if (!isMounted) return;

      // 로그인 유저가 확인되면 즉시 연동 완료 처리 (안내 팝업·로딩 모두 종료)
      if (latestAuthUser) {
        try {
          localStorage.removeItem('analog_diary_auth_pending_ts');
          localStorage.setItem('analog_diary_account_prompt_seen', 'true');
        } catch (e) {}
        setIsAccountPromptOpen(false);
        setIsLoggingIn(false);
        setIsAuthLoading(false);
        return;
      }

      // onAuthStateChanged 첫 응답과 handleRedirectLoginResult 확인이 모두 끝날 때까지 안내 팝업 보류
      if (latestAuthUser === undefined || !redirectCheckDone) {
        return;
      }

      try {
        localStorage.removeItem('analog_diary_auth_pending_ts');
      } catch (e) {}
      setIsLoggingIn(false);
      setIsAuthLoading(false);

      let hasSeenPrompt = null;
      try {
        hasSeenPrompt = localStorage.getItem('analog_diary_account_prompt_seen');
      } catch (e) {}
      if (!hasSeenPrompt) {
        setIsAccountPromptOpen(true);
      }
    };

    let unsubscribeAuth = () => {};

    // 첫 프레임 렌더링을 절대 막지 않도록 Firebase Auth 모듈을 비동기 지연 로딩
    loadFirebase()
      .then((fb) => {
        if (!isMounted) return;

        unsubscribeAuth = fb.subscribeToAuthChanges((currentUser) => {
          if (!isMounted) return;
          latestAuthUser = currentUser || null;
          if (currentUser) {
            const userSnapshot = {
              uid: currentUser.uid,
              displayName: currentUser.displayName || '',
              email: currentUser.email || '',
              photoURL: currentUser.photoURL || '',
            };
            try {
              localStorage.setItem('analog_diary_auth_user', JSON.stringify(userSnapshot));
              localStorage.setItem('analog_diary_account_prompt_seen', 'true');
              localStorage.removeItem('analog_diary_auth_pending_ts');
            } catch (e) {}
            setUser(currentUser);
          } else {
            try {
              localStorage.removeItem('analog_diary_auth_user');
            } catch (e) {}
            setUser(null);
          }
          evaluateAuthReady();
        });

        // 모바일/PWA 리디렉션 로그인 복귀 시 결과 처리 (완료 전까지 미로그인 팝업 보류)
        fb.handleRedirectLoginResult()
          .then((redirectUser) => {
            if (!isMounted) return;
            if (redirectUser) {
              latestAuthUser = redirectUser;
              fb.recordUserConnection(redirectUser).catch(() => {});
              const userSnapshot = {
                uid: redirectUser.uid,
                displayName: redirectUser.displayName || '',
                email: redirectUser.email || '',
                photoURL: redirectUser.photoURL || '',
              };
              try {
                localStorage.setItem('analog_diary_auth_user', JSON.stringify(userSnapshot));
                localStorage.setItem('analog_diary_account_prompt_seen', 'true');
                localStorage.removeItem('analog_diary_auth_pending_ts');
              } catch (e) {}
              setUser(redirectUser);
            }
          })
          .catch((err) => {
            console.warn('[Auth] 리디렉션 로그인 결과 확인:', err);
          })
          .finally(() => {
            redirectCheckDone = true;
            evaluateAuthReady();
          });
      })
      .catch((err) => {
        console.warn('[Firebase] 지연 초기화 실패:', err);
        redirectCheckDone = true;
        latestAuthUser = null;
        evaluateAuthReady();
      });

    return () => {
      isMounted = false;
      unsubscribeAuth();
    };
  }, []);

  // 2. 로그인된 사용자의 Firestore 실시간 동기화 (일기 목록 + 다이어리 이름)
  // 계정이 전환되거나 홈 바로가기로 다른 계정에 진입 시 이전 캐시를 안전하게 초기화
  const currentUidRef = useRef(user?.uid);
  useEffect(() => {
    if (user?.uid && currentUidRef.current && currentUidRef.current !== user.uid) {
      setDiaries([]);
      clearDiariesFromIndexedDB();
      try {
        localStorage.removeItem('analog_diaries');
        localStorage.removeItem('analog_diary_entries');
      } catch (e) {}
    }
    currentUidRef.current = user?.uid;
  }, [user?.uid]);

  useEffect(() => {
    if (!user?.uid) return;

    let unsubscribeDiaries = () => {};
    let unsubscribeSettings = () => {};
    let isCancelled = false;
    let syncSafetyTimer = null;

    setIsSyncing(true);

    // 네트워크 지연이나 PWA 백그라운드 복귀 시 동기화 스피너가 무한 회전하는 것을 방지하는 안전 타이머 (최대 5초)
    syncSafetyTimer = setTimeout(() => {
      setIsSyncing(false);
    }, 5000);

    // 클라우드 일기 실시간 구독 비동기 개시 (첫 프레임 블로킹 없음)
    loadFirebase()
      .then((fb) => {
        if (isCancelled) return;

        unsubscribeDiaries = fb.subscribeToUserDiaries(
          user.uid,
          async (cloudDiaries) => {
            if (isCancelled) return;
            if (syncSafetyTimer) clearTimeout(syncSafetyTimer);
            const deduped = sanitizeCloudDiaries(cloudDiaries);
            setDiaries((prev) => mergeCloudWithLocalDiaries(deduped, prev));
            setIsSyncing(false);

            // Firestore에 동일 날짜로 생성된 불필요한 중복 문서가 남아있다면 원격에서도 자동 정리
            if (cloudDiaries.length > deduped.length) {
              const keepIds = new Set(deduped.map((d) => d.id));
              const duplicateDocs = cloudDiaries.filter((d) => !keepIds.has(d.id));
              for (const dup of duplicateDocs) {
                if (dup?.id) {
                  fb.deleteDiaryFromCloud(user.uid, dup.id).catch(() => {});
                }
              }
            }
          },
          () => {
            if (syncSafetyTimer) clearTimeout(syncSafetyTimer);
            setIsSyncing(false);
          }
        );

        // 클라우드 사용자 설정 실시간 구독 (다이어리 이름, 기본 글꼴/크기, 기본 속지 배경)
        unsubscribeSettings = fb.subscribeToUserSettings(user.uid, (settings) => {
          if (isCancelled) return;
          if (settings?.diaryName) {
            setDiaryName(settings.diaryName);
            try {
              localStorage.setItem('analog_diary_name', settings.diaryName);
            } catch (e) {}
          }
          if (
            settings &&
            (settings.defaultFontFamily ||
              settings.defaultFontSize ||
              settings.defaultPaperStyle)
          ) {
            setEditorPrefs((prev) => {
              const next = {
                ...DEFAULT_EDITOR_PREFS,
                ...prev,
                ...(settings.defaultFontFamily ? { defaultFontFamily: settings.defaultFontFamily } : {}),
                ...(typeof settings.defaultFontSize === 'number' ? { defaultFontSize: settings.defaultFontSize } : {}),
                ...(settings.defaultPaperStyle ? { defaultPaperStyle: settings.defaultPaperStyle } : {}),
              };
              try {
                localStorage.setItem('analog_diary_editor_prefs', JSON.stringify(next));
              } catch (e) {}
              return next;
            });
          }
        });

        // 비로그인(게스트) 상태에서 새로 작성된 로컬 일기가 있는 경우 백그라운드에서 병합 업로드
        (async () => {
          try {
            let hasUnsyncedGuest = false;
            try {
              hasUnsyncedGuest = localStorage.getItem('analog_diary_has_unsynced_guest_data') === 'true';
            } catch (e) {}
            if (hasUnsyncedGuest && !isCancelled) {
              await fb.syncLocalDiariesToCloud(user.uid, diariesRef.current);
              try {
                localStorage.removeItem('analog_diary_has_unsynced_guest_data');
              } catch (e) {}
            }
          } catch (err) {
            console.warn('[Cloud Sync] 게스트 데이터 동기화 경고:', err);
          }
        })();
      })
      .catch(() => {
        if (syncSafetyTimer) clearTimeout(syncSafetyTimer);
        setIsSyncing(false);
      });

    return () => {
      isCancelled = true;
      if (syncSafetyTimer) clearTimeout(syncSafetyTimer);
      unsubscribeDiaries();
      unsubscribeSettings();
    };
  }, [user?.uid]);

  // 전역 폴라로이드 필터 설정 실시간 구독 (어드민 튜닝 화면에서 즉시 적용 시 모든 기기·사용자 실시간 반영)
  useEffect(() => {
    let isCancelled = false;
    let unsubFilter = () => {};
    loadFirebase()
      .then((fb) => {
        if (isCancelled) return;
        unsubFilter = fb.subscribeToPolaroidFilterConfig();
      })
      .catch(() => {});
    return () => {
      isCancelled = true;
      unsubFilter();
    };
  }, []);

  // 브라우저 탭/창 간 0ms 즉각 동기화 (BroadcastChannel)
  useEffect(() => {
    if (typeof window === 'undefined' || !('BroadcastChannel' in window)) return;
    const bc = new BroadcastChannel(SYNC_CHANNEL_NAME);
    bc.onmessage = (event) => {
      const data = event?.data;
      if (!data) return;
      if (data.type === 'save' && data.diary) {
        setDiaries((prev) => {
          const filtered = prev.filter((d) => d.id !== data.diary.id && d.date !== data.diary.date);
          return deduplicateDiariesByDate([data.diary, ...filtered]);
        });
      } else if (data.type === 'delete' && data.id) {
        setDiaries((prev) => prev.filter((d) => d.id !== data.id));
      }
    };
    return () => {
      try {
        bc.close();
      } catch {}
    };
  }, []);

  // 모바일 절전 복귀(PWA, iOS Safari 백그라운드 복귀) 및 화면 포커스 시 즉시 초고속 동기화
  useEffect(() => {
    if (!user?.uid) return;

    const forceSync = async () => {
      try {
        const fb = await loadFirebase();
        fb.reconnectFirebaseNetwork();
        const freshDiaries = await fb.fetchUserDiariesOnce(user.uid);
        if (freshDiaries && freshDiaries.length >= 0) {
          const deduped = sanitizeCloudDiaries(freshDiaries);
          setDiaries((prev) => mergeCloudWithLocalDiaries(deduped, prev));
        }
        // 스티커 에셋 및 폴라로이드 전역 필터 최신화
        fb.fetchDecorationsOnce().catch(() => {});
        fb.fetchPolaroidFilterConfigOnce().catch(() => {});
      } catch (e) {
        console.warn('[Sync] Foreground sync error:', e);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        forceSync();
      }
    };

    const handleOnline = () => forceSync();
    const handleFocus = () => forceSync();

    window.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', handleFocus);

    // 15초 주기 백그라운드 헬스체크
    const interval = setInterval(forceSync, 15000);

    return () => {
      window.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', handleFocus);
      clearInterval(interval);
    };
  }, [user?.uid]);

  // 구글 로그인 핸들러
  const handleGoogleLogin = async () => {
    setAuthError(null);
    // 구글 로그인 창을 여는 즉시 "계정 연동 안내" 팝업을 닫고 "연동 중..." 상태로 전환
    // -> iOS 인증 시트가 닫히고 Firebase 토큰 검증이 끝나는 시간차(0.5~2초) 동안 안내 팝업이 다시 보이는 혼란 방지
    setIsAccountPromptOpen(false);
    setIsLoggingIn(true);
    try {
      localStorage.setItem('analog_diary_auth_pending_ts', String(Date.now()));
    } catch (e) {}

    try {
      const fb = await loadFirebase();
      const loggedInUser = await fb.loginWithGoogle();
      if (loggedInUser) {
        try {
          localStorage.setItem('analog_diary_account_prompt_seen', 'true');
          localStorage.removeItem('analog_diary_auth_pending_ts');
        } catch (e) {}
        setIsAccountPromptOpen(false);
        setIsLoggingIn(false);
        setUser(loggedInUser);
      }
    } catch (err) {
      console.error('[Auth] 구글 로그인 실패:', err);
      try {
        localStorage.removeItem('analog_diary_auth_pending_ts');
      } catch (e) {}
      setIsLoggingIn(false);

      const code = String(err?.code || '').toLowerCase();
      const message = String(err?.message || '').toLowerCase();

      // 사용자가 팝업 창을 직접 닫은 경우는 불필요한 경고창 없이 무시
      if (
        code.includes('user-cancelled') ||
        code.includes('popup-closed-by-user') ||
        message.includes('popup-closed-by-user')
      ) {
        return;
      }

      let userMsg = '구글 로그인 중 오류가 발생했습니다.';

      if (code.includes('unauthorized-domain') || message.includes('unauthorized-domain')) {
        const currentHost = typeof window !== 'undefined' ? window.location.hostname : '현재 도메인';
        userMsg = `[Firebase 승인된 도메인 등록 필요]\n현재 도메인("${currentHost}")이 Firebase 승인 목록에 없습니다.\n\n해결 방법:\n1. Firebase 콘솔(console.firebase.google.com) 접속\n2. Authentication > Settings(설정) > Authorized domains(승인된 도메인)\n3. [도메인 추가] 클릭 후 "${currentHost}" 입력 및 저장`;
      } else if (
        code.includes('operation-not-allowed') ||
        code.includes('configuration-not-found') ||
        message.includes('operation-not-allowed')
      ) {
        userMsg =
          'Firebase 콘솔(Authentication > Sign-in method)에서 "Google" 로그인 제공업체가 활성화되어 있는지 확인해 주세요.';
      } else if (code.includes('popup-blocked') || message.includes('popup-blocked')) {
        userMsg =
          '브라우저에서 로그인 팝업이 차단되었습니다. 팝업 차단을 해제하거나 잠시 후 다시 시도해 주세요.';
      } else if (code.includes('network-request-failed') || message.includes('network-request-failed')) {
        userMsg = '인터넷 연결이 불안정합니다. 네트워크 상태를 확인해 주세요.';
      } else if (err?.message) {
        userMsg = `구글 로그인 실패: ${err.message}`;
      }

      setAuthError(userMsg);
      alert(userMsg);
    }
  };

  // 앱 최초 실행 시 계정 연동 없이 시작하기 핸들러
  const handleSkipAccountPrompt = () => {
    try {
      localStorage.setItem('analog_diary_account_prompt_seen', 'true');
    } catch (e) {}
    setIsAccountPromptOpen(false);
  };

  // 로그아웃 버튼 클릭 시 안내 팝업 열기
  const handleRequestLogout = () => {
    setIsLogoutModalOpen(true);
  };

  // 안내 팝업에서 최종 로그아웃 확인 시: 로그아웃 수행 및 저장된 모든 데이터 삭제
  const handleConfirmLogout = async () => {
    setAuthError(null);
    setIsLogoutModalOpen(false);
    try {
      const fb = await loadFirebase();
      await fb.logoutUser();
    } catch (err) {
      console.error('[Auth] 로그아웃 실패:', err);
      setAuthError(err.message || '로그아웃 중 오류가 발생했습니다.');
    } finally {
      // 저장된 로컬 데이터 및 화면 상태 모두 초기화(삭제)
      diariesRef.current = [];
      setUser(null);
      setDiaries([]);
      setSelectedDiary(null);
      setCurrentView('calendar');
      setDiaryName('Diary');
      setEditorPrefs({ ...DEFAULT_EDITOR_PREFS });
      clearDiariesFromIndexedDB();
      try {
        localStorage.removeItem('analog_diary_auth_user');
        localStorage.removeItem('analog_diaries');
        localStorage.removeItem('analog_diary_entries');
        localStorage.removeItem('analog_diary_name');
        localStorage.removeItem('analog_diary_editor_prefs');
      } catch (e) {}
    }
  };

  // 다이어리 이름 변경 핸들러 (로컬 + 클라우드 동시 반영)
  const handleUpdateDiaryName = async (newName) => {
    setDiaryName(newName);
    try {
      localStorage.setItem('analog_diary_name', newName);
    } catch (e) {}
    if (user) {
      try {
        const fb = await loadFirebase();
        await fb.saveDiaryNameToCloud(user.uid, newName);
      } catch (err) {
        console.error('[Firestore] 다이어리 이름 저장 오류:', err);
      }
    }
  };

  // 기본 에디터 설정 변경 핸들러 (글꼴/크기/속지 배경 - 로컬 + 클라우드 동시 반영)
  const handleUpdateEditorPrefs = async (partialPrefs) => {
    if (!partialPrefs || typeof partialPrefs !== 'object') return;
    let mergedPrefs;
    setEditorPrefs((prev) => {
      mergedPrefs = {
        ...DEFAULT_EDITOR_PREFS,
        ...prev,
        ...partialPrefs,
      };
      try {
        localStorage.setItem('analog_diary_editor_prefs', JSON.stringify(mergedPrefs));
      } catch (e) {}
      return mergedPrefs;
    });
    if (user) {
      try {
        const fb = await loadFirebase();
        await fb.saveUserSettingsToCloud(user.uid, partialPrefs);
      } catch (err) {
        console.error('[Firestore] 기본 에디터 설정 저장 오류:', err);
      }
    }
  };

  // 새 일기 작성 시작 (기본값: 실제 오늘 날짜)
  const handleNewDiary = (targetDate = getTodayDateStr()) => {
    setPageTurnDirection(null);
    setPreviousView(currentView === 'editor' ? (previousView || 'calendar') : currentView);
    const existing = diaries.find(d => d.date === targetDate);
    if (existing) {
      setSelectedDiary(existing);
      setIsViewMode(true);
    } else {
      setSelectedDiary({
        id: `entry-${targetDate}-${Date.now()}`,
        date: targetDate,
        title: '',
        weather: '',
        paperStyle: editorPrefs.defaultPaperStyle || 'lined',
        thumbnailMood: '',
        textBlocks: [],
        stickers: [],
        strokes: []
      });
      setIsViewMode(false);
    }
    setCurrentView('editor');
  };

  // 특정 일기 선택 (작성된 일기 진입 시 view 모드로 열림)
  const handleSelectDiary = (diary) => {
    setPageTurnDirection(null);
    const prev = currentView === 'editor' ? (previousView || 'calendar') : currentView;
    setPreviousView(prev);
    if (prev === 'list') {
      setIsReturningFromEditor(true);
    }
    setSelectedDiary(diary);
    setIsViewMode(true);
    setCurrentView('editor');
  };

  // 뷰 모드에서 좌우 스와이프로 이전/이후 일기 이동
  const handleNavigateDiary = (direction) => {
    if (!diaries || diaries.length <= 1) return;
    const sorted = [...diaries].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const currentIdx = sorted.findIndex(
      (d) => d.id === selectedDiary?.id || d.date === selectedDiary?.date
    );
    if (currentIdx === -1) return;

    const targetIdx = direction === 'next' ? currentIdx + 1 : currentIdx - 1;
    if (targetIdx >= 0 && targetIdx < sorted.length) {
      const nextDiary = sorted[targetIdx];
      setPageTurnDirection(direction);
      setSelectedDiary(nextDiary);
      setIsViewMode(true);
      if (nextDiary.date) {
        const [y, m] = nextDiary.date.split('-').map(Number);
        if (y && m) {
          setCalendarViewingDate(new Date(y, m - 1, 1));
        }
      }
    }
  };

  // 연력(Yearly Calendar) 모달 열기 출처 ('calendar' 또는 'list')
  const [yearViewSource, setYearViewSource] = useState('calendar');

  // 연력(Yearly Calendar) 모달 열기
  const handleOpenYearView = (year, source = 'calendar') => {
    setYearViewYear(year || new Date().getFullYear());
    setYearViewSource(source);
    setIsYearViewOpen(true);
  };

  // 연력 모달에서 특정 월 선택 시 이동:
  // - 목록에서 연력을 열었다면 목록 뷰를 유지하고 해당 월 목록으로 이동
  // - 달력에서 연력을 열었다면 달력 뷰로 이동
  const handleSelectYearMonth = (year, monthIdx) => {
    const targetDate = new Date(year, monthIdx, 1);
    setCalendarViewingDate(targetDate);
    setIsYearViewOpen(false);

    if (yearViewSource === 'list') {
      setCurrentView('list');
      setPreviousView('list');
      setIsReturningFromEditor(false);
      setListScrollTrigger({ type: 'month', year, monthIdx, timestamp: Date.now() });
    } else {
      setCurrentView('calendar');
      setPreviousView('calendar');
    }
  };

  // 오늘 날짜로 이동 (상단 헤더 / 연력 모달 오늘 버튼 클릭)
  // - 달력 탭에서는 달력의 오늘로, 목록 탭에서는 목록의 오늘로 정확히 이동
  const handleGoToToday = () => {
    const now = new Date();
    const targetIsList = isYearViewOpen
      ? yearViewSource === 'list'
      : (currentView === 'list' || (currentView === 'editor' && previousView === 'list'));

    setCalendarViewingDate(new Date(now.getFullYear(), now.getMonth(), 1));
    setIsYearViewOpen(false);

    if (targetIsList) {
      setCurrentView('list');
      setPreviousView('list');
      setIsReturningFromEditor(false);
      setListScrollTrigger({ type: 'today', timestamp: Date.now() });
    } else {
      setCurrentView('calendar');
      setPreviousView('calendar');
      setCalendarTodayTrigger((prev) => prev + 1);
    }
  };

  // 일기 삭제 (로컬 상태 반영 + 로그인 시 Firestore 삭제)
  const handleDeleteDiary = async (id) => {
    // 1. 로컬 상태 및 듀얼 캐시(IndexedDB + Fast-Boot localStorage)에서 즉시 삭제
    setDiaries(prev => {
      const updated = prev.filter(d => d.id !== id);
      saveFastBootDiariesToLocalStorage(updated);
      saveDiariesToIndexedDB(updated);
      return updated;
    });
    broadcastSyncEvent({ type: 'delete', id });

    if (selectedDiary?.id === id) {
      const remainingDate = selectedDiary.date || getTodayDateStr();
      setSelectedDiary({
        id: `entry-${remainingDate}-${Date.now()}`,
        date: remainingDate,
        title: '',
        weather: '',
        paperStyle: editorPrefs.defaultPaperStyle || 'lined',
        thumbnailMood: '',
        textBlocks: [],
        stickers: [],
        strokes: []
      });
      setIsViewMode(false);
    }
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setCurrentView(previousView || 'calendar');
    }
    if (user) {
      try {
        const fb = await loadFirebase();
        await fb.deleteDiaryFromCloud(user.uid, id);
      } catch (err) {
        console.error('[Firestore] 일기 삭제 오류:', err);
      }
    }
  };

  // 일기 저장 처리 (날짜별 1개 일기 원칙: 중복 방지, 로컬 반영 + 로그인 시 Firestore 동기화)
  const handleSaveDiary = async (updatedDiary) => {
    // 1. 같은 날짜(date)를 가진 기존 일기가 있는지 확인
    const sameDateDiary = diaries.find(
      (d) => d.date === updatedDiary.date && d.id !== updatedDiary.id
    );

    // 2. 같은 날짜에 다른 ID의 일기가 존재했다면, 기존 ID를 유지하여 Firestore 중복 문서 생성 방지
    const targetId = sameDateDiary?.id || updatedDiary.id;
    const finalDiaryToSave = {
      ...updatedDiary,
      id: targetId,
      updatedAt: new Date().toISOString(),
    };

    // 비로그인 상태에서 작성된 경우 게스트 동기화 플래그 설정
    if (!user) {
      try {
        localStorage.setItem('analog_diary_has_unsynced_guest_data', 'true');
      } catch (e) {}
    }

    setDiaries((prev) => {
      // 동일 id 또는 동일 date를 가진 기존 항목을 모두 제거 후 신규 저장본 추가
      const filtered = prev.filter(
        (d) => d.id !== finalDiaryToSave.id && d.date !== finalDiaryToSave.date
      );
      const updated = deduplicateDiariesByDate([finalDiaryToSave, ...filtered]);
      saveFastBootDiariesToLocalStorage(updated);
      saveDiariesToIndexedDB(updated);
      return updated;
    });
    broadcastSyncEvent({ type: 'save', diary: finalDiaryToSave });

    if (user) {
      try {
        const fb = await loadFirebase();
        // 기존과 다른 ID로 임시 생성되었던 경우, 구 중복 문서 정리
        if (updatedDiary.id && updatedDiary.id !== targetId) {
          await fb.deleteDiaryFromCloud(user.uid, updatedDiary.id);
        }
        await fb.saveDiaryToCloud(user.uid, finalDiaryToSave);
      } catch (err) {
        console.error('[Firestore] 일기 저장 오류:', err);
      }
    }

    setSelectedDiary(finalDiaryToSave);
  };

  // 2분할 뷰(태블릿 가로/PC)에서 우측에 보여줄 활성 다이어리 계산
  const activeEditorDiary = useMemo(() => {
    if (selectedDiary) {
      const latest = diaries.find(d => d.id === selectedDiary.id || d.date === selectedDiary.date);
      return latest || selectedDiary;
    }
    const todayStr = getTodayDateStr();
    const existingToday = diaries.find(d => d.date === todayStr);
    if (existingToday) return existingToday;
    return {
      id: `entry-${todayStr}-${Date.now()}`,
      date: todayStr,
      title: '',
      weather: '',
      paperStyle: editorPrefs.defaultPaperStyle || 'lined',
      thumbnailMood: '',
      textBlocks: [],
      stickers: [],
      strokes: []
    };
  }, [selectedDiary, diaries, editorPrefs.defaultPaperStyle]);

  const isListView = currentView === 'list';

  return (
    <div className={`w-full ${
      isListView ? 'h-auto min-h-[100dvh] lg:h-[100dvh] overflow-visible lg:overflow-hidden' : 'h-[100dvh] overflow-hidden'
    } flex flex-col items-center justify-start font-sans text-neutral-800 relative p-0 bg-transparent`}>
      {/* 모바일 상단 인디케이터(상태바) safe-area 배경 캡 (텍스트가 아닌 배경 단차만 자연스럽게 연결) */}
      <div
        aria-hidden="true"
        className="ios-indicator-top-feather fixed top-0 left-0 right-0 z-[45] pointer-events-none lg:hidden"
        style={{
          height: 'env(safe-area-inset-top, 0px)',
          backgroundColor: '#f7f7f7',
        }}
      />
      {/* 
        모바일 & 태블릿 세로(<1024px): 100% 전체화면 핏 (100dvh, 테두리 없음), 단일 화면 전환식 (달력/목록 ↔ 작성창)
        - 다이어리 상세 입력창은 최대 크기(max-w-2xl) 유지 및 가로 중앙 정렬
        태블릿 가로 & PC(>=1024px): 라운드 테두리 없는 전체화면 2분할 뷰 (좌: 캘린더/목록, 우: 다이어리 상세/작성창 동시 노출)
      */}
      <div className={`w-full ${
        isListView ? 'h-auto min-h-full lg:h-screen overflow-visible lg:overflow-hidden' : 'h-full lg:h-screen overflow-hidden'
      } flex flex-col lg:flex-row bg-transparent`}>
        
        {/* ================================================================ */}
        {/* [좌측 패널] 캘린더 / 목록 (모바일 & 태블릿 세로에서는 editor 모드일 때 숨김, 와이드 대화면은 가변 40vw로 표시) */}
        {/* ================================================================ */}
        <div className={`${
          isListView ? 'h-auto min-h-full lg:h-full overflow-visible lg:overflow-hidden' : 'h-full overflow-hidden'
        } flex-col app-paper-bg ${
          currentView === 'editor' ? 'hidden lg:flex' : 'flex'
        } w-full lg:w-[40vw] lg:shrink-0 lg:border-r lg:border-neutral-200/90`}>
          <div className={`w-full flex-1 flex flex-col ${
            isListView ? 'h-auto min-h-full lg:h-full overflow-visible lg:overflow-hidden' : 'h-full overflow-hidden'
          }`}>
            {/* 상단 네비게이션 헤더 */}
            <Header
              currentView={currentView === 'editor' ? (previousView || 'calendar') : currentView}
              setCurrentView={(view) => {
                if (view === 'list') {
                  // 달력 → 목록 탭 전환 시 이전의 낡은 스크롤 트리거/에디터 복귀 플래그를 초기화하여
                  // 달력에서 보던 월(calendarViewingDate)로 정확히 이동하도록 보장 (PC/모바일 동일)
                  setIsReturningFromEditor(false);
                  setListScrollTrigger(null);
                }
                setCurrentView(view);
                setPreviousView(view);
              }}
              onNewDiary={() => handleNewDiary(getTodayDateStr())}
              onGoToToday={handleGoToToday}
              diaryName={diaryName}
              setDiaryName={handleUpdateDiaryName}
              editorPrefs={editorPrefs}
              onUpdateEditorPrefs={handleUpdateEditorPrefs}
              user={user}
              isAuthLoading={isAuthLoading}
              isSyncing={isSyncing}
              authError={authError}
              onLogin={handleGoogleLogin}
              onLogout={handleRequestLogout}
              onOpenYearView={() => handleOpenYearView(calendarViewingDate.getFullYear(), currentView === 'editor' ? (previousView || 'calendar') : currentView)}
              onOpenAdmin={onOpenAdmin}
              onOpenFilterTuner={onOpenFilterTuner}
              isThumbnailView={isThumbnailView}
              onSelectListMode={(nextIsThumb) => {
                setIsThumbnailView(nextIsThumb);
                localStorage.setItem('analog_diary_thumbnail_view', nextIsThumb ? 'true' : 'false');
                if (currentView !== 'list') {
                  setIsReturningFromEditor(false);
                  setListScrollTrigger(null);
                }
                setCurrentView('list');
                setPreviousView('list');
              }}
            />

            {/* 메인 뷰: 캘린더 또는 목록 */}
            <div className={`flex-1 relative ${
              isListView ? 'h-auto min-h-full lg:h-full overflow-visible lg:overflow-hidden' : 'overflow-hidden'
            }`}>
              {(currentView === 'calendar' || (currentView === 'editor' && (previousView || 'calendar') === 'calendar')) && (
                <CalendarView
                  diaries={diaries}
                  onSelectDiary={handleSelectDiary}
                  onNewDiaryForDate={handleNewDiary}
                  selectedDate={activeEditorDiary?.date}
                  onMonthChange={setCalendarViewingDate}
                  initialDate={calendarViewingDate}
                  todayTrigger={calendarTodayTrigger}
                  onOpenYearView={(y) => handleOpenYearView(y, 'calendar')}
                />
              )}

              {(currentView === 'list' || (currentView === 'editor' && previousView === 'list')) && (
                <ListView
                  diaries={diaries}
                  onSelectDiary={handleSelectDiary}
                  onDeleteDiary={handleDeleteDiary}
                  onNewDiary={(targetDate) => handleNewDiary(targetDate || getTodayDateStr())}
                  selectedDiaryId={activeEditorDiary?.id}
                  selectedDate={activeEditorDiary?.date}
                  calendarViewingDate={calendarViewingDate}
                  listScrollTrigger={listScrollTrigger}
                  isActive={currentView === 'list'}
                  savedScrollTop={savedListScrollTop}
                  isReturningFromEditor={isReturningFromEditor}
                  onSaveScrollTop={setSavedListScrollTop}
                  onRestoreScrollComplete={() => setIsReturningFromEditor(false)}
                  onOpenYearView={(y) => handleOpenYearView(y, 'list')}
                  isThumbnailView={isThumbnailView}
                />
              )}
            </div>
          </div>
        </div>

        {/* ================================================================ */}
        {/* [우측 패널] 다이어리 상세 작성창 (모바일에서는 editor 진입 시에만 마운트하여 초기 부팅 속도 극대화) */}
        {/* ================================================================ */}
        {(currentView === 'editor' || isDesktopSplit) && (
          <div className={`h-full flex-col min-w-0 app-paper-bg overflow-hidden ${
            currentView === 'editor' ? 'flex flex-1 w-full' : 'hidden lg:flex lg:flex-1'
          }`}>
            <Suspense
              fallback={
                <div className="w-full h-full flex items-center justify-center app-paper-bg">
                  <div className="w-6 h-6 rounded-full border-2 border-neutral-300 border-t-black animate-spin" />
                </div>
              }
            >
              <DiaryCanvas
                diary={activeEditorDiary}
                diaryName={diaryName}
                user={user}
                diaries={diaries}
                editorPrefs={editorPrefs}
                initialViewMode={isViewMode}
                pageTurnDirection={pageTurnDirection}
                onNavigateDiary={handleNavigateDiary}
                onSave={handleSaveDiary}
                onDelete={async (id) => {
                  if (id) {
                    await handleDeleteDiary(id);
                  }
                }}
                onBack={() => {
                  const lastDiaryDate = activeEditorDiary?.date || selectedDiary?.date;
                  if (lastDiaryDate) {
                    const [y, m] = lastDiaryDate.split('-').map(Number);
                    if (y && m) {
                      setCalendarViewingDate(new Date(y, m - 1, 1));
                      if (previousView === 'list') {
                        setIsReturningFromEditor(false);
                        setListScrollTrigger({ 
                          type: 'diary', 
                          dateStr: lastDiaryDate, 
                          year: y, 
                          monthIdx: m - 1, 
                          timestamp: Date.now() 
                        });
                      }
                    }
                  }
                  setCurrentView(previousView || 'calendar');
                  setSelectedDiary(null);
                }}
              />
            </Suspense>
          </div>
        )}
      </div>

        {/* (0-1) 최초 기기 진입 등 로컬 캐시가 비어 있는 상태에서 클라우드 동기화 진행 시 비차단 안내 배지 */}
        {user && isSyncing && diaries.length === 0 && !isLoggingIn && (
          <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[60] pointer-events-none animate-fadeIn">
            <div className="flex items-center space-x-2 bg-white/95 text-neutral-700 border border-neutral-200/90 px-4 py-2 rounded-full shadow-md backdrop-blur-xs text-xs font-semibold">
              <span className="w-3.5 h-3.5 rounded-full border-2 border-neutral-300 border-t-black animate-spin shrink-0" />
              <span>작성한 일기를 불러오는 중...</span>
            </div>
          </div>
        )}

        {/* (0) 구글 계정 연동 진행 중 오버레이 (인증 시트 복귀 후 토큰 확인 시간차 동안 안내 팝업 대신 깔끔하게 노출) */}
        {isLoggingIn && !user && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/35 backdrop-blur-xs p-4 animate-fadeIn">
            <div className="bg-white w-full max-w-[260px] rounded-3xl shadow-2xl border border-neutral-200 px-6 py-6 flex flex-col items-center text-center">
              <div className="w-7 h-7 rounded-full border-[2.5px] border-neutral-200 border-t-black animate-spin mb-3.5" />
              <p className="text-sm font-black text-black tracking-tight">
                구글 계정 연동 중...
              </p>
              <p className="text-[11px] text-neutral-500 mt-1">
                잠시만 기다려 주세요
              </p>
              <button
                type="button"
                onClick={() => {
                  try {
                    localStorage.removeItem('analog_diary_auth_pending_ts');
                  } catch (e) {}
                  setIsLoggingIn(false);
                }}
                className="mt-4 px-3.5 py-1.5 rounded-full text-[11px] font-semibold text-neutral-500 hover:text-black hover:bg-neutral-100 transition cursor-pointer"
              >
                취소
              </button>
            </div>
          </div>
        )}

        {/* (1) 앱 최초 실행 시: 구글 계정 연동 여부 확인 팝업 (연동 중이거나 이미 로그인된 경우 절대 미노출) */}
        {!isAuthLoading && !isLoggingIn && !user && isAccountPromptOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-fadeIn">
            <div className="bg-white w-full max-w-xs sm:max-w-sm rounded-3xl shadow-2xl border border-neutral-200 p-6 flex flex-col items-center text-center">
              <h3 className="text-base sm:text-lg font-black text-black tracking-tight">
                계정 연동 안내
              </h3>
              <p className="text-xs sm:text-sm text-neutral-500 mt-2 leading-relaxed">
                구글 계정을 연동하면 작성한 다이어리가 클라우드에 안전하게 자동 저장되고 동기화됩니다.
              </p>
              <div className="flex items-center space-x-2.5 w-full mt-6">
                <button
                  type="button"
                  onClick={handleSkipAccountPrompt}
                  className="flex-1 py-2.5 px-3 rounded-xl border border-neutral-200 bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 text-xs font-bold transition"
                >
                  연동 없이 시작
                </button>
                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-black hover:bg-neutral-800 active:scale-95 text-white text-xs font-bold transition shadow-xs"
                >
                  구글 계정 연동
                </button>
              </div>
            </div>
          </div>
        )}

        {/* (2) 로그아웃 시: 모든 데이터 삭제 안내 팝업 */}
        {isLogoutModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-fadeIn">
            <div className="bg-white w-full max-w-xs sm:max-w-sm rounded-3xl shadow-2xl border border-neutral-200 p-6 flex flex-col items-center text-center">
              <h3 className="text-base sm:text-lg font-black text-black tracking-tight">
                로그아웃 안내
              </h3>
              <p className="text-xs sm:text-sm text-neutral-500 mt-2 leading-relaxed">
                로그아웃하면 현재 저장된 모든 다이어리 데이터가 삭제됩니다. 정말 로그아웃 하시겠습니까?
              </p>
              <div className="flex items-center space-x-2.5 w-full mt-6">
                <button
                  type="button"
                  onClick={() => setIsLogoutModalOpen(false)}
                  className="flex-1 py-2.5 px-3 rounded-xl border border-neutral-200 bg-neutral-100 hover:bg-neutral-200 active:scale-95 text-neutral-700 text-xs font-bold transition"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={handleConfirmLogout}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-black hover:bg-neutral-800 active:scale-95 text-white text-xs font-bold transition shadow-xs"
                >
                  로그아웃
                </button>
              </div>
            </div>
          </div>
        )}
        {/* (3) 연간 달력 (Yearly Calendar) 전체 화면 모달 (달력/목록 공통 - 필요 시 Lazy Loading) */}
        {isYearViewOpen && (
          <Suspense fallback={null}>
            <YearlyCalendarModal
              isOpen={isYearViewOpen}
              onClose={() => setIsYearViewOpen(false)}
              initialYear={yearViewYear}
              diaries={diaries}
              onSelectMonth={handleSelectYearMonth}
              onSelectDiary={(d) => {
                handleSelectDiary(d);
                setIsYearViewOpen(false);
              }}
              onGoToToday={handleGoToToday}
            />
          </Suspense>
        )}
      </div>
    );
  }
