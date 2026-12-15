/**
 * HTML5 Canvas 기반 폴라로이드 필름 색감 필터 엔진 (v2.0 개발자 튜닝 & 실서비스 공용)
 * - CSS filter 대신 픽셀 단위(TypedArray) 연산 + Canvas 2D Elliptical Vignette로
 *   밝기, 대비, 채도, 색온도, 틴트, 페이드(블랙 리프트), 비네팅, 필름 그레인을 정확하게 렌더링합니다.
 * - 미리보기용 리사이징 버퍼 + 재사용 ImageData + 사전 생성된 유기적 필름 그레인 버퍼를 사용해
 *   슬라이더 드래그 시 GC 부하 없이 60fps 실시간 반응을 보장합니다.
 */

export const DEFAULT_SKIN_GLOW_VALUE = 35;

export const DEFAULT_FILTER_PARAMS = {
  skinGlow: 0,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  tint: 0,
  fade: 0,
  vignette: 0,
  grain: 0,
};

// 개발자 튜닝 화면(#filter-tuner)에서 최종 확정된 폴라로이드 전용 색감 필터 기본 수치
export const POLAROID_APPLIED_FILTER_PARAMS = {
  skinGlow: DEFAULT_SKIN_GLOW_VALUE,
  brightness: 17,
  contrast: 70,
  saturation: 24,
  temperature: -15,
  tint: 12,
  fade: 100,
  vignette: 100,
  grain: 66,
};

export const POLAROID_FILTER_STORAGE_KEY = 'analog_diary_polaroid_filter_v1';
export const ORIGINAL_FILTER_PRESET_ID = 'original';
export const DEFAULT_FILTER_PRESET_ID = 'default';

const clampInt = (value, min, max, fallback) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
};

export function sanitizePolaroidFilterParams(raw, fallback = POLAROID_APPLIED_FILTER_PARAMS) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fallbackSkin =
    typeof fallback?.skinGlow === 'number' ? fallback.skinGlow : DEFAULT_SKIN_GLOW_VALUE;
  return {
    skinGlow: clampInt(src.skinGlow, 0, 100, fallbackSkin),
    brightness: clampInt(src.brightness, -100, 100, fallback.brightness),
    contrast: clampInt(src.contrast, -100, 100, fallback.contrast),
    saturation: clampInt(src.saturation, -100, 100, fallback.saturation),
    temperature: clampInt(src.temperature, -100, 100, fallback.temperature),
    tint: clampInt(src.tint, -100, 100, fallback.tint),
    fade: clampInt(src.fade, 0, 100, fallback.fade),
    vignette: clampInt(src.vignette, 0, 100, fallback.vignette),
    grain: clampInt(src.grain, 0, 100, fallback.grain),
  };
}

export function areFilterParamsEqual(a, b) {
  if (!a || !b) return false;
  return (
    (a.skinGlow || 0) === (b.skinGlow || 0) &&
    a.brightness === b.brightness &&
    a.contrast === b.contrast &&
    a.saturation === b.saturation &&
    a.temperature === b.temperature &&
    a.tint === b.tint &&
    a.fade === b.fade &&
    a.vignette === b.vignette &&
    a.grain === b.grain
  );
}

export function createDefaultPolaroidFilterLibrary(fallbackParams = POLAROID_APPLIED_FILTER_PARAMS) {
  return {
    presets: [
      {
        id: DEFAULT_FILTER_PRESET_ID,
        name: '기본 필름',
        params: sanitizePolaroidFilterParams(fallbackParams, POLAROID_APPLIED_FILTER_PARAMS),
        updatedAtMs: 0,
      },
    ],
    defaultPresetId: DEFAULT_FILTER_PRESET_ID,
    updatedAtMs: 0,
  };
}

export function sanitizePolaroidFilterLibrary(raw) {
  if (!raw || typeof raw !== 'object') {
    return createDefaultPolaroidFilterLibrary();
  }

  // 구버전 단일 params 포맷 자동 마이그레이션
  if (!Array.isArray(raw.presets) || raw.presets.length === 0) {
    const legacyParams = raw.params && typeof raw.params === 'object' ? raw.params : raw;
    const hasAnyKey =
      legacyParams &&
      typeof legacyParams === 'object' &&
      ('brightness' in legacyParams || 'contrast' in legacyParams || 'fade' in legacyParams);
    const lib = createDefaultPolaroidFilterLibrary(
      hasAnyKey ? legacyParams : POLAROID_APPLIED_FILTER_PARAMS
    );
    lib.updatedAtMs = typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : 0;
    return lib;
  }

  const seenIds = new Set();
  const sanitizedPresets = [];
  raw.presets.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    let id = String(item.id || `preset_${idx + 1}`).trim();
    if (!id || id === ORIGINAL_FILTER_PRESET_ID) {
      id = `preset_${idx + 1}`;
    }
    if (seenIds.has(id)) return;
    seenIds.add(id);

    const cleanName = String(item.name || '').trim().slice(0, 24) || `필터 ${sanitizedPresets.length + 1}`;
    const presetFallback = {
      ...DEFAULT_FILTER_PARAMS,
      skinGlow: DEFAULT_SKIN_GLOW_VALUE,
    };
    sanitizedPresets.push({
      id,
      name: cleanName,
      params: sanitizePolaroidFilterParams(item.params, presetFallback),
      updatedAtMs: typeof item.updatedAtMs === 'number' ? item.updatedAtMs : 0,
    });
  });

  if (sanitizedPresets.length === 0) {
    return createDefaultPolaroidFilterLibrary();
  }

  const requestedDefault = String(raw.defaultPresetId || '').trim();
  const defaultPresetId = sanitizedPresets.some((p) => p.id === requestedDefault)
    ? requestedDefault
    : sanitizedPresets[0].id;

  return {
    presets: sanitizedPresets,
    defaultPresetId,
    updatedAtMs: typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : 0,
  };
}

