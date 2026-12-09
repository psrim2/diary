// iOS Safari / PWA 상단·하단 인디케이터(상태바/홈바) 및 가상 키보드 뷰포트 복원 유틸리티

export const APP_THEME_COLOR = '#f7f7f7';

/**
 * iOS Safari / PWA에서 어두운 모달 + 가상 키보드 종료 후
 * 상단·하단 인디케이터 영역이 어둡게 굳어 있는 WebKit 캐시 버그를 강제 리페인트로 복원합니다.
 */
export function refreshIOSStatusBarTint(color = APP_THEME_COLOR) {
  if (typeof document === 'undefined') return;
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
  }
  const nudgeColor = color.toLowerCase() === '#f7f7f7' ? '#f8f8f8' : '#f7f7f7';
  meta.setAttribute('content', nudgeColor);
  requestAnimationFrame(() => {
    meta.setAttribute('content', color);
  });
}

/**
 * 현재 visualViewport 높이를 --app-height CSS 변수에 동기화하고,
 * 목록 뷰가 아닐 때 iOS 강제 window 스크롤을 0으로 원복합니다.
 */
export function syncViewportHeight({ resetScroll = true } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const isListView = document.body && document.body.classList.contains('is-list-view');
  if (resetScroll && !isListView) {
    if (window.scrollY !== 0 || window.scrollX !== 0) {
      window.scrollTo(0, 0);
    }
    if (document.body && document.body.scrollTop !== 0) {
      document.body.scrollTop = 0;
    }
    if (document.documentElement && document.documentElement.scrollTop !== 0) {
      document.documentElement.scrollTop = 0;
    }
  }

  const vv = window.visualViewport;
  const vh = vv ? Math.round(vv.height) : window.innerHeight;
  document.documentElement.style.setProperty('--app-height', `${vh}px`);
}

/**
 * 모달/키보드 종료 애니메이션(약 300ms)에 맞춰 단계별로 뷰포트 높이 및
 * iOS 인디케이터 배경 색상을 원래 밝은 톤(#f7f7f7)으로 복원합니다.
 */
export function restoreIOSChromeAfterKeyboard(color = APP_THEME_COLOR) {
  if (typeof window === 'undefined') return;
  [0, 80, 220, 400].forEach((delay) => {
    setTimeout(() => {
      syncViewportHeight({ resetScroll: true });
      refreshIOSStatusBarTint(color);
    }, delay);
  });
}
