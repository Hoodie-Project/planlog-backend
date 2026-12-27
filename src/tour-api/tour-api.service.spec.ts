import { ConfigService } from '@nestjs/config';
import { TourApiService } from './tour-api.service';

const ok = (title: string) =>
  new Response(
    JSON.stringify({
      response: {
        header: { resultCode: '0000', resultMsg: 'OK' },
        body: { items: { item: [{ title }] }, totalCount: 1 },
      },
    }),
  );
const limited = () => new Response('limit', { status: 429 });

describe('TourApiService 호출 안정성', () => {
  let service: TourApiService;
  let fetchMock: jest.SpyInstance;
  const call = () => service.getList<{ title: string }>('GoCamping', 'list');

  beforeEach(() => {
    service = new TourApiService(new ConfigService({ TOUR_API_KEY: 'k' }));
    jest
      .spyOn(service as unknown as { sleep: () => Promise<void> }, 'sleep')
      .mockResolvedValue(undefined);
    jest.spyOn(service['logger'], 'warn').mockImplementation();
    jest.spyOn(service['logger'], 'error').mockImplementation();
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => jest.restoreAllMocks());

  it('429 는 재시도한다', async () => {
    fetchMock.mockResolvedValueOnce(limited()).mockResolvedValueOnce(ok('A'));
    expect((await call()).items[0].title).toBe('A');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('같은 요청이 동시에 오면 한 번만 호출한다', async () => {
    fetchMock.mockResolvedValue(ok('A'));
    await Promise.all([call(), call(), call()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('캐시가 만료된 뒤 장애가 나면 직전 응답을 쓴다', async () => {
    fetchMock.mockResolvedValueOnce(ok('A'));
    await call();
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 1000 * 60 * 31);
    fetchMock.mockImplementation(() => Promise.resolve(limited()));
    expect((await call()).items[0].title).toBe('A');
  });

  it('대체할 응답이 없으면 오류를 던진다', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(limited()));
    await expect(call()).rejects.toThrow('혼잡');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