export function areFilterLibrariesEqual(a, b) {
  if (!a || !b) return false;
  if (a.defaultPresetId !== b.defaultPresetId) return false;
  if (!Array.isArray(a.presets) || !Array.isArray(b.presets)) return false;
  if (a.presets.length !== b.presets.length) return false;
  for (let i = 0; i < a.presets.length; i += 1) {
    const pa = a.presets[i];
    const pb = b.presets[i];
    if (pa.id !== pb.id || pa.name !== pb.name || !areFilterParamsEqual(pa.params, pb.params)) {
      return false;
    }
  }
  return true;
}

function readStoredPolaroidFilterLibrary() {
  if (typeof window === 'undefined') return createDefaultPolaroidFilterLibrary();
  try {
    const raw = window.localStorage.getItem(POLAROID_FILTER_STORAGE_KEY);
    if (!raw) return createDefaultPolaroidFilterLibrary();
    return sanitizePolaroidFilterLibrary(JSON.parse(raw));
  } catch {
    return createDefaultPolaroidFilterLibrary();
  }
}

let activePolaroidFilterLibrary = readStoredPolaroidFilterLibrary();
const activeFilterListeners = new Set();
const activeLibraryListeners = new Set();

export function getPolaroidFilterLibrary() {
  return activePolaroidFilterLibrary;
}

export function getDefaultPolaroidPreset(library = activePolaroidFilterLibrary) {
  const safeLib = library && Array.isArray(library.presets) && library.presets.length > 0
    ? library
    : createDefaultPolaroidFilterLibrary();
  return (
    safeLib.presets.find((p) => p.id === safeLib.defaultPresetId) ||
    safeLib.presets[0]
  );
}

export function getActivePolaroidFilterParams() {
  return getDefaultPolaroidPreset(activePolaroidFilterLibrary).params;
}

/**
 * 개별 폴라로이드 사진의 filterPresetId(및 백업 filterParams)를 실제 Canvas 필터 파라미터로 해석
 * - 'original'인 경우 null 반환 (Canvas 필터 없이 원본 그대로 0ms 표시)
 * - 저장된 프리셋 ID가 존재하면 실시간 최신 프리셋 수치 반환 (어드민 튜닝 시 자동 반영)
 * - 삭제된 프리셋이면 사진에 저장된 백업 filterParams 또는 현재 기본 프리셋 반환
 */
export function resolvePolaroidFilterParams(
  filterPresetId,
  fallbackFilterParams = null,
  library = activePolaroidFilterLibrary
) {
  if (filterPresetId === ORIGINAL_FILTER_PRESET_ID) {
    return null;
  }
  const safeLib = library && Array.isArray(library.presets) && library.presets.length > 0
    ? library
    : createDefaultPolaroidFilterLibrary();

  if (filterPresetId) {
    const matched = safeLib.presets.find((p) => p.id === filterPresetId);
    if (matched) {
      return matched.params;
    }
    if (fallbackFilterParams && typeof fallbackFilterParams === 'object') {
      return sanitizePolaroidFilterParams(fallbackFilterParams, DEFAULT_FILTER_PARAMS);
    }
  }

  return getDefaultPolaroidPreset(safeLib).params;
}

export function setPolaroidFilterLibrary(nextLibrary, options = {}) {
  const sanitized = sanitizePolaroidFilterLibrary(nextLibrary);
  const nextUpdatedAtMs = options.updatedAtMs ?? sanitized.updatedAtMs ?? Date.now();
  const finalLibrary = {
    ...sanitized,
    updatedAtMs: nextUpdatedAtMs,
  };

  const prevDefaultParams = getDefaultPolaroidPreset(activePolaroidFilterLibrary).params;
  const nextDefaultParams = getDefaultPolaroidPreset(finalLibrary).params;
  const libraryChanged = !areFilterLibrariesEqual(activePolaroidFilterLibrary, finalLibrary);
  const defaultParamsChanged = !areFilterParamsEqual(prevDefaultParams, nextDefaultParams);

  activePolaroidFilterLibrary = finalLibrary;

  if (options.persist !== false && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        POLAROID_FILTER_STORAGE_KEY,
        JSON.stringify({
          presets: finalLibrary.presets,
          defaultPresetId: finalLibrary.defaultPresetId,
          params: nextDefaultParams,
          updatedAtMs: finalLibrary.updatedAtMs,
        })
      );
    } catch {}
  }

  if (libraryChanged) {
    activeLibraryListeners.forEach((listener) => {
      try {
        listener(finalLibrary);
      } catch {}
    });
  }

  if (defaultParamsChanged || libraryChanged) {
    activeFilterListeners.forEach((listener) => {
      try {
        listener(nextDefaultParams);
      } catch {}
    });
  }

  return finalLibrary;
}

