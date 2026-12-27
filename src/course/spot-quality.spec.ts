import { Zone } from '../common/gangwon.constants';
import { normalizeSpotName } from '../related/related.service';
import { TourRawItem } from '../tour-api/tour-api.types';
import {
  buildPopularity,
  isCourseSpot,
  isMealPlace,
  matchesZoneMood,
  spotBaseName,
} from './spot-quality';

const spot = (title: string, lclsSystm3 = ''): TourRawItem => ({
  contentid: '1',
  contenttypeid: '12',
  title,
  lclsSystm3,
});

describe('코스 장소 품질 규칙', () => {
  it.each([
    ['기린사우나', 'EX050100'],
    ['강릉실내체육관', 'VE100100'],
    ['주문진 관광안내센터', 'VE120300'],
    ['강릉경포카라반파크', 'AC050300'],
    ['강릉스쿼시장', 'LS011900'],
    ['강문해변화장실', 'VE010100'],
  ])('%s 은(는) 코스에서 제외한다', (title, code) => {
    expect(isCourseSpot(spot(title, code))).toBe(false);
  });

  it.each([
    ['안목해변', 'NA020900'],
    ['강릉 선교장', 'HS010400'],
    ['강촌레일파크(김유정레일바이크)', 'LS011900'],
    ['분류 없는 장소', ''],
  ])('%s 은(는) 코스에 넣을 수 있다', (title, code) => {
    expect(isCourseSpot(spot(title, code))).toBe(true);
  });

  it.each([
    ['팔봉산(홍천)', '팔봉산관광지'],
    ['정동진', '정동진해변'],
    ['하조대', '하조대해수욕장'],
    ['황장목 숲길', '황장목숲길'],
  ])('%s 와(과) %s 는 대표 이름이 같다', (a, b) => {
    expect(spotBaseName(a)).toBe(spotBaseName(b));
  });

  it('카페는 식사 장소로 쓰지 않는다', () => {
    expect(isMealPlace(spot('커피집', 'FD050100'))).toBe(false);
    expect(isMealPlace(spot('막국수', 'FD010100'))).toBe(true);
  });

  it('해변은 바다존, 고택은 레트로존 분위기로 본다', () => {
    expect(matchesZoneMood(spot('안목해변', 'NA020900'), Zone.SEA)).toBe(true);
    expect(matchesZoneMood(spot('선교장', 'HS010400'), Zone.SEA)).toBe(false);
    expect(matchesZoneMood(spot('선교장', 'HS010400'), Zone.RETRO)).toBe(true);
  });

  it('자주 연결되는 장소의 인기도가 높고, 표기가 달라도 매칭한다', () => {
    const popularity = buildPopularity(
      new Map([
        ['경포해변', ['오죽헌', '안목해변']],
        ['안목해변', ['오죽헌']],
      ]),
      normalizeSpotName,
    );
    expect(popularity('오죽헌')).toBe(1);
    expect(popularity('강릉 오죽헌·시립박물관')).toBeGreaterThan(0);
    expect(popularity('경포해변')).toBeLessThan(popularity('오죽헌'));
    expect(popularity('모르는 곳')).toBe(0);
  });
});
