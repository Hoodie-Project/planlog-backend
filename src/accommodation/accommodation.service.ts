import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { TourApiService } from '../tour-api/tour-api.service';
import { TourRawItem } from '../tour-api/tour-api.types';
import {
  ContentType,
  GANGWON_AREA_CODE,
  ZONE_META,
  inferZone,
} from '../common/gangwon.constants';
import { toPlaceDto } from '../common/dto/place.dto';
import { LatLng, haversineMeters, toLatLng } from '../common/geo';
import {
  AccommodationQueryDto,
  LocationAccommodationQueryDto,
  StayType,
} from './dto/accommodation-query.dto';
import { StayDto } from './dto/stay.dto';
import { StayIntroDto } from './dto/stay-intro.dto';
import { CampingDto, CampingService } from '../camping/camping.service';
import {
  CAMPING_STAY_PREFIX,
  campingToRawStay,
  sigunguCodeOf,
} from '../camping/camping-stay';
import { PetService } from '../pet/pet.service';
import { normalizeSpotName } from '../related/related.service';

const KOR_SERVICE = 'KorService2';
/** 시군구별 앵커(관광지 중심점) 계산용 표본 개수 */
const ANCHOR_SAMPLE_ROWS = 30;

/** searchStay2 응답의 숙박 분류 필드(있을 때 활용) */
interface StayRawItem extends TourRawItem {
  cat3?: string;
}

/** detailIntro2 raw 응답(숙박, contentTypeId=32) — 편의시설 플래그는 '1'=있음 */
interface StayIntroRawItem {
  checkintime?: string;
  checkouttime?: string;
  roomcount?: string;
  chkcooking?: string;
  parkinglodging?: string;
  infocenterlodging?: string;
  reservationurl?: string;
  subfacility?: string;
  barbecue?: string;
  beauty?: string;
  beverage?: string;
  bicycle?: string;
  campfire?: string;
  fitness?: string;
  karaoke?: string;
  publicbath?: string;
  publicpc?: string;
  sauna?: string;
  seminar?: string;
  sports?: string;
}

const AMENITY_LABELS: Record<string, string> = {
  barbecue: '바베큐',
  beauty: '뷰티시설',
  beverage: '식음료',
  bicycle: '자전거 대여',
  campfire: '캠프파이어',
  fitness: '헬스장',
  karaoke: '노래방',
  publicbath: '대중목욕탕',
  publicpc: '공용PC',
  sauna: '사우나',
  seminar: '세미나실',
  sports: '스포츠시설',
};

/** 존 단위 조회 시 시군구별로 받아올 숙소 수 */
const ZONE_STAY_ROWS = 300;
/** 좌표 조회 시 반경 안에서 받아올 숙소 수(유형 필터 전) */
const LOCATION_STAY_ROWS = 300;

@Injectable()
export class AccommodationService {
  private readonly logger = new Logger(AccommodationService.name);

  constructor(
    private readonly tourApi: TourApiService,
    private readonly camping: CampingService,
    private readonly pet: PetService,
  ) {}

  async findStays(query: AccommodationQueryDto): Promise<StayDto[]> {
    const sigunguCodes: (string | undefined)[] = query.zone
      ? ZONE_META[query.zone].sigunguCodes
      : [undefined];

    const [results, anchors, petIds, campings] = await Promise.all([
      Promise.all(
        // 목록이 가나다순이라 먼저 잘라내면 관광지와 가까운 숙소가 빠진다.
        // 존 조회는 전체를 받아 거리순 정렬·유형 필터 후 페이징한다.
        sigunguCodes.map((code) =>
          query.zone
            ? this.searchStay(code, ZONE_STAY_ROWS, 1)
            : this.searchStay(code, query.numOfRows, query.pageNo),
        ),
      ),
      query.zone
        ? this.computeSigunguAnchors(ZONE_META[query.zone].sigunguCodes)
        : Promise.resolve(new Map<string, LatLng>()),
      this.pet.getPetStayIds(),
      query.zone ? this.loadCampings() : Promise.resolve([]),
    ]);

    let stays: StayDto[] = this.dedupe(results.flat()).map((raw) => ({
      ...toPlaceDto(raw),
      zone: query.zone ?? inferZone(raw.title, raw.sigungucode),
      stayType: this.classify(raw),
      petAllowed: this.petAllowedOf(raw, petIds),
    }));
    if (query.zone) {
      const codes = new Set(sigunguCodes);
      const inZone = campings.filter((c) =>
        codes.has(sigunguCodeOf(c.sigungu)),
      );
      stays = this.mergeCampings(stays, inZone).map((st) => ({
        ...st,
        zone: query.zone,
      }));
    }

    if (anchors.size > 0) {
      stays = this.sortByZoneAnchor(stays, anchors);
    }

    if (query.type) {
      stays = stays.filter((s) => s.stayType === query.type);
    }
    stays = this.excludeIds(stays, query.excludeContentIds);
    if (!query.zone) return stays;

    const size = (query.numOfRows ?? 20) * sigunguCodes.length;
    const start = ((query.pageNo ?? 1) - 1) * size;
    return stays.slice(start, start + size);
  }