export function setActivePolaroidFilterParams(nextParams, options = {}) {
  const sanitizedParams = sanitizePolaroidFilterParams(nextParams, POLAROID_APPLIED_FILTER_PARAMS);
  const currentLib = getPolaroidFilterLibrary();
  const targetId = currentLib.defaultPresetId || DEFAULT_FILTER_PRESET_ID;
  const nextPresets = currentLib.presets.map((preset) =>
    preset.id === targetId
      ? { ...preset, params: sanitizedParams, updatedAtMs: options.updatedAtMs || Date.now() }
      : preset
  );
  setPolaroidFilterLibrary(
    {
      presets: nextPresets,
      defaultPresetId: targetId,
      updatedAtMs: options.updatedAtMs || Date.now(),
    },
    options
  );
  return sanitizedParams;
}

let hasBoundStorageListener = false;
function ensureStorageListener() {
  if (hasBoundStorageListener || typeof window === 'undefined') return;
  hasBoundStorageListener = true;
  window.addEventListener('storage', (event) => {
    if (event.key !== POLAROID_FILTER_STORAGE_KEY) return;
    const next = readStoredPolaroidFilterLibrary();
    setPolaroidFilterLibrary(next, { persist: false, updatedAtMs: next.updatedAtMs });
  });
}

export function subscribePolaroidFilterLibrary(listener) {
  if (typeof listener !== 'function') return () => {};
  ensureStorageListener();
  activeLibraryListeners.add(listener);
  return () => {
    activeLibraryListeners.delete(listener);
  };
}

export function subscribeActivePolaroidFilter(listener) {
  if (typeof listener !== 'function') return () => {};
  ensureStorageListener();
  activeFilterListeners.add(listener);
  return () => {
    activeFilterListeners.delete(listener);
  };
}

export const FILTER_SLIDER_SPECS = [
  {
    key: 'skinGlow',
    label: '피부 보정',
    enLabel: 'Skin Glow · 뽀얗게',
    min: 0,
    max: 100,
    step: 1,
    defaultValue: 0,
    minHint: '원본',
    maxHint: '뽀얗게',
    trackGradient: 'linear-gradient(90deg, #e5e5e5 0%, #fde8e8 55%, #f9c6d4 100%)',
  },
  {
    key: 'brightness',
    label: '밝기',
    enLabel: 'Brightness',
    min: -100,
    max: 100,
    step: 1,
    defaultValue: 0,
    minHint: '어둡게',
    maxHint: '밝게',
  },
  {
    key: 'contrast',
    label: '대비',
    enLabel: 'Contrast',
    min: -100,
    max: 100,
    step: 1,
    defaultValue: 0,
    minHint: '부드럽게',
    maxHint: '강하게',
  },
  {
    key: 'saturation',
    label: '채도',
    enLabel: 'Saturation',
    min: -100,
    max: 100,
    step: 1,
    defaultValue: 0,
    minHint: '흑백',
    maxHint: '선명하게',
  },
  {
    key: 'temperature',
    label: '색온도',
    enLabel: 'Temperature',
    min: -100,
    max: 100,
    step: 1,
    defaultValue: 0,
    minHint: '차갑게',
    maxHint: '따뜻하게',
    trackGradient: 'linear-gradient(90deg, #60a5fa 0%, #e5e5e5 50%, #f59e0b 100%)',
  },
  {
    key: 'tint',
    label: '틴트',
    enLabel: 'Tint',
    min: -100,
    max: 100,
    step: 1,
    defaultValue: 0,
    minHint: '초록',
    maxHint: '마젠타',
    trackGradient: 'linear-gradient(90deg, #4ade80 0%, #e5e5e5 50%, #e879f9 100%)',
  },
  {
    key: 'fade',
    label: '페이드',
    enLabel: 'Fade · 블랙 리프트',
    min: 0,
    max: 100,
    step: 1,
    defaultValue: 0,
    minHint: '원본 암부',
    maxHint: '물 빠진 필름',
  },
  {
    key: 'vignette',
    label: '비네팅',
    enLabel: 'Vignette',
    min: 0,
    max: 100,
    step: 1,
    defaultValue: 0,
    minHint: '없음',
    maxHint: '강하게',
  },
  {
    key: 'grain',
    label: '필름 그레인',
    enLabel: 'Grain',
    min: 0,
    max: 100,
    step: 1,
    defaultValue: 0,
    minHint: '없음',
    maxHint: '거칠게',
  },
];

