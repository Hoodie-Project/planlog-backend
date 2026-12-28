import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fillLegacyCodes, toLdongParams } from './area-code';
import { TourApiList, TourApiResponse } from './tour-api.types';

type QueryValue = string | number | undefined | null;

interface CacheEntry {
  expiresAt: number;
  /** 이 시각까지는 TourAPI 장애 시 대체 응답으로 쓸 수 있다 */
  staleUntil: number;
  data: unknown;
}

/** 다시 시도하면 풀릴 수 있는 일시 오류(초당 호출 제한·게이트웨이 오류·네트워크) */
class RetryableTourApiError extends Error {}

/** 오퍼레이션별 일일 호출 한도(1,000회) 초과. 다시 시도해도 풀리지 않는다 */
class DailyLimitTourApiError extends Error {}

/** 초당 호출 제한(서비스별 50회)에 여유를 두고 호출 간격을 벌린다 */
const MIN_CALL_INTERVAL_MS = 30;
const RETRY_DELAYS_MS = [400, 1000, 2000];
/** 지역 목록은 고유 요청이 52개라 30분 캐시로는 하루 1,000회를 넘을 수 있다(2시간이면 최대 624회) */
const REGION_LIST_OPERATION = 'areaBasedList2';
const REGION_LIST_TTL_MS = 1000 * 60 * 60 * 2;
const MAX_CACHE_ENTRIES = 3000;
/** 일일 한도를 넘긴 오퍼레이션은 이 시간 동안 호출하지 않는다(한도는 자정 무렵 풀린다) */
const DAILY_LIMIT_PAUSE_MS = 1000 * 60 * 10;
/** 재시작해도 응답 캐시가 남도록 임시 파일에 저장하는 간격 */
const CACHE_SAVE_DELAY_MS = 1000 * 60 * 5;
const BUSY_MESSAGE =
  '관광 정보 서버가 잠시 혼잡해요. 잠시 후 다시 시도해 주세요.';

/**
 * 한국관광공사 TourAPI 호출을 담당하는 단일 진입점.
 * - serviceKey 주입(Encoding 키를 추가 인코딩 없이 그대로 사용)
 * - MobileOS/MobileApp/_type 등 공통 파라미터 자동 부여
 * - TTL 캐시(개발계정 일일 트래픽 보호) + 같은 요청 동시 호출 합치기
 * - 캐시는 임시 파일에도 저장해 재시작 직후 호출이 몰리지 않게 한다(인증키는 저장하지 않음)
 * - 일일 한도를 넘기면 재시도 없이 직전 응답을 쓴다
 * - 초당 호출 제한 대응: 호출 간격 조절, 일시 오류 재시도, 장애 시 직전 응답(최대 24시간)으로 대체
 * - 응답 헤더 resultCode 검증 및 items 정규화(빈 문자열/단일객체 → 배열)
 *
 * 도메인 모듈은 이 서비스만 통해 외부를 호출한다. (원본 관광데이터는 DB에 적재하지 않음)
 */
@Injectable()
export class TourApiService {
  private readonly logger = new Logger(TourApiService.name);
  private readonly serviceKey: string;
  private readonly baseUrl: string;
  private readonly appName: string;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly cacheTtlMs = 1000 * 60 * 30; // 30분
  private readonly staleTtlMs = 1000 * 60 * 60 * 24; // 24시간
  private readonly inFlight = new Map<string, Promise<unknown>>();
  /** 서비스별 다음 호출 가능 시각 */
  private readonly nextSlot = new Map<string, number>();
  /** 일일 한도를 넘긴 오퍼레이션별 호출 재개 시각 */
  private readonly pausedUntil = new Map<string, number>();
  private readonly cacheFile: string;
  private saveTimer?: NodeJS.Timeout;