  /**
   * 시군구별 "실제 관광지 분포 중심점"을 구해 숙소 정렬 기준으로 쓴다.
   * 존이 여러 시군구(예: 레트로존=강릉+원주)에 걸치면 시군구별로 따로 앵커를
   * 잡아야 한다 — 전체 평균을 내면 두 도시 사이 허허벌판이 나와버리기 때문.
   * (예: 강릉은 동해바다존과 시군구코드를 공유해서, 안 나누면 강릉 숙소가
   * 항상 해변 쪽 인기 숙소 위주로만 상위에 뜨는 문제가 있었음)
   */
  private async computeSigunguAnchors(
    sigunguCodes: string[],
  ): Promise<Map<string, LatLng>> {
    const anchors = new Map<string, LatLng>();
    await Promise.all(
      sigunguCodes.map(async (code) => {
        try {
          const { items } = await this.tourApi.getList<TourRawItem>(
            KOR_SERVICE,
            'areaBasedList2',
            {
              areaCode: GANGWON_AREA_CODE,
              sigunguCode: code,
              contentTypeId: ContentType.TOURIST_SPOT,
              numOfRows: ANCHOR_SAMPLE_ROWS,
              pageNo: 1,
            },
          );
          const points = items
            .map((it) => toLatLng(it.mapx, it.mapy))
            .filter((p): p is LatLng => p !== null);
          if (points.length === 0) return;
          anchors.set(code, {
            lat: points.reduce((s, p) => s + p.lat, 0) / points.length,
            lng: points.reduce((s, p) => s + p.lng, 0) / points.length,
          });
        } catch {
          // 앵커 계산 실패해도 숙소 조회 자체는 막지 않음(정렬 없이 원본 순서 유지)
        }
      }),
    );
    return anchors;
  }

  /** 숙소를 "속한 시군구의 관광지 중심점"과 가까운 순으로 정렬(좌표/앵커 없으면 뒤로) */
  private sortByZoneAnchor(
    stays: StayDto[],
    anchors: Map<string, LatLng>,
  ): StayDto[] {
    return stays
      .map((s, idx) => {
        const anchor = s.sigunguCode ? anchors.get(s.sigunguCode) : undefined;
        const pos = toLatLng(s.mapX, s.mapY);
        const dist =
          anchor && pos
            ? haversineMeters(pos, anchor)
            : Number.POSITIVE_INFINITY;
        return { s, dist, idx };
      })
      .sort((a, b) => a.dist - b.dist || a.idx - b.idx)
      .map((w) => w.s);
  }

