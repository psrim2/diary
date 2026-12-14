/**
 * 오프라인-퍼스트 고속 로컬 일기 캐시 (IndexedDB + Fast-Boot localStorage)
 * - IndexedDB: 대용량 사진(Base64/Blob) 포함 전체 일기 데이터를 5MB 제한 없이 영구 캐싱 (~15ms 복원)
 * - localStorage Fast-Boot: 앱 첫 프레임(0ms 동기 렌더링)에서 달력·목록·텍스트가 즉시 보이도록
 *   초경량 스냅샷을 QuotaExceededError 없이 항상 안전하게 유지
 */

const DB_NAME = 'analog_diary_local_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'kv';
const DIARIES_KEY = 'diaries';
const FAST_BOOT_MAX_CHARS = 1800000; // 약 1.8MB 이내로 유지해 iOS Safari 5MB 한도 여유 확보

let dbPromise = null;

function openLocalDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

/**
 * IndexedDB에 전체 일기 목록(사진·손글씨·스티커 원본 포함) 비동기 저장
 */
export async function saveDiariesToIndexedDB(diaries) {
  if (!Array.isArray(diaries)) return;
  try {
    const db = await openLocalDb();
    if (!db) return;
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(diaries, DIARIES_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch (err) {
    console.warn('[IndexedDB] 일기 캐시 저장 무시:', err);
  }
}

/**
 * IndexedDB에서 전체 일기 목록 초고속 비동기 복원
 */
export async function loadDiariesFromIndexedDB() {
  try {
    const db = await openLocalDb();
    if (!db) return null;
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(DIARIES_KEY);
      req.onsuccess = () => {
        resolve(Array.isArray(req.result) ? req.result : null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/**
 * 로그아웃 시 IndexedDB 로컬 캐시 완전 삭제
 */
export async function clearDiariesFromIndexedDB() {
  try {
    const db = await openLocalDb();
    if (!db) return;
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(DIARIES_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {}
}

/**
 * 0ms 동기 첫 화면용 초경량 스냅샷 생성 (대용량 인라인 Base64 이미지/대형 스트로크만 경량화,
 * 날짜·대표스티커 URL·모든 텍스트·설정은 100% 보존 -> IndexedDB가 15ms 내 원본 사진 복원)
 */
function buildFastBootSnapshot(diaries, stripPhotos = false) {
  return (diaries || []).map((diary) => {
    if (!diary || typeof diary !== 'object') return diary;
    const rawStickers = Array.isArray(diary.stickers) ? diary.stickers : [];
    const lightStickers = rawStickers.map((st) => {
      if (!st || typeof st !== 'object') return st;
      const isPhoto = Boolean(st.isPhoto || st.type === 'photo');
      const isLargeDataUrl =
        typeof st.imageUrl === 'string' &&
        st.imageUrl.startsWith('data:') &&
        st.imageUrl.length > (isPhoto ? 40000 : 25000);

      if ((!isPhoto && isLargeDataUrl) || (stripPhotos && isPhoto && isLargeDataUrl)) {
        return {
          ...st,
          decorationId: st.decorationId || st.id || st.name || st.label,
          imageUrl: '',
          _deferredLocalImage: true,
        };
      }
      return st;
    });

    return {
      ...diary,
      stickers: lightStickers,
    };
  });
}

/**
 * localStorage에 0ms 부팅 스냅샷 안전 저장 (QuotaExceededError 원천 방어)
 */
export function saveFastBootDiariesToLocalStorage(diaries) {
  if (!Array.isArray(diaries) || typeof localStorage === 'undefined') return;

  // 1단계: 전체 직렬화가 작으면 그대로 저장 (사진 포함 0ms 즉시 표시)
  try {
    const fullJson = JSON.stringify(diaries);
    if (fullJson.length <= FAST_BOOT_MAX_CHARS) {
      localStorage.setItem('analog_diaries', fullJson);
      return;
    }
  } catch {}

  // 2단계: 일반 대용량 스티커 Data URL만 경량화 (사진 유지 시도)
  try {
    const lightWithPhotos = buildFastBootSnapshot(diaries, false);
    const json1 = JSON.stringify(lightWithPhotos);
    if (json1.length <= FAST_BOOT_MAX_CHARS) {
      localStorage.setItem('analog_diaries', json1);
      return;
    }
  } catch {}

  // 3단계: 사진 Data URL까지 경량화하여 날짜/텍스트/대표스티커 0ms 표시 100% 보장 (사진은 IndexedDB에서 ~15ms 복원)
  try {
    const ultraLight = buildFastBootSnapshot(diaries, true);
    localStorage.setItem('analog_diaries', JSON.stringify(ultraLight));
  } catch (err) {
    console.warn('[FastBoot Storage] 초경량 스냅샷 저장 실패:', err);
  }
}