  constructor(private readonly config: ConfigService) {
    this.serviceKey = this.config.get<string>('TOUR_API_KEY') ?? '';
    this.baseUrl =
      this.config.get<string>('TOUR_API_BASE_URL') ??
      'https://apis.data.go.kr/B551011';
    this.appName = this.config.get<string>('TOUR_API_APP_NAME') ?? 'PLANLOG';
    this.cacheFile =
      this.config.get<string>('TOUR_CACHE_FILE') ?? 'tmp/tour-cache.json';
    this.loadCache();

    if (!this.serviceKey || this.serviceKey.startsWith('여기에')) {
      this.logger.warn(
        'TOUR_API_KEY 가 설정되지 않았습니다. .env 의 TOUR_API_KEY 에 발급키를 넣어주세요.',
      );
    }
  }

  /**
   * TourAPI 호출 후 정규화된 목록을 반환한다.
   * @param service  서비스 경로 (예: 'KorService2', 'GoCamping')
   * @param operation 오퍼레이션 (예: 'areaBasedList2', 'basedList')
   * @param params   오퍼레이션별 파라미터
   */
  async getList<T>(
    service: string,
    operation: string,
    params: Record<string, QueryValue> = {},
  ): Promise<TourApiList<T>> {
    const body = await this.request<T>(
      service,
      operation,
      toLdongParams(operation, params),
    );
    return {
      items: this.normalizeItems<T>(body).map(fillLegacyCodes),
      pageNo: Number(body.response.body.pageNo ?? 1),
      numOfRows: Number(body.response.body.numOfRows ?? 0),
      totalCount: Number(body.response.body.totalCount ?? 0),
    };
  }

  private async request<T>(
    service: string,
    operation: string,
    params: Record<string, QueryValue>,
  ): Promise<TourApiResponse<T>> {
    const url = this.buildUrl(service, operation, params);
    // 캐시 키에는 인증키와 서버 주소를 넣지 않는다(파일로 저장되므로)
    const cacheKey = url
      .replace(`serviceKey=${this.serviceKey}&`, '')
      .replace(`${this.baseUrl}/`, '');

    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data as TourApiResponse<T>;
    }

    const pending = this.inFlight.get(cacheKey);
    if (pending) return pending as Promise<TourApiResponse<T>>;