  /**
   * 좌표 근처 숙소(코스의 특정 지점 근처로 숙소를 "교체"할 때 사용).
   * TourAPI locationBasedList2 를 숙박(contentTypeId=32)로 조회 — 거리순(dist 포함).
   */
  async findStaysByLocation(
    query: LocationAccommodationQueryDto,
  ): Promise<StayDto[]> {
    const [{ items }, petIds, campings] = await Promise.all([
      this.tourApi.getList<StayRawItem>(KOR_SERVICE, 'locationBasedList2', {
        mapX: query.mapX,
        mapY: query.mapY,
        radius: query.radius,
        contentTypeId: ContentType.STAY,
        numOfRows: LOCATION_STAY_ROWS,
        arrange: 'E', // 거리순
      }),
      this.pet.getPetStayIds(),
      this.loadCampings(),
    ]);

    const stays: StayDto[] = items.map((raw) => ({
      ...toPlaceDto(raw),
      zone: inferZone(raw.title, raw.sigungucode),
      stayType: this.classify(raw),
      petAllowed: this.petAllowedOf(raw, petIds),
    }));

    const center = toLatLng(query.mapX, query.mapY);
    const radius = query.radius ?? 5000;
    const nearby = center
      ? campings.filter((c) => {
          const pos = toLatLng(c.mapX, c.mapY);
          return pos !== null && haversineMeters(center, pos) <= radius;
        })
      : [];
    let merged = this.mergeCampings(stays, nearby).map((s) => {
      const pos = toLatLng(s.mapX, s.mapY);
      if (s.dist || !center || !pos) return s;
      return { ...s, dist: String(haversineMeters(center, pos)) };
    });
    merged.sort((x, y) => Number(x.dist ?? 1e9) - Number(y.dist ?? 1e9));

    if (query.type) merged = merged.filter((s) => s.stayType === query.type);
    if (query.petOnly === 'true') merged = merged.filter((s) => s.petAllowed);
    return this.excludeIds(merged, query.excludeContentIds).slice(
      0,
      query.numOfRows ?? 20,
    );
  }

  /** 고캠핑 목록. 실패해도 숙박 조회는 계속한다 */
  private async loadCampings(): Promise<CampingDto[]> {
    try {
      return await this.camping.findAllInGangwon();
    } catch (e) {
      this.logger.warn(`고캠핑 조회 실패(폴백): ${(e as Error).message}`);
      return [];
    }
  }

  private toCampingStay(c: CampingDto): StayDto {
    const raw = campingToRawStay(c);
    return {
      ...toPlaceDto(raw),
      stayType: StayType.CAMPING,
      petAllowed: c.petAllowed,
    };
  }

  /** 숙박정보에 없는 캠핑장을 더하고, 양쪽에 다 있으면 반려동물 정보만 보완한다 */
  private mergeCampings(stays: StayDto[], campings: CampingDto[]): StayDto[] {
    const byName = new Map(
      campings.map((c) => [normalizeSpotName(c.name), c] as const),
    );
    const merged = stays.map((s) => {
      const name = normalizeSpotName(s.title);
      const camp = byName.get(name);
      if (!camp) return s;
      byName.delete(name);
      return { ...s, petAllowed: s.petAllowed ?? camp.petAllowed };
    });
    return [
      ...merged,
      ...[...byName.values()].map((c) => this.toCampingStay(c)),
    ];
  }

  /** 반려동물 동반여행 서비스에 등록됐거나 이름에 명시된 경우만 가능으로 본다 */
  private petAllowedOf(
    raw: StayRawItem,
    petIds: Set<string>,
  ): boolean | undefined {
    if (petIds.has(raw.contentid)) return true;
    return /애견|반려/.test(raw.title ?? '') ? true : undefined;
  }

  /** 숙소 상세 (공통정보 + 숙박 특화 이용정보: 체크인/아웃, 객실 수, 부대시설 등) */
  async findDetail(
    contentId: string,
  ): Promise<StayDto & { overview?: string; intro?: StayIntroDto }> {
    if (contentId.startsWith(CAMPING_STAY_PREFIX)) {
      const id = contentId.slice(CAMPING_STAY_PREFIX.length);
      const camp = (await this.loadCampings()).find((c) => c.contentId === id);
      if (!camp) throw new NotFoundException('캠핑장을 찾을 수 없습니다.');
      return {
        ...this.toCampingStay(camp),
        overview: camp.overview,
        intro: {
          infoCenter: camp.tel,
          reservationUrl: camp.reservationUrl,
          subFacility: camp.induty,
          amenities: camp.facilities ?? [],
        },
      };
    }

    // ⚠️ defaultYN/firstImageYN/addrinfoYN/mapinfoYN/overviewYN 파라미터는
    // TourAPI 쪽에서 INVALID_REQUEST_PARAMETER_ERROR 로 거부함(스펙 변경) — 주지 않으면
    // overview 포함 전체 필드가 기본으로 내려온다.
    const { items } = await this.tourApi.getList<
      StayRawItem & { overview?: string }
    >(KOR_SERVICE, 'detailCommon2', { contentId });
    const raw = items[0];
    if (!raw) {
      return {
        contentId,
        contentTypeId: '',
        title: '',
        stayType: StayType.VALUE,
        amenities: [],
      } as unknown as StayDto & { overview?: string; intro?: StayIntroDto };
    }

    const [intro, petIds] = await Promise.all([
      this.fetchIntro(contentId),
      this.pet.getPetStayIds(),
    ]);

    return {
      ...toPlaceDto(raw),
      zone: inferZone(raw.title, raw.sigungucode),
      stayType: this.classify(raw),
      petAllowed: this.petAllowedOf(raw, petIds),
      overview: raw.overview,
      intro,
    };
  }