// 결정론적 의사난수 생성기 (Mulberry32) -> 슬라이더 조작 중 그레인이 깜빡이지 않고 안정적인 필름 입자 유지
function createSeededRng(seed = 20261215) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildGrainBuffer(pixelCount) {
  const rng = createSeededRng(20261215);
  const grain = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    // 2개의 균일 분포를 합산한 삼각 분포(가우시안 근사) -> 디지털 노이즈가 아닌 부드러운 아날로그 입자감
    grain[i] = rng() + rng() - 1;
  }
  return grain;
}

function loadImageElementFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err || new Error('이미지를 불러올 수 없습니다.'));
    };
    img.src = url;
  });
}

/**
 * 고해상도 이미지 파일을 60fps 실시간 필터 튜닝용 리사이징 픽셀 버퍼로 변환
 * @param {File|Blob} file
 * @param {number} maxDimension 기본 900px (Retina 선명도 + 초고속 실시간 연산 균형)
 */
export async function preparePreviewBufferFromFile(file, maxDimension = 900) {
  if (!file) throw new Error('이미지 파일이 없습니다.');

  let source = null;
  let originalWidth = 0;
  let originalHeight = 0;
  let shouldCloseBitmap = false;

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      source = bitmap;
      originalWidth = bitmap.width;
      originalHeight = bitmap.height;
      shouldCloseBitmap = true;
    } catch {
      // 미지원 포맷 시 Image 폴백
    }
  }

  if (!source) {
    const img = await loadImageElementFromFile(file);
    source = img;
    originalWidth = img.naturalWidth || img.width || 1;
    originalHeight = img.naturalHeight || img.height || 1;
  }

  try {
    const scale = Math.min(1, maxDimension / Math.max(originalWidth, originalHeight));
    const width = Math.max(1, Math.round(originalWidth * scale));
    const height = Math.max(1, Math.round(originalHeight * scale));

    const offscreen = document.createElement('canvas');
    offscreen.width = width;
    offscreen.height = height;
    const ctx = offscreen.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D 컨텍스트를 생성할 수 없습니다.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, width, height);

    const imgData = ctx.getImageData(0, 0, width, height);
    const sourceData = new Uint8ClampedArray(imgData.data);

    return {
      width,
      height,
      originalWidth,
      originalHeight,
      sourceData,
      grainNoise: buildGrainBuffer(width * height),
      _outputImageData: null,
    };
  } finally {
    if (shouldCloseBitmap && source && typeof source.close === 'function') {
      try {
        source.close();
      } catch {}
    }
  }
}

/**
 * 테스트용 샘플 풍경 이미지 버퍼 생성 (하늘·따뜻한 햇빛·녹음·암부가 고루 포함된 테스트 씬)
 */
export function createSamplePreviewBuffer(width = 760, height = 570) {
  const offscreen = document.createElement('canvas');
  offscreen.width = width;
  offscreen.height = height;
  const ctx = offscreen.getContext('2d', { willReadFrequently: true });

  // 1. 하늘 그라데이션 (차가운 블루 -> 따뜻한 오후 지평선)
  const skyGrad = ctx.createLinearGradient(0, 0, 0, height * 0.62);
  skyGrad.addColorStop(0, '#4a7cb5');
  skyGrad.addColorStop(0.55, '#9ec2e0');
  skyGrad.addColorStop(1, '#f4d9b5');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, height * 0.62);

  // 2. 오후 태양 글로우
  const sunGrad = ctx.createRadialGradient(
    width * 0.72,
    height * 0.28,
    8,
    width * 0.72,
    height * 0.28,
    width * 0.26
  );
  sunGrad.addColorStop(0, 'rgba(255, 250, 232, 0.95)');
  sunGrad.addColorStop(0.35, 'rgba(255, 224, 168, 0.55)');
  sunGrad.addColorStop(1, 'rgba(255, 224, 168, 0)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, 0, width, height * 0.65);

  // 3. 부드러운 구름
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  [
    [0.2, 0.22, 68],
    [0.27, 0.2, 52],
    [0.34, 0.23, 44],
    [0.54, 0.16, 48],
    [0.6, 0.18, 36],
  ].forEach(([cx, cy, r]) => {
    ctx.beginPath();
    ctx.arc(width * cx, height * cy, r, 0, Math.PI * 2);
    ctx.fill();
  });

  // 4. 원경 산/언덕
  ctx.fillStyle = '#5c7285';
  ctx.beginPath();
  ctx.moveTo(0, height * 0.6);
  ctx.quadraticCurveTo(width * 0.24, height * 0.42, width * 0.5, height * 0.56);
  ctx.quadraticCurveTo(width * 0.78, height * 0.44, width, height * 0.58);
  ctx.lineTo(width, height * 0.7);
  ctx.lineTo(0, height * 0.7);
  ctx.closePath();
  ctx.fill();

  // 5. 중경 녹음/숲
  const hillGrad = ctx.createLinearGradient(0, height * 0.55, 0, height);
  hillGrad.addColorStop(0, '#4c7352');
  hillGrad.addColorStop(0.55, '#2f4d36');
  hillGrad.addColorStop(1, '#1b2820');
  ctx.fillStyle = hillGrad;
  ctx.beginPath();
  ctx.moveTo(0, height * 0.62);
  ctx.quadraticCurveTo(width * 0.35, height * 0.52, width * 0.68, height * 0.64);
  ctx.quadraticCurveTo(width * 0.88, height * 0.68, width, height * 0.6);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fill();

  // 6. 전경 붉은 벽돌 카페/건물 & 창문 (따뜻한 레드/오렌지 + 깊은 암부 디테일)
  ctx.fillStyle = '#9b4a3c';
  ctx.fillRect(width * 0.12, height * 0.48, width * 0.28, height * 0.42);
  ctx.fillStyle = '#7c362a';
  ctx.fillRect(width * 0.12, height * 0.48, width * 0.28, height * 0.04);

  // 따뜻한 실내 불빛 창문
  ctx.fillStyle = '#f8d89c';
  ctx.fillRect(width * 0.16, height * 0.58, width * 0.08, height * 0.12);
  ctx.fillRect(width * 0.27, height * 0.58, width * 0.08, height * 0.12);

  // 7. 우측 하단 컬러 체크 스트립(미세한 색온도·틴트·채도 변화 직관적 확인용 꽃/오브젝트)
  const blooms = [
    { x: 0.64, y: 0.82, r: 22, c: '#e85d75' },
    { x: 0.71, y: 0.85, r: 19, c: '#f4b942' },
    { x: 0.78, y: 0.81, r: 21, c: '#f7f3eb' },
    { x: 0.84, y: 0.86, r: 18, c: '#7a6ad8' },
  ];
  blooms.forEach((b) => {
    ctx.fillStyle = b.c;
    ctx.beginPath();
    ctx.arc(width * b.x, height * b.y, b.r, 0, Math.PI * 2);
    ctx.fill();
  });

  const imgData = ctx.getImageData(0, 0, width, height);
  return {
    width,
    height,
    originalWidth: width,
    originalHeight: height,
    sourceData: new Uint8ClampedArray(imgData.data),
    grainNoise: buildGrainBuffer(width * height),
    _outputImageData: null,
  };
}

