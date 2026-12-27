import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PlaceDto } from '../../common/dto/place.dto';
import { StayType } from './accommodation-query.dto';

/** 숙소 응답 — 공통 장소 정보 + 혼행 적합 유형 */
export class StayDto extends PlaceDto {
  @ApiProperty({
    description:
      '혼행 적합도 4유형 — VALUE(가성비) / SOCIAL(교류형·게스트하우스) / HEALING(감성힐링·펜션) / CAMPING(캠핑·글램핑)',
    enum: StayType,
    example: StayType.HEALING,
  })
  stayType: StayType;

  @ApiPropertyOptional({
    description:
      '반려동물 동반 가능 여부. 공사 데이터로 확인된 경우에만 true/false, 정보가 없으면 생략',
  })
  declare petAllowed?: boolean;
}