  /** 숙박 상세 이용정보(detailIntro2) — 없거나 실패해도 기본 상세는 보여줘야 하므로 undefined 반환 */
  private async fetchIntro(
    contentId: string,
  ): Promise<StayIntroDto | undefined> {
    try {
      const { items } = await this.tourApi.getList<StayIntroRawItem>(
        KOR_SERVICE,
        'detailIntro2',
        { contentId, contentTypeId: ContentType.STAY },
      );
      const raw = items[0];
      if (!raw) return undefined;

      const amenities = Object.entries(AMENITY_LABELS)
        .filter(([key]) => raw[key as keyof StayIntroRawItem] === '1')
        .map(([, label]) => label);

      return {
        checkInTime: raw.checkintime || undefined,
        checkOutTime: raw.checkouttime || undefined,
        roomCount: raw.roomcount || undefined,
        cooking: raw.chkcooking || undefined,
        parking: raw.parkinglodging || undefined,
        infoCenter: raw.infocenterlodging || undefined,
        reservationUrl: raw.reservationurl || undefined,
        subFacility: raw.subfacility || undefined,
        amenities,
      };
    } catch {
      return undefined;
    }
  }

  /** excludeContentIds(쉼표 구분 문자열)에 해당하는 항목 제외 */
  private excludeIds(stays: StayDto[], excludeContentIds?: string): StayDto[] {
    if (!excludeContentIds) return stays;
    const excluded = new Set(
      excludeContentIds
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    );
    return stays.filter((s) => !excluded.has(s.contentId));
  }

  /**
   * 혼행 4유형 분류. 이름에 유형이 드러나면 이름을, 아니면 TourAPI 분류체계(lclsSystm3)를 따른다.
   * AC03 펜션·한옥·농어촌민박, AC05 캠핑, AC06 게스트하우스·유스호스텔, AC0201 콘도, VE0502 리조트
   */
  private classify(raw: StayRawItem): StayType {
    const t = raw.title ?? '';
    const code = raw.lclsSystm3 ?? '';
    if (/캠핑|글램핑|카라반/.test(t)) return StayType.CAMPING;
    if (/게스트하우스|호스텔|게하|GH/i.test(t)) return StayType.SOCIAL;
    if (/펜션|풀빌라|리조트|한옥/.test(t)) return StayType.HEALING;
    if (code.startsWith('AC05')) return StayType.CAMPING;
    if (code.startsWith('AC06')) return StayType.SOCIAL;
    if (/스테이/.test(t) || /^(AC03|AC0201|VE0502)/.test(code)) {
      return StayType.HEALING;
    }
    return StayType.VALUE;
  }

  private async searchStay(
    sigunguCode: string | undefined,
    numOfRows?: number,
    pageNo?: number,
  ): Promise<StayRawItem[]> {
    const { items } = await this.tourApi.getList<StayRawItem>(
      KOR_SERVICE,
      'searchStay2',
      {
        areaCode: GANGWON_AREA_CODE,
        sigunguCode,
        numOfRows,
        pageNo,
        arrange: 'O',
      },
    );
    return items;
  }

  private dedupe(items: StayRawItem[]): StayRawItem[] {
    const seen = new Set<string>();
    return items.filter((it) => {
      if (seen.has(it.contentid)) return false;
      seen.add(it.contentid);
      return true;
    });
  }
}