    const task = this.fetchWithRetry<T>(service, operation, url)
      .then((data) => {
        this.remember(
          cacheKey,
          data,
          operation === REGION_LIST_OPERATION
            ? REGION_LIST_TTL_MS
            : this.cacheTtlMs,
        );
        return data;
      })
      .catch((e: unknown) => {
        if (cached && cached.staleUntil > Date.now()) {
          this.logger.warn(
            `TourAPI 장애로 직전 응답 사용: ${service}/${operation}`,
          );
          return cached.data as TourApiResponse<T>;
        }
        throw e;
      })
      .finally(() => this.inFlight.delete(cacheKey));
    this.inFlight.set(cacheKey, task);
    return task;
  }

  private remember(key: string, data: unknown, ttlMs: number): void {
    const now = Date.now();
    this.cache.delete(key);
    this.cache.set(key, {
      data,
      expiresAt: now + ttlMs,
      staleUntil: now + this.staleTtlMs,
    });
    if (this.cache.size > MAX_CACHE_ENTRIES) {
      const [oldest] = this.cache.keys();
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.scheduleSave();
  }

  private loadCache(): void {
    if (!this.cacheFile) return;
    try {
      const entries = JSON.parse(readFileSync(this.cacheFile, 'utf8')) as [
        string,
        CacheEntry,
      ][];
      const now = Date.now();
      for (const [key, entry] of entries) {
        if (entry.staleUntil > now) this.cache.set(key, entry);
      }
      this.logger.log(`TourAPI 캐시 ${this.cache.size}건을 불러왔습니다.`);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger.warn(`TourAPI 캐시 파일을 읽지 못했습니다: ${String(e)}`);
      }
    }
  }

  private scheduleSave(): void {
    if (!this.cacheFile || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      this.saveCache();
    }, CACHE_SAVE_DELAY_MS);
    this.saveTimer.unref();
  }

  private saveCache(): void {
    try {
      mkdirSync(dirname(this.cacheFile), { recursive: true });
      const temp = `${this.cacheFile}.tmp`;
      writeFileSync(temp, JSON.stringify([...this.cache]));
      renameSync(temp, this.cacheFile);
    } catch (e) {
      this.logger.warn(`TourAPI 캐시를 저장하지 못했습니다: ${String(e)}`);
    }
  }

  private async fetchWithRetry<T>(
    service: string,
    operation: string,
    url: string,
  ): Promise<TourApiResponse<T>> {
    const target = `${service}/${operation}`;
    if ((this.pausedUntil.get(target) ?? 0) > Date.now()) {
      throw new ServiceUnavailableException(BUSY_MESSAGE);
    }
    for (let attempt = 0; ; attempt++) {
      await this.waitForSlot(service);
      try {
        return await this.fetchOnce<T>(operation, url);
      } catch (e) {
        if (e instanceof DailyLimitTourApiError) {
          this.pausedUntil.set(target, Date.now() + DAILY_LIMIT_PAUSE_MS);
          this.logger.error(`TourAPI 일일 한도 초과: ${target}`);
          throw new ServiceUnavailableException(BUSY_MESSAGE);
        }
        if (!(e instanceof RetryableTourApiError)) throw e;
        const delay = RETRY_DELAYS_MS[attempt];
        if (delay === undefined) {
          this.logger.error(`TourAPI 실패: ${operation} (${e.message})`);
          throw new ServiceUnavailableException(BUSY_MESSAGE);
        }
        // 동시에 실패한 요청들이 같은 순간에 다시 몰리지 않게 흩는다
        await this.sleep(delay + Math.random() * delay * 0.5);
      }
    }
  }

  private async waitForSlot(service: string): Promise<void> {
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot.get(service) ?? 0);
    this.nextSlot.set(service, slot + MIN_CALL_INTERVAL_MS);
    if (slot > now) await this.sleep(slot - now);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async fetchOnce<T>(
    operation: string,
    url: string,
  ): Promise<TourApiResponse<T>> {
    let res: Response;
    let text: string;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      text = await res.text();
    } catch (e) {
      throw new RetryableTourApiError((e as Error).message);
    }

    if (text.includes('일일 서비스 요청제한')) {
      throw new DailyLimitTourApiError();
    }
    if (res.status === 429 || res.status >= 500) {
      throw new RetryableTourApiError(`HTTP ${res.status}`);
    }
    if (!res.ok) {
      throw new ServiceUnavailableException(
        `관광 정보 서버 오류 (HTTP ${res.status})`,
      );
    }

    let json: TourApiResponse<T>;
    try {
      json = JSON.parse(text) as TourApiResponse<T>;
    } catch {
      // 키 오류 등은 XML(OpenApiServiceResponse)로 내려오는 경우가 많다.
      this.logger.error(
        `TourAPI 응답 파싱 실패(${operation}): ${text.slice(0, 200)}`,
      );
      throw new ServiceUnavailableException(
        '관광 정보 응답을 해석하지 못했습니다. (인증키/파라미터 확인)',
      );
    }

    const resultCode = json.response?.header?.resultCode;
    if (resultCode !== '0000') {
      const msg = json.response?.header?.resultMsg ?? 'UNKNOWN';
      this.logger.error(
        `TourAPI 결과코드 ${resultCode}: ${msg} (${operation})`,
      );
      throw new ServiceUnavailableException(`관광 정보 조회 실패: ${msg}`);
    }

    return json;
  }

  private buildUrl(
    service: string,
    operation: string,
    params: Record<string, QueryValue>,
  ): string {
    const sp = new URLSearchParams();
    sp.set('MobileOS', 'ETC');
    sp.set('MobileApp', this.appName);
    sp.set('_type', 'json');
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null || v === '') continue;
      sp.set(k, String(v));
    }
    // serviceKey(Encoding 키)는 이미 URL 인코딩되어 있어 추가 인코딩 없이 직접 연결한다.
    return `${this.baseUrl}/${service}/${operation}?serviceKey=${this.serviceKey}&${sp.toString()}`;
  }

  /** items 가 ''(빈) / 단일 객체 / 배열 중 무엇이든 배열로 정규화 */
  private normalizeItems<T>(body: TourApiResponse<T>): T[] {
    const items = body.response?.body?.items;
    if (!items || typeof items === 'string') return [];
    const item = items.item;
    if (!item) return [];
    return Array.isArray(item) ? item : [item];
  }
}
