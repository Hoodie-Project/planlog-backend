import { ZONE_META } from '../common/gangwon.constants';
import { TourRawItem } from '../tour-api/tour-api.types';
import { CampingDto } from './camping.service';

/** 고캠핑 contentId 는 TourAPI 와 번호 체계가 달라 숙소로 다룰 때 접두어로 구분한다 */
export const CAMPING_STAY_PREFIX = 'camp-';

/** "강릉시" 같은 시군구명 → 기존 시군구 코드(감성존에 속한 곳만) */
export function sigunguCodeOf(sigungu?: string): string | undefined {
  if (!sigungu) return undefined;
  for (const { cities, sigunguCodes } of Object.values(ZONE_META)) {
    const idx = cities.findIndex((city) => sigungu.startsWith(city));
    if (idx >= 0) return sigunguCodes[idx];
  }
  return undefined;
}

/** 고캠핑 캠핑장을 숙박 원본 아이템과 같은 형태로 변환 */
export function campingToRawStay(c: CampingDto): TourRawItem {
  return {
    contentid: `${CAMPING_STAY_PREFIX}${c.contentId}`,
    contenttypeid: '32',
    title: c.name,
    addr1: c.address,
    sigungucode: sigunguCodeOf(c.sigungu),
    mapx: c.mapX,
    mapy: c.mapY,
    firstimage: c.image,
    tel: c.tel,
  };
}