// ==============================================================================
// 인물 피부 뽀샤시 보정 엔진 (YCbCr 소프트 피부톤 마스크 + 경계 보존 피부결 블러)
// - 눈·입술·머리카락 등 윤곽선은 또렷하게 유지하면서 피부결만 매끈하고 뽀얗게 보정
// - 이미지당 1회 지연 계산 후 캐싱해 슬라이더 드래그 시 60fps 실시간 성능 보장
// ==============================================================================
const SKIN_RANGE_LUT = (() => {
  const lut = new Float32Array(256);
  const twoSigmaSq = 2 * 20 * 20;
  for (let d = 0; d < 256; d += 1) {
    lut[d] = Math.exp(-(d * d) / twoSigmaSq);
  }
  return lut;
})();

function smoothTrap(val, edge0, core0, core1, edge1) {
  if (val <= edge0 || val >= edge1) return 0;
  if (val >= core0 && val <= core1) return 1;
  if (val < core0) {
    const t = (val - edge0) / (core0 - edge0);
    return t * t * (3 - 2 * t);
  }
  const t = (edge1 - val) / (edge1 - core1);
  return t * t * (3 - 2 * t);
}

function ensureSkinBeautyCache(buffer) {
  if (buffer._skinCache) return buffer._skinCache;

  const { width, height, sourceData } = buffer;
  const pixelCount = width * height;
  const rawMask = new Uint8Array(pixelCount);
  const luma = new Uint8Array(pixelCount);

  let skinPixelHits = 0;

  // 1) YCbCr + RGB 소프트 피부톤 확률 마스크 & 휘도 계산
  for (let i = 0, p = 0; p < pixelCount; i += 4, p += 1) {
    const r = sourceData[i];
    const g = sourceData[i + 1];
    const b = sourceData[i + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[p] = y < 0 ? 0 : y > 255 ? 255 : y | 0;

    // 빠른 비-피부 픽셀 조기 제외 (하늘·녹음·어두운 그림자)
    if (r < 45 || r < g - 8 || r < b + 4) continue;

    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    if (cb <= 77 || cb >= 132) continue;

    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    if (cr <= 131 || cr >= 178) continue;

    const wY = smoothTrap(y, 40, 72, 232, 250);
    if (wY <= 0) continue;

    const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
    const wChroma = smoothTrap(maxC - minC, 10, 22, 115, 145);
    if (wChroma <= 0) continue;

    const wCb = smoothTrap(cb, 77, 90, 122, 132);
    const wCr = smoothTrap(cr, 131, 138, 168, 178);
    const w = wCb * wCr * wY * wChroma;
    if (w > 0.01) {
      rawMask[p] = Math.round(w * 255);
      skinPixelHits += 1;
    }
  }

  // 피부 픽셀이 거의 없는 순수 풍경/야경 사진은 블러 스킵
  if (skinPixelHits < 12) {
    const emptyCache = {
      skinMask: rawMask,
      skinSmooth: sourceData,
      hasSkin: false,
    };
    buffer._skinCache = emptyCache;
    return emptyCache;
  }

  // 2) 마스크 경계 소프트 페더링 (분리형 1D 박스 블러 r=3 -> 경계선 이질감 제거)
  const maskTemp = new Uint8Array(pixelCount);
  const skinMask = new Uint8Array(pixelCount);
  const mr = 3;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let cnt = 0;
      const x0 = x - mr < 0 ? 0 : x - mr;
      const x1 = x + mr >= width ? width - 1 : x + mr;
      for (let kx = x0; kx <= x1; kx += 1) {
        sum += rawMask[row + kx];
        cnt += 1;
      }
      maskTemp[row + x] = (sum / cnt) | 0;
    }
  }

  for (let y = 0; y < height; y += 1) {
    const y0 = y - mr < 0 ? 0 : y - mr;
    const y1 = y + mr >= height ? height - 1 : y + mr;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let cnt = 0;
      for (let ky = y0; ky <= y1; ky += 1) {
        sum += maskTemp[ky * width + x];
        cnt += 1;
      }
      skinMask[row + x] = (sum / cnt) | 0;
    }
  }

  // 3) 경계 보존 피부결 스무딩 (Separable Edge-Preserving Surface Blur, 피부 영역만 선택 연산)
  const blurRadius = Math.max(3, Math.min(6, Math.round(Math.min(width, height) / 145)));
  const tempRgb = new Uint8ClampedArray(sourceData.length);
  const skinSmooth = new Uint8ClampedArray(sourceData.length);

  // 가로 패스
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const p = row + x;
      const idx = p << 2;
      if (skinMask[p] <= 4) {
        tempRgb[idx] = sourceData[idx];
        tempRgb[idx + 1] = sourceData[idx + 1];
        tempRgb[idx + 2] = sourceData[idx + 2];
        continue;
      }
      const centerL = luma[p];
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sw = 0;
      const x0 = x - blurRadius < 0 ? 0 : x - blurRadius;
      const x1 = x + blurRadius >= width ? width - 1 : x + blurRadius;
      for (let kx = x0; kx <= x1; kx += 1) {
        const np = row + kx;
        const diff = centerL > luma[np] ? centerL - luma[np] : luma[np] - centerL;
        const w = SKIN_RANGE_LUT[diff];
        const nIdx = np << 2;
        sr += sourceData[nIdx] * w;
        sg += sourceData[nIdx + 1] * w;
        sb += sourceData[nIdx + 2] * w;
        sw += w;
      }
      const invW = 1 / (sw || 1);
      tempRgb[idx] = sr * invW;
      tempRgb[idx + 1] = sg * invW;
      tempRgb[idx + 2] = sb * invW;
    }
  }

  // 세로 패스
  for (let y = 0; y < height; y += 1) {
    const y0 = y - blurRadius < 0 ? 0 : y - blurRadius;
    const y1 = y + blurRadius >= height ? height - 1 : y + blurRadius;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const p = row + x;
      const idx = p << 2;
      if (skinMask[p] <= 4) {
        skinSmooth[idx] = sourceData[idx];
        skinSmooth[idx + 1] = sourceData[idx + 1];
        skinSmooth[idx + 2] = sourceData[idx + 2];
        continue;
      }
      const centerL = luma[p];
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sw = 0;
      for (let ky = y0; ky <= y1; ky += 1) {
        const np = ky * width + x;
        const diff = centerL > luma[np] ? centerL - luma[np] : luma[np] - centerL;
        const w = SKIN_RANGE_LUT[diff];
        const nIdx = np << 2;
        sr += tempRgb[nIdx] * w;
        sg += tempRgb[nIdx + 1] * w;
        sb += tempRgb[nIdx + 2] * w;
        sw += w;
      }
      const invW = 1 / (sw || 1);
      skinSmooth[idx] = sr * invW;
      skinSmooth[idx + 1] = sg * invW;
      skinSmooth[idx + 2] = sb * invW;
    }
  }

  const cache = {
    skinMask,
    skinSmooth,
    hasSkin: true,
  };
  buffer._skinCache = cache;
  return cache;
}

