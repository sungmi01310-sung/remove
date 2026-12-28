"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Recharts는 용량이 크므로 차트가 필요한 화면에서만 별도 청크로 불러온다(초기 번들 최소화).
 * SSR은 유지하고(레이아웃 높이는 ChartFrame이 고정), 로딩 중에는 같은 크기의 Skeleton을 보여 준다.
 */
const loading = () => <Skeleton className="h-full w-full" label="그래프 불러오는 중" />;

export const LazyLineChart = dynamic(() => import("./line-chart").then((m) => m.LineChart), { loading });
export const LazyBarChart = dynamic(() => import("./bar-chart").then((m) => m.BarChart), { loading });
export const LazyDonutChart = dynamic(() => import("./donut-chart").then((m) => m.DonutChart), { loading });
export const LazyComparisonChart = dynamic(() => import("./comparison-chart").then((m) => m.ComparisonChart), { loading });
export const LazyTimeSeriesChart = dynamic(() => import("./time-series-chart").then((m) => m.TimeSeriesChart), { loading });
