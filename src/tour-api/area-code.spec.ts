import { fillLegacyCodes, toLdongParams } from './area-code';

describe('TourAPI 지역 코드 변환', () => {
  it('강원 시군구 조회를 법정동 코드로 바꾼다', () => {
    const p = toLdongParams('areaBasedList2', {
      areaCode: '32',
      sigunguCode: '1',
      contentTypeId: '12',
    });
    expect(p).toMatchObject({
      lDongRegnCd: '51',
      lDongSignguCd: '150',
      contentTypeId: '12',
    });
    expect(p.areaCode).toBeUndefined();
    expect(p.sigunguCode).toBeUndefined();
  });

  it('지역 조회가 아닌 요청은 그대로 둔다', () => {
    const params = { contentId: '1' };
    expect(toLdongParams('detailCommon2', params)).toBe(params);
    const codes = { areaCode: '32' };
    expect(toLdongParams('areaCode2', codes)).toBe(codes);
  });

  it('응답에 비어 있는 시군구 코드를 채운다', () => {
    expect(
      fillLegacyCodes({
        sigungucode: '',
        lDongRegnCd: '51',
        lDongSignguCd: '830',
      }),
    ).toMatchObject({ areacode: '32', sigungucode: '7' });
    const seoul = { sigungucode: '', lDongRegnCd: '11', lDongSignguCd: '110' };
    expect(fillLegacyCodes(seoul)).toBe(seoul);
  });
});
