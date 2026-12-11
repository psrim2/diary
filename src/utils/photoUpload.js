/**
 * 일기 첨부 사진(최대 1장) 클라이언트 리사이즈 & 압축 유틸리티
 * - iPhone/Android 고해상도 사진(3~10MB)을 Retina 선명도를 유지하면서
 *   Firestore(1MB 제한) 및 LocalStorage에 안전하게 저장 가능한 크기(~80~200KB)로 최적화합니다.
 * - createImageBitmap 지원 브라우저(iOS Safari 15+, Chrome 등)에서는 EXIF 회전 방향을 자동 보정합니다.
 */

const DEFAULT_MAX_DIMENSION = 1080;
const FALLBACK_MAX_DIMENSION = 820;
const MAX_DATA_URL_CHARS = 260000; // 약 195KB 바이너리 (Firestore 1MB 문서 제한 대비 매우 안전)

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(
        (blob) => resolve(blob || null),
        mimeType,
        quality
      );
    } catch {
      resolve(null);
    }
  });
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(objectUrl);
      reject(err || new Error('이미지를 불러올 수 없습니다.'));
    };
    img.src = objectUrl;
  });
}

/**
 * 사진 파일을 캔버스 기반으로 리사이즈 + JPEG 압축하여 { dataUrl, blob, width, height } 반환
 * @param {File} file
 * @returns {Promise<{ dataUrl: string, blob: Blob|null, width: number, height: number }>}
 */
export async function compressDiaryPhoto(file) {
  if (!file) {
    throw new Error('선택된 사진 파일이 없습니다.');
  }

  let source = null;
  let naturalW = 0;
  let naturalH = 0;
  let shouldCloseBitmap = false;

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      source = bitmap;
      naturalW = bitmap.width;
      naturalH = bitmap.height;
      shouldCloseBitmap = true;
    } catch {
      // 일부 브라우저/포맷 미지원 시 Image 요소로 자동 폴백
    }
  }

  if (!source) {
    const img = await loadImageElement(file);
    source = img;
    naturalW = img.naturalWidth || img.width || 1;
    naturalH = img.naturalHeight || img.height || 1;
  }

  const renderAtScale = async (maxDim, qualitySteps) => {
    const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
    const targetW = Math.max(1, Math.round(naturalW * scale));
    const targetH = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('브라우저 캔버스 컨텍스트를 초기화할 수 없습니다.');
    }

    // PNG 투명 배경이 검은색으로 변하지 않도록 흰색 배경 채움
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, targetW, targetH);

    let bestDataUrl = '';
    let bestQuality = qualitySteps[qualitySteps.length - 1];

    for (const q of qualitySteps) {
      const candidate = canvas.toDataURL('image/jpeg', q);
      bestDataUrl = candidate;
      bestQuality = q;
      if (candidate.length <= MAX_DATA_URL_CHARS) {
        break;
      }
    }

    const blob = await canvasToBlob(canvas, 'image/jpeg', bestQuality);
    return {
      dataUrl: bestDataUrl,
      blob,
      width: targetW,
      height: targetH,
    };
  };

  try {
    let result = await renderAtScale(DEFAULT_MAX_DIMENSION, [0.84, 0.74, 0.64]);
    if (result.dataUrl.length > MAX_DATA_URL_CHARS) {
      result = await renderAtScale(FALLBACK_MAX_DIMENSION, [0.68, 0.56, 0.46]);
    }
    return result;
  } finally {
    if (shouldCloseBitmap && source && typeof source.close === 'function') {
      try {
        source.close();
      } catch {}
    }
  }
}
