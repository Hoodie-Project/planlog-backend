import { Transport } from '../common/gangwon.constants';
import { CourseItemDto } from './dto/course.dto';
import { firstLegReason, refreshFirstLegReason } from './first-leg-reason';

const item = (distanceFromPrev: number, travelMinutesFromPrev: number) =>
  ({ distanceFromPrev, travelMinutesFromPrev }) as CourseItemDto;

describe('firstLegReason', () => {
  it('걸어갈 거리면 문장이 없다', () => {
    expect(firstLegReason(item(1000, 15), Transport.WALK)).toBeUndefined();
  });

  it('첫 장소가 바뀌면 시간을 바꾸고, 가까워지면 문장을 뺀다', () => {
    const far = firstLegReason(item(10000, 20), Transport.WALK)!;
    expect(
      refreshFirstLegReason(['a', far], item(15000, 30), Transport.WALK),
    ).toEqual(['a', far.replace('20분', '30분')]);
    expect(
      refreshFirstLegReason(['a', far], item(500, 8), Transport.WALK),
    ).toEqual(['a']);
  });
});
