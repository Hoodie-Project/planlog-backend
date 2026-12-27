import { TourRawItem } from './tour-api.types';

/**
 * TourAPI 지역 코드 체계 변환.
 *
 * TourAPI 가 지역 구분을 기존 areaCode/sigunguCode 에서 법정동 코드
 * (lDongRegnCd/lDongSignguCd)로 옮기면서, 대부분의 콘텐츠가 기존 코드 없이 내려온다.
 * 2026-12-28 실측(강원 관광지): areaCode=32 → 25건, lDongRegnCd=51 → 1,331건.
 *
 * 도메인 코드(감성존 등)는 기존 시군구 코드를 식별자로 계속 쓰고,
 * 요청 파라미터와 응답 아이템만 이 파일에서 변환한다.
 */
const GANGWON_LEGACY_AREA = '32';
const GANGWON_LDONG_REGION = '51';

/** 기존 시군구 코드 → 법정동 시군구 코드 */
const LEGACY_TO_LDONG: Record<string, string> = {
  '1': '150', // 강릉
  '2': '820', // 고성
  '3': '170', // 동해
  '4': '230', // 삼척
  '5': '210', // 속초
  '6': '800', // 양구
  '7': '830', // 양양
  '8': '750', // 영월
  '9': '130', // 원주
  '10': '810', // 인제
  '11': '770', // 정선
  '12': '780', // 철원
  '13': '110', // 춘천
  '14': '190', // 태백
  '15': '760', // 평창
  '16': '720', // 홍천
  '17': '790', // 화천
  '18': '730', // 횡성
};
const LDONG_TO_LEGACY = Object.fromEntries(
  Object.entries(LEGACY_TO_LDONG).map(([legacy, ldong]) => [ldong, legacy]),
);

/** 법정동 코드 파라미터를 받는 오퍼레이션 */
const LDONG_OPERATIONS = new Set([
  'areaBasedList2',
  'searchStay2',
  'searchFestival2',
]);

type Params = Record<string, string | number | undefined | null>;

/** 강원 지역 조회 파라미터를 법정동 코드로 바꾼다(그 외 요청은 그대로). */
export function toLdongParams(operation: string, params: Params): Params {
  if (
    !LDONG_OPERATIONS.has(operation) ||
    String(params.areaCode) !== GANGWON_LEGACY_AREA
  ) {
    return params;
  }
  const { sigunguCode } = params;
  const ldong = sigunguCode ? LEGACY_TO_LDONG[String(sigunguCode)] : undefined;
  if (sigunguCode && !ldong) return params;
  return {
    ...params,
    areaCode: undefined,
    sigunguCode: undefined,
    lDongRegnCd: GANGWON_LDONG_REGION,
    lDongSignguCd: ldong,
  };
}

/** 강원 아이템의 비어 있는 areacode/sigungucode 를 법정동 코드로 채운다. */
export function fillLegacyCodes<T>(item: T): T {
  const raw = item as Partial<TourRawItem>;
  if (raw.sigungucode || raw.lDongRegnCd !== GANGWON_LDONG_REGION) return item;
  const legacy = LDONG_TO_LEGACY[raw.lDongSignguCd ?? ''];
  if (!legacy) return item;
  return { ...item, areacode: GANGWON_LEGACY_AREA, sigungucode: legacy };
}
