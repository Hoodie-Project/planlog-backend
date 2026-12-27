import { Injectable } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBooleanString,
  IsEnum,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { Zone, ZONE_META } from '../common/gangwon.constants';
import { TourApiService } from '../tour-api/tour-api.service';

const GOCAMPING_SERVICE = 'GoCamping';

/** GoCamping basedList 원본 아이템(필요 필드 위주) */
interface GoCampingRawItem {
  contentId: string;
  facltNm: string; // 야영장명
  lineIntro?: string; // 한줄소개
  addr1?: string;
  doNm?: string; // 도
  sigunguNm?: string; // 시군구
  induty?: string; // 업종(일반야영장/자동차야영장/글램핑/카라반)
  mapX?: string;
  mapY?: string;
  tel?: string;
  firstImageUrl?: string;
  animalCmgCl?: string; // 반려동물 출입 (가능/가능(소형견)/불가능)
  intro?: string; // 소개
  featureNm?: string; // 특징
  sbrsCl?: string; // 부대시설(쉼표 구분)
  resveUrl?: string;
  homepage?: string;
  manageSttus?: string; // 운영상태 (운영/휴장)
}

export class CampingQueryDto {
  @ApiPropertyOptional({
    description: '감성존 (해당 존의 시군 캠핑장만)',
    enum: Zone,
  })
  @IsOptional()
  @IsEnum(Zone)
  zone?: Zone;

  @ApiPropertyOptional({
    description: '반려동물 동반 가능 캠핑장만',
    default: false,
  })
  @IsOptional()
  @IsBooleanString()
  petOnly?: string;

  @ApiPropertyOptional({ description: '페이지당 개수', default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  numOfRows?: number = 20;

  @ApiPropertyOptional({ description: '페이지 번호', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageNo?: number = 1;
}

export class CampingDto {
  @ApiProperty({ example: '101234' }) contentId: string;
  @ApiProperty({ example: '대관령 글램핑' }) name: string;
  @ApiPropertyOptional() intro?: string;
  @ApiPropertyOptional() address?: string;
  @ApiPropertyOptional({ description: '시군구' }) sigungu?: string;
  @ApiPropertyOptional({ description: '업종(글램핑/카라반 등)' })
  induty?: string;
  @ApiPropertyOptional() mapX?: string;
  @ApiPropertyOptional() mapY?: string;
  @ApiPropertyOptional() tel?: string;
  @ApiPropertyOptional() image?: string;
  @ApiProperty({ description: '반려동물 동반 가능 여부' }) petAllowed: boolean;
  @ApiPropertyOptional({ description: '소개글' }) overview?: string;
  @ApiPropertyOptional({ type: [String], description: '부대시설' })
  facilities?: string[];
  @ApiPropertyOptional({ description: '예약 또는 홈페이지 URL' })
  reservationUrl?: string;
}

@Injectable()
export class CampingService {
  constructor(private readonly tourApi: TourApiService) {}

  /** 강원도 고캠핑 캠핑장 조회 (GoCamping basedList → 강원 필터) */
  async findCampings(query: CampingQueryDto): Promise<CampingDto[]> {
    const petOnly = query.petOnly === 'true';
    let campings = await this.findAllInGangwon();

    if (petOnly) {
      campings = campings.filter((c) => c.petAllowed);
    }

    if (query.zone) {
      const { cities } = ZONE_META[query.zone];
      campings = campings.filter((c) =>
        cities.some((city) => c.sigungu?.startsWith(city)),
      );
    }
    // 사진이 있는 캠핑장을 먼저
    campings.sort((a, b) => Number(!!b.image) - Number(!!a.image));

    // 간단 페이징
    const start = ((query.pageNo ?? 1) - 1) * (query.numOfRows ?? 20);
    return campings.slice(start, start + (query.numOfRows ?? 20));
  }

  /** 운영 중인 강원 캠핑장 전체 */
  async findAllInGangwon(): Promise<CampingDto[]> {
    // basedList 는 지역 파라미터가 없어 넉넉히 받아 강원도만 필터링한다.
    const { items } = await this.tourApi.getList<GoCampingRawItem>(
      GOCAMPING_SERVICE,
      'basedList',
      { numOfRows: 4000, pageNo: 1 },
    );
    return (
      items
        .filter((c) => (c.doNm ?? '').includes('강원'))
        .filter((c) => !c.manageSttus || c.manageSttus === '운영')
        // 특정 기관·지역민 전용 시설은 여행자가 이용할 수 없다
        .filter((c) => !/수련원|수련관|연수원/.test(c.facltNm ?? ''))
        .map((c) => this.toDto(c))
    );
  }

  private toDto(c: GoCampingRawItem): CampingDto {
    const pet = (c.animalCmgCl ?? '').trim();
    return {
      contentId: c.contentId,
      name: c.facltNm,
      intro: c.lineIntro || undefined,
      address: c.addr1 || undefined,
      sigungu: c.sigunguNm || undefined,
      induty: c.induty || undefined,
      mapX: c.mapX || undefined,
      mapY: c.mapY || undefined,
      tel: c.tel || undefined,
      image: c.firstImageUrl || undefined,
      petAllowed: pet !== '' && pet !== '불가능',
      overview: c.intro || c.lineIntro || c.featureNm || undefined,
      facilities: (c.sbrsCl ?? '')
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
      reservationUrl: c.resveUrl || c.homepage || undefined,
    };
  }
}