/**
 * HTML5 Canvas에 실시간 색감 필터를 적용하여 렌더링
 * @param {HTMLCanvasElement} canvas
 * @param {object} buffer preparePreviewBufferFromFile 반환 객체
 * @param {object} params 9가지 조절 파라미터 (피부 보정 + 8종 필름 색감)
 * @param {boolean} showOriginal true면 필터 미적용 원본 표시
 */
export function renderFilteredToCanvas(canvas, buffer, params = DEFAULT_FILTER_PARAMS, showOriginal = false) {
  if (!canvas || !buffer || !buffer.sourceData) return;

  const { width, height, sourceData, grainNoise } = buffer;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  if (!ctx) return;

  if (!buffer._outputImageData || buffer._outputImageData.width !== width || buffer._outputImageData.height !== height) {
    buffer._outputImageData = ctx.createImageData(width, height);
  }

  const outImageData = buffer._outputImageData;
  const dst = outImageData.data;

  const skinGlow = Math.max(0, Math.min(100, Number(params.skinGlow) || 0));
  const brightness = Number(params.brightness) || 0;
  const contrast = Number(params.contrast) || 0;
  const saturation = Number(params.saturation) || 0;
  const temperature = Number(params.temperature) || 0;
  const tint = Number(params.tint) || 0;
  const fade = Math.max(0, Number(params.fade) || 0);
  const vignette = Math.max(0, Number(params.vignette) || 0);
  const grain = Math.max(0, Number(params.grain) || 0);

  const isIdentity =
    showOriginal ||
    (skinGlow === 0 &&
      brightness === 0 &&
      contrast === 0 &&
      saturation === 0 &&
      temperature === 0 &&
      tint === 0 &&
      fade === 0 &&
      vignette === 0 &&
      grain === 0);

  if (isIdentity) {
    dst.set(sourceData);
    ctx.putImageData(outImageData, 0, 0);
    return;
  }

  // 인물 피부 뽀샤시 보정 캐시 준비 (skinGlow > 0 일 때만 이미지당 1회 지연 생성)
  let skinMask = null;
  let skinSmooth = null;
  let hasSkinGlow = false;
  const skinStrength = skinGlow / 100;
  const inv255 = 1 / 255;

  if (skinGlow > 0) {
    const skinCache = ensureSkinBeautyCache(buffer);
    if (skinCache.hasSkin) {
      skinMask = skinCache.skinMask;
      skinSmooth = skinCache.skinSmooth;
      hasSkinGlow = true;
    }
  }

  // 루프 밖에서 계수 사전 계산 (60fps 고속 처리)
  const bOffset = (brightness / 100) * 85;

  const tempNorm = temperature / 100;
  const tempR = tempNorm * 36;
  const tempG = tempNorm * 10; // 따뜻한 톤이 분홍빛이 아닌 자연스러운 옐로우/앰버가 되도록 G 채널 미세 보정
  const tempB = -tempNorm * 34;

  const tintNorm = tint / 100;
  const tintR = tintNorm * 18;
  const tintG = -tintNorm * 26;
  const tintB = tintNorm * 18;

  const totalAddR = bOffset + tempR + tintR;
  const totalAddG = bOffset + tempG + tintG;
  const totalAddB = bOffset + tempB + tintB;

  const cNorm = contrast / 100;
  const contrastFactor = cNorm >= 0 ? 1 + cNorm * 1.15 : 1 + cNorm * 0.75;
  const hasContrast = contrast !== 0;

  const satFactor = 1 + saturation / 100;
  const hasSaturation = saturation !== 0;

  // Fade (블랙 리프트): 암부 최하단을 부드럽게 끌어올려 물 빠진 필름 톤 구현
  const fadeLift = (fade / 100) * 62;
  const fadeScale = (255 - fadeLift) / 255;
  const hasFade = fade > 0;

  // Grain: 중간톤·암부 중심의 자연스러운 아날로그 필름 그레인
  const grainAmp = (grain / 100) * 42;
  const hasGrain = grain > 0;

  const len = sourceData.length;

  for (let i = 0, pIdx = 0; i < len; i += 4, pIdx += 1) {
    let r = sourceData[i];
    let g = sourceData[i + 1];
    let b = sourceData[i + 2];

    // 0) 인물 피부 뽀얗게 보정 (원본 피부톤 기준으로 먼저 적용 후 필름 색감 파이프라인 진행)
    if (hasSkinGlow) {
      const maskVal = skinMask[pIdx];
      if (maskVal > 2) {
        const m = maskVal * inv255 * skinStrength;
        // 경계 보존 피부결 매끈하게 (눈·입술·머리카락 윤곽은 보존)
        const smoothMix = m * 0.72;
        const invMix = 1 - smoothMix;
        r = r * invMix + skinSmooth[i] * smoothMix;
        g = g * invMix + skinSmooth[i + 1] * smoothMix;
        b = b * invMix + skinSmooth[i + 2] * smoothMix;

        // 중간톤 중심 뽀얀 밝기 톤업 + 칙칙한 노란기 미세 정돈
        const skinLum = 0.299 * r + 0.587 * g + 0.114 * b;
        const midBell = 1 - Math.abs(skinLum * inv255 - 0.58) * 1.15;
        const toneCurve = midBell > 0.15 ? midBell : 0.15;
        const lift = m * 0.23 * toneCurve;
        r += (255 - r) * lift + m * 4.5 * toneCurve;
        g += (255 - g) * lift + m * 2.8 * toneCurve;
        b += (255 - b) * lift + m * 4.2 * toneCurve;
      }
    }

    r += totalAddR;
    g += totalAddG;
    b += totalAddB;

    if (hasContrast) {
      r = (r - 128) * contrastFactor + 128;
      g = (g - 128) * contrastFactor + 128;
      b = (b - 128) * contrastFactor + 128;
    }

    if (hasSaturation) {
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = lum + (r - lum) * satFactor;
      g = lum + (g - lum) * satFactor;
      b = lum + (b - lum) * satFactor;
    }

    if (hasFade) {
      r = fadeLift + r * fadeScale;
      g = fadeLift + g * fadeScale;
      b = fadeLift + b * fadeScale;
    }

    if (hasGrain) {
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const lumWeight = 1 - Math.abs(lum / 255 - 0.45) * 0.55;
      const delta = grainNoise[pIdx] * grainAmp * lumWeight;
      r += delta;
      g += delta;
      b += delta;
    }

    dst[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    dst[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    dst[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    dst[i + 3] = sourceData[i + 3];
  }

  ctx.putImageData(outImageData, 0, 0);

  // 비네팅 (Elliptical Radial Gradient - 가로/세로 어떤 비율에서도 대칭적으로 모서리·가장자리 어두워짐)
  if (vignette > 0) {
    const vNorm = vignette / 100;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const maxR = Math.hypot(cx, cy);
    const innerR = maxR * (0.58 - vNorm * 0.26); // 강도가 커질수록 부드럽게 안쪽으로 감싸짐
    const midAlpha = Math.min(0.45, vNorm * 0.26);
    const outerAlpha = Math.min(0.88, vNorm * 0.76);

    ctx.save();
    // 타원형 보정으로 세로/가로 사진 모두 네 변 끝쪽이 고르게 어두워지도록 처리
    const aspectY = height / width;
    ctx.translate(cx, cy);
    ctx.scale(1, aspectY);
    const rOuter = width * 0.74;
    const rInner = rOuter * Math.max(0.28, 0.62 - vNorm * 0.26);

    const grad = ctx.createRadialGradient(0, 0, rInner, 0, 0, rOuter);
    grad.addColorStop(0, 'rgba(18, 12, 6, 0)');
    grad.addColorStop(0.68, `rgba(18, 12, 6, ${midAlpha.toFixed(3)})`);
    grad.addColorStop(1, `rgba(12, 8, 4, ${outerAlpha.toFixed(3)})`);

    ctx.fillStyle = grad;
    ctx.fillRect(-cx, -cy / aspectY, width, height / aspectY);
    ctx.restore();
  }
}

// ==============================================================================
// 실서비스 폴라로이드용 정사각형 Canvas 필터 렌더링 + 인메모리 캐시
// - 원본 imageUrl은 그대로 보존(달력·썸네일 원형 크롭의 원본 밝은 컬러 100% 유지)
// - 폴라로이드 프레임 내부에서만 튜닝된 Canvas 필터 결과를 0ms 캐시로 렌더링
// ==============================================================================
const filteredPolaroidCache = new Map();
const MAX_FILTERED_CACHE_ITEMS = 40;

function makeFilteredCacheKey(src, params, size) {
  return `${size}|${params.skinGlow || 0},${params.brightness},${params.contrast},${params.saturation},${params.temperature},${params.tint},${params.fade},${params.vignette},${params.grain}|${src}`;
}

export function getCachedFilteredPolaroidUrl(src, params = getActivePolaroidFilterParams(), size = 720) {
  if (!src) return null;
  const key = makeFilteredCacheKey(src, params, size);
  return filteredPolaroidCache.get(key) || null;
}

function loadImageForCanvas(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err || new Error('이미지 로드 실패'));
    img.src = src;
  });
}

