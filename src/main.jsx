import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import './custom.css';
import {
  syncViewportHeight,
  refreshIOSStatusBarTint,
  restoreIOSChromeAfterKeyboard,
} from './utils/iosViewport';

// iOS Safari 및 모바일 브라우저 가상 키보드 & 뷰포트 완벽 동기화
function setupVisualViewport() {
  if (typeof window === 'undefined') return;

  let wasKeyboardOpen = false;

  const update = () => {
    syncViewportHeight({ resetScroll: true });

    const vv = window.visualViewport;
    const isKeyboardNowOpen = vv ? (window.innerHeight - vv.height) > 80 : false;
    // 가상 키보드가 열려 있다가 닫히는 순간, iOS 인디케이터 영역이 어둡게 굳는 현상 복원
    if (wasKeyboardOpen && !isKeyboardNowOpen) {
      refreshIOSStatusBarTint();
      setTimeout(() => refreshIOSStatusBarTint(), 180);
    }
    wasKeyboardOpen = isKeyboardNowOpen;
  };

  update();

  // 높이 변경(키보드 열림/닫힘, 화면 회전) 시에만 뷰포트 높이 갱신
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', update);
  }
  window.addEventListener('resize', update);

  // 포커스 진입 시: 다이어리명 변경 모달에서는 과도한 반복 스크롤 보정(잔 흔들림) 방지
  const handleFocusIn = (e) => {
    if (e?.target?.closest?.('.diary-rename-modal')) {
      return;
    }
    [0, 50, 100, 150, 250, 350, 500].forEach((delay) => {
      setTimeout(update, delay);
    });
  };

  // 포커스 이탈(키보드 닫힘) 시: 모달 포함 모든 입력창에서 뷰포트 높이 및 iOS 인디케이터 색상 원복 보장
  const handleFocusOut = () => {
    restoreIOSChromeAfterKeyboard();
  };

  window.addEventListener('focusin', handleFocusIn);
  window.addEventListener('focusout', handleFocusOut);
}

setupVisualViewport();

// 프로덕션 환경에서 앱 셸/정적자산/웹폰트 즉시 로딩용 Service Worker 등록 (iOS 홈화면 PWA 0ms 체감)
if (import.meta.env.PROD && typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('[SW] Service Worker 등록 무시:', err);
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
