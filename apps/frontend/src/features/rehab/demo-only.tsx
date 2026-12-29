import { Alert } from "@/components/ui/alert";

/** STEP 06 신규 실제 기능 화면을 시연 모드에서 열었을 때 안내(가상 데이터로 흉내 내지 않음) */
export function RealModeOnly({ feature }: { feature: string }) {
  return (
    <Alert tone="demo" title={`${feature}은(는) 실제 로그인 모드에서 사용할 수 있습니다`}>
      시연 모드는 가상 화면만 제공합니다. 데모 계정으로 로그인하면 실제 PostgreSQL 데이터로 동작합니다.
    </Alert>
  );
}
