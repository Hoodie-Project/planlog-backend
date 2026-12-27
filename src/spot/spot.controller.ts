import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExcludeEndpoint,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { SpotService } from './spot.service';
import {
  LocationSpotQueryDto,
  ReplacementQueryDto,
  ZoneSpotQueryDto,
} from './dto/spot-query.dto';
import { SpotIntroDto } from './dto/spot-intro.dto';
import { PlaceDto } from '../common/dto/place.dto';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { User } from '../../generated/prisma/client.js';

export class SpotDetailDto extends PlaceDto {
  @ApiProperty({ description: '장소 개요(설명)' })
  overview?: string;

  @ApiProperty({
    type: SpotIntroDto,
    description: '이용정보(이용시간/주차/쉬는날 등)',
  })
  intro?: SpotIntroDto;

  @ApiProperty({
    description: '로그인 시에만 포함 — 이 장소를 이미 방문(스탬프)했는지',
  })
  stamped?: boolean;

  @ApiProperty({
    nullable: true,
    description: '로그인 시에만 포함 — 방문(스탬프) 일시, 없으면 null',
  })
  visitedAt?: Date | null;
}

@ApiTags('관광지 (Spot)')
@Controller('spots')
export class SpotController {
  constructor(private readonly spotService: SpotService) {}

  @Get()
  @ApiOperation({
    summary: '감성존 기반 관광지 조회',
    description: [
      '강원도 지역기반 관광정보(KorService2 areaBasedList2).',
      '',
      '**입력**',
      '- `zone`: 감성존(SEA 동해바다 / SNOW 설원산악 / VALLEY 계곡자연 / RETRO 레트로문화 / PHOTO 절경포토). 생략 시 강원 전체',
      '- `contentTypeId`: 12 관광지 / 14 문화시설 / 28 레포츠 등 (기본 12)',
      '- `numOfRows`(1~50, 기본 12), `pageNo`(기본 1)',
      '- `excludeContentIds`(선택, 쉼표구분): 코스에 이미 들어있는 장소를 교체 후보에서 제외',
      '',
      '**출력**: PlaceDto 배열 (contentId, 명칭, 주소, 좌표, 대표이미지, 추정 감성존)',
      '',
      '**🔧 가공**: TourAPI 원본 필드 → PlaceDto 정규화(addr1+addr2 결합, 대표이미지 선택) + 관광지명 키워드로 **감성존 자동 분류**(inferZone) + 존 조회 시 시군구 병렬 호출·중복 제거',
    ].join('\n'),
  })
  @ApiOkResponse({ type: [PlaceDto] })
  findByZone(@Query() query: ZoneSpotQueryDto) {
    return this.spotService.findByZone(query);
  }

  @Get('location')
  @ApiOperation({
    summary: '위치기반 관광지 조회 (뚜벅이 동선)',
    description: [
      '좌표 반경 내 관광지(KorService2 locationBasedList2). KTX 역 좌표 + 반경으로 도보권 스팟을 찾거나, 코스의 특정 장소/점심을 근처 후보로 "교체"할 때 씁니다.',
      '',
      '**입력**',
      '- `mapX`(경도, 필수), `mapY`(위도, 필수)',
      '- `radius`: 반경(m, 100~20000, 기본 2000)',
      '- `contentTypeId`(선택 — 39=음식점으로 주면 점심 교체용), `numOfRows`(기본 12)',
      '- `excludeContentIds`(선택, 쉼표구분): 이미 코스에 들어있는 장소 제외(교체하려는 장소 자신도 포함해서 보내면 됨)',
      '',
      '**출력**: PlaceDto 배열 (기준 좌표로부터의 거리 `dist`(m) 포함)',
    ].join('\n'),
  })
  @ApiOkResponse({ type: [PlaceDto] })
  findByLocation(@Query() query: LocationSpotQueryDto) {
    return this.spotService.findByLocation(query);
  }

  @Get('replacements')
  @ApiOperation({
    summary: '코스 장소 교체 후보 ("이 장소 바꾸기")',
    description: [
      '바꾸려는 장소 주변에서 코스에 넣을 만한 관광지·식당을 가까운 순으로 최대 12곳 제공합니다.',
      '',
      '**🔧 가공**: locationBasedList2(관광지·문화시설·레포츠 또는 음식점) → 같은 감성존 시군구만 → 코스 생성과 같은 품질 기준으로 제외 → 이름만 다른 같은 장소 합치기.',
      '`style=PET` 이면 반려동물 동반여행 서비스에서 확인된 곳을 앞에 둡니다(`petAllowed: true`).',
      '',
      '고른 후보는 `PATCH /saved-courses/{id}/items` 로 반영합니다.',
    ].join('\n'),
  })
  @ApiOkResponse({ type: [PlaceDto] })
  findReplacements(@Query() query: ReplacementQueryDto) {
    return this.spotService.findReplacements(query);
  }

  @Get('area-codes')
  @ApiExcludeEndpoint() // 내부 디버그용 — 프론트 미사용, 문서에서 숨김
  findAreaCodes() {
    return this.spotService.findAreaCodes();
  }

  @Get(':contentId')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: '관광지 상세 조회',
    description: [
      'detailCommon2(공통정보) + detailIntro2(이용정보)를 합쳐서 반환합니다. 코스/목록에서 받은 `contentId`로 상세를 가져올 때 씁니다.',
      '숙소(contentTypeId=32) 상세는 필드 구성이 달라 `GET /accommodations/{contentId}`를 따로 씁니다.',
      '',
      '**로그인 필요 없음.** 단, 유효한 JWT를 보내면(`Authorization: Bearer`) 응답에 `stamped`/`visitedAt`(이 장소를 이미 방문했는지)이 추가로 포함됩니다.',
    ].join('\n'),
  })
  @ApiParam({
    name: 'contentId',
    description: 'TourAPI 콘텐츠 ID',
    example: '126508',
  })
  @ApiOkResponse({ type: SpotDetailDto })
  findDetail(
    @Param('contentId') contentId: string,
    @CurrentUser() user: User | null,
  ) {
    return this.spotService.findDetail(contentId, user?.id);
  }

  @Get(':contentId/images')
  @ApiOperation({
    summary: '관광지 이미지 목록',
    description: 'detailImage2 — 원본 이미지 URL 배열 (감성 인증 카드 소스).',
  })
  @ApiParam({
    name: 'contentId',
    description: 'TourAPI 콘텐츠 ID',
    example: '126508',
  })
  @ApiOkResponse({ type: [String], description: '이미지 URL 문자열 배열' })
  findImages(@Param('contentId') contentId: string) {
    return this.spotService.findImages(contentId);
  }
}
