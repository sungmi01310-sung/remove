import { Alert } from "@/components/ui/alert";

/** 동의가 없어 서버가 측정값을 비워 보낸 경우. 결과가 없거나 측정하지 못한 것과 구분한다 */
export function ValuesHiddenNotice() {
  return (
    <Alert tone="info" title="환자 동의가 없어 측정값을 표시하지 않습니다">
      AI 처리와 좌표 저장에 모두 동의해야 볼 수 있습니다. 저장된 기록은 지워지지 않으며, 다시 동의하면 표시됩니다.
    </Alert>
  );
}
