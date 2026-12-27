import { Transport } from '../common/gangwon.constants';
import { legTransport } from '../common/geo';
import { CourseItemDto } from './dto/course.dto';

const PREFIX = '출발지에서 첫 장소까지는 멀어서';

/** 첫 장소까지 대중교통으로 계산했을 때의 안내 문장(해당 없으면 undefined) */
export function firstLegReason(
  first: CourseItemDto | undefined,
  transport: Transport,
): string | undefined {
  if (!first || legTransport(first.distanceFromPrev, transport) === transport) {
    return undefined;
  }
  return `${PREFIX} 대중교통 약 ${first.travelMinutesFromPrev}분으로 계산했어요.`;
}

/** 첫 장소가 바뀌면 저장된 추천 이유의 이동 시간도 맞춘다 */
export function refreshFirstLegReason(
  reasons: string[] | undefined,
  first: CourseItemDto | undefined,
  transport: Transport,
): string[] | undefined {
  const next = firstLegReason(first, transport);
  return reasons?.flatMap((reason) =>
    reason.startsWith(PREFIX) ? (next ? [next] : []) : [reason],
  );
}
