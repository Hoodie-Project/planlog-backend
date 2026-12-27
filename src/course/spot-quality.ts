import { Zone } from '../common/gangwon.constants';
import { TourRawItem } from '../tour-api/tour-api.types';

/**
 * 코스에 넣을 만한 장소인지 판단하는 규칙.
 * TourAPI 의 관광지·문화시설·레포츠에는 사우나, 체육관, 안내센터, 캠핑장처럼
 * 여행 코스의 방문지로 어색한 시설이 섞여 있어 분류체계(lclsSystm3)와 이름으로 거른다.
 * 코드 이름은 TourAPI lclsSystmCode2 기준.
 */
const EXCLUDED_CATEGORY_PREFIXES = [
  'AC', // 숙박·캠핑
  'EX0501', // 온천/사우나/스파
  'EX0502', // 찜질방
  'EX0610', // 기타산업관광지
  'HS0201', // 탑·비석
  'HS0302', // 종교성지(기독교)
  'HS0304', // 기타 종교성지
  'LS', // 레저스포츠(아래 허용 목록만 예외)
  'VE0202', // 워터파크
  'VE0303', // 어린이공원
  'VE0304', // 근린공원
  'VE0601', // 공연장
  'VE0602', // 영화관
  'VE09', // 문화원·도서관·학교
  'VE10', // 스포츠경기장·수련시설
  'VE11', // 공항·휴게소 등 교통시설
  'VE1202', // 카지노
  'VE1203', // 기타문화시설
];
const ALLOWED_CATEGORY_PREFIXES = [
  'LS0102', // 자전거
  'LS0103', // 루지
  'LS0119', // 둘레길·레일바이크 등
  'LS0202', // 카약/카누
  'VE1102', // 기차역(폐역 등)
];
const EXCLUDED_TITLE =
  /사우나|찜질|한증막|체육|축구|야구|볼링|스쿼시|빙상장|경기장|하키|골프|안내센터|정보센터|여객터미널|복지관|노인회|휴게소|공항|캠핑|야영장|글램핑|카라반|펜션|리조트|프로샵|렌탈|수련원|영화관|시네마|묘역|신도비|협동조합|화장실|주차장|탐방안내소|비지터센터/;

export function isCourseSpot(raw: TourRawItem): boolean {
  if (EXCLUDED_TITLE.test(raw.title ?? '')) return false;
  const code = raw.lclsSystm3 ?? '';
  if (!code) return true;
  if (ALLOWED_CATEGORY_PREFIXES.some((p) => code.startsWith(p))) return true;
  return !EXCLUDED_CATEGORY_PREFIXES.some((p) => code.startsWith(p));
}

/**
 * 같은 장소가 여러 이름으로 등록된 경우를 찾기 위한 대표 이름.
 * 예: "팔봉산(홍천)"·"팔봉산관광지" → "팔봉산", "정동진"·"정동진해변" → "정동진"
 * 동명이소(대진항 고성/삼척)가 있으므로 반드시 거리와 함께 비교한다.
 */
export function spotBaseName(title: string): string {
  return title
    .replace(/[([].*?[)\]]/g, '')
    .replace(/\s+/g, '')
    .replace(/(국민관광지|관광지|유원지|해수욕장|해변)$/, '');
}

/** 식사로 넣을 만한 곳인지 — 카페·제과·간이음식은 제외 */
export function isMealPlace(raw: TourRawItem): boolean {
  if (/카페|커피|제과|베이커리|인절미|디저트|아이스크림/.test(raw.title ?? ''))
    return false;
  const code = raw.lclsSystm3 ?? '';
  return !code.startsWith('FD05') && !code.startsWith('FD03');
}

/** 감성존의 분위기를 직접 보여주는 분류 */
const ZONE_CATEGORY_PREFIXES: Record<Zone, string[]> = {
  // 항구, 해안절경, 해변, 등대, 유람선
  [Zone.SEA]: ['NA0207', 'NA0208', 'NA0209', 'VE0108', 'EX0701'],
  // 산, 숲, 국립공원, 휴양림, 목장, 둘레길
  [Zone.SNOW]: ['NA0101', 'NA0102', 'NA0401', 'NA0406', 'EX0302', 'VE0403'],
  // 폭포, 계곡, 강·호수·섬, 습지, 수목원, 다리, 댐
  [Zone.VALLEY]: [
    'NA0103',
    'NA0104',
    'NA0201',
    'NA0202',
    'NA0204',
    'NA0205',
    'NA0304',
    'NA0407',
    'VE0103',
    'VE0107',
  ],
  // 고택·유적·근대건축, 문화거리, 박물관·미술관, 서점
  [Zone.RETRO]: ['HS01', 'VE0401', 'VE0402', 'VE07', 'VE1201', 'EX0601'],
  // 폭포, 동굴, 기암괴석, 해안절경, 전망대, 다리, 지질공원
  [Zone.PHOTO]: [
    'NA0103',
    'NA0208',
    'NA0209',
    'NA0301',
    'NA0303',
    'NA0404',
    'VE0102',
    'VE0103',
  ],
};

export function matchesZoneMood(raw: TourRawItem, zone: Zone): boolean {
  const code = raw.lclsSystm3 ?? '';
  return (
    code !== '' && ZONE_CATEGORY_PREFIXES[zone].some((p) => code.startsWith(p))
  );
}

/** 연관 관광지 데이터에서 많이 이어지는 장소일수록 높은 인기도(0~1) */
export function buildPopularity(
  relatedMap: Map<string, string[]>,
  normalize: (name: string) => string,
): (title: string) => number {
  const counts = new Map<string, number>();
  const add = (name: string, n: number) => {
    if (name.length >= 2) counts.set(name, (counts.get(name) ?? 0) + n);
  };
  for (const [base, names] of relatedMap) {
    add(base, 1);
    for (const name of names) add(normalize(name), 1);
  }
  const max = Math.max(1, ...counts.values());
  const scale = (n: number) => Math.log1p(n) / Math.log1p(max);

  return (title: string) => {
    const key = normalize(title);
    const exact = counts.get(key);
    if (exact) return scale(exact);
    // "강릉 오죽헌·시립박물관" ↔ "오죽헌" 처럼 표기가 다른 경우
    let best = 0;
    for (const [name, n] of counts) {
      if (name.length >= 3 && key.includes(name) && n > best) best = n;
    }
    return best ? scale(best) * 0.8 : 0;
  };
}
