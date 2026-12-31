import { ApiPropertyOptional } from '@nestjs/swagger';
import { ANALYTICS_BUCKETS, ANALYTICS_PERIODS, type AnalyticsBucket, type AnalyticsPeriodKey, MEASUREMENT_SOURCES, type MeasurementSource } from '@remove/shared-types';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { IsDateOnly } from '../common/validation/decorators.js';

const METRIC = /^[A-Z][A-Z0-9_]{1,63}$/;

export class AnalyticsPeriodQuery {
  @ApiPropertyOptional({ enum: ANALYTICS_PERIODS, description: '기관 시간대의 달력 날짜 기준. 최근 7일은 오늘을 포함한 7일이다.' })
  @IsOptional()
  @IsIn(ANALYTICS_PERIODS)
  period?: AnalyticsPeriodKey;

  @ApiPropertyOptional({ example: '2027-01-01', description: 'period=CUSTOM일 때 첫날(포함)' })
  @IsOptional()
  @IsDateOnly()
  from?: string;

  @ApiPropertyOptional({ example: '2027-01-31', description: 'period=CUSTOM일 때 마지막 날(포함). 오늘보다 늦을 수 없다.' })
  @IsOptional()
  @IsDateOnly()
  to?: string;
}
export class AnalyticsMeasurementQuery extends AnalyticsPeriodQuery {
  @ApiPropertyOptional({ description: 'true면 검토 전 결과도 표시한다(각 점에 상태를 붙인다). 기본은 검토 완료만.' })
  @IsOptional()
  @Transform(({ obj, key }: { obj: Record<string, unknown>; key: string }) => (obj[key] === 'true' ? true : obj[key] === 'false' ? false : obj[key]))
  @IsBoolean()
  includeUnreviewed?: boolean;
}
export class AnalyticsMetricQuery extends AnalyticsMeasurementQuery {
  @ApiPropertyOptional({ enum: ANALYTICS_BUCKETS, description: '생략하면 기간 길이에 맞춘다' })
  @IsOptional()
  @IsIn(ANALYTICS_BUCKETS)
  bucket?: AnalyticsBucket;
}
export class AnalyticsCompareQuery extends AnalyticsPeriodQuery {
  @Matches(METRIC)
  metricId!: string;
}
export class AnalyticsTimelineQuery extends AnalyticsPeriodQuery {
  @ApiPropertyOptional({ description: '앞 응답의 nextCursor' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
export class MyMetricsQuery extends AnalyticsPeriodQuery {
  @IsIn(MEASUREMENT_SOURCES)
  source!: MeasurementSource;
}