/**
 * 이미지 URL(Data URL 또는 Storage URL)을 1:1 정사각형 중앙 크롭 후
 * POLAROID_APPLIED_FILTER_PARAMS로 Canvas 픽셀 필터링한 Data URL 반환 (캐시 적용)
 */
export async function renderPolaroidFilteredDataUrl(
  src,
  params = getActivePolaroidFilterParams(),
  targetSize = 720
) {
  if (!src || typeof document === 'undefined') return src;

  const key = makeFilteredCacheKey(src, params, targetSize);
  const cached = filteredPolaroidCache.get(key);
  if (cached) return cached;

  try {
    const img = await loadImageForCanvas(src);
    const natW = img.naturalWidth || img.width || 1;
    const natH = img.naturalHeight || img.height || 1;

    // 1:1 정사각형 중앙 크롭 -> 비네팅이 폴라로이드 4변 끝쪽에 정확히 대칭 적용됨
    const cropSide = Math.min(natW, natH);
    const sx = Math.floor((natW - cropSide) / 2);
    const sy = Math.floor((natH - cropSide) / 2);
    const outSize = Math.min(targetSize, Math.max(320, cropSide));

    const canvas = document.createElement('canvas');
    canvas.width = outSize;
    canvas.height = outSize;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return src;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outSize, outSize);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, cropSide, cropSide, 0, 0, outSize, outSize);

    const imgData = ctx.getImageData(0, 0, outSize, outSize);
    const buffer = {
      width: outSize,
      height: outSize,
      sourceData: new Uint8ClampedArray(imgData.data),
      grainNoise: buildGrainBuffer(outSize * outSize),
      _outputImageData: imgData,
    };

    renderFilteredToCanvas(canvas, buffer, params, false);
    const filteredDataUrl = canvas.toDataURL('image/jpeg', 0.9);

    if (filteredPolaroidCache.size >= MAX_FILTERED_CACHE_ITEMS) {
      const oldestKey = filteredPolaroidCache.keys().next().value;
      if (oldestKey) filteredPolaroidCache.delete(oldestKey);
    }
    filteredPolaroidCache.set(key, filteredDataUrl);
    return filteredDataUrl;
  } catch (err) {
    console.warn('[PolaroidFilter] Canvas 필터 처리 폴백(원본 표시):', err?.message || err);
    return src;
  }
}
