"""관리자 화면용 평가 요약. 값은 모두 결과 파일에서 경로로 읽는다(여기에 수치를 적지 않는다).

  python -m evaluation.summary           # app/assets/evaluation_summary.json 생성
  python -m evaluation.summary --check   # 지금 결과 파일과 다르면 실패(CI)

같은 이름의 결과가 여러 개면 가장 나중 실행을 쓴다. baseline은 같은 데이터로 잰 비교 기준이다.
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass

from evaluation.common.env import AI_ROOT
from evaluation.common.result import RESULTS, load_results

OUT = AI_ROOT / "app" / "assets" / "evaluation_summary.json"


@dataclass(frozen=True)
class Row:
    area: str
    label: str
    run: str  # "engine/name"
    path: str  # 결과 JSON 안 경로("/"로 나눈다)
    better: str  # HIGHER | LOWER
    unit: str = ""
    baseline_run: str | None = None
    baseline_path: str | None = None
    baseline_label: str | None = None
    count: str | None = None  # 지표의 표본 수가 실행 전체와 다를 때 그 경로


SEL = "classification/test-dscnn-COORDS_ANGLES_VELOCITY-s42"
V1 = "classification/test-baseline-v0.1.0"
OLD = "이전 모델 v0.1.0"
SOAP = "soap/test-{}-qwen3-4b-instruct-q4km"
RUNTIME = "performance/classifier-runtime"
ROWS = [
    Row("자세 좌표", "어깨 기울기 오차(알려진 회전각 대비)", "pose/photo-variants-full",
        "metrics/shoulderTiltVsKnownRotationDeg/mae", "LOWER", "°",
        "pose/photo-variants-lite", "metrics/shoulderTiltVsKnownRotationDeg/mae", "LITE 모델",
        "metrics/shoulderTiltVsKnownRotationDeg/n"),
    Row("자세 좌표", "이미지 1장 처리 시간(중앙값)", "pose/photo-variants-full", "latency/medianMs", "LOWER", "ms",
        "pose/photo-variants-lite", "latency/medianMs", "LITE 모델"),
    Row("반복 횟수", "반복 검출 F1(Savitzky-Golay)", "motion/repetition-smoothing-test", "metrics/SAVITZKY_GOLAY/f1",
        "HIGHER", "", "motion/repetition-smoothing-test", "metrics/NONE/f1", "평활 없음"),
    Row("보행", "발 접지·이지 검출 F1(허용 오차 50ms)", "gait/events-fresh", "metrics/D_FULL/tol50/events/f1", "HIGHER"),
    Row("보행", "발 접지·이지 검출 F1(허용 오차 100ms)", "gait/events-fresh", "metrics/D_FULL/tol100/events/f1", "HIGHER"),
    Row("운동 분류", "Macro F1", SEL, "metrics/macroF1", "HIGHER", "", V1, "metrics/macroF1", OLD),
    Row("운동 분류", "보정 오차(ECE)", SEL, "metrics/ece", "LOWER", "", V1, "metrics/ece", OLD),
    Row("운동 분류", "ONNX 추론 1건(p95)", RUNTIME, "metrics/ORT_FP32/batch1/p95Ms", "LOWER", "ms",
        RUNTIME, "metrics/PYTORCH_FP32/batch1/p95Ms", "PyTorch"),
    Row("운동 분류", "ONNX 추가 메모리", RUNTIME, "metrics/ORT_FP32/rssIncreaseMiB", "LOWER", "MiB",
        RUNTIME, "metrics/PYTORCH_FP32/rssIncreaseMiB", "PyTorch"),
    Row("음성 인식", "글자 오류율(CER, 띄어쓰기 제외)", "speech/fleurs-test-whisper-small-default",
        "metrics/cerNoSpace/microRate", "LOWER", "", "speech/fleurs-test-whisper-base-default",
        "metrics/cerNoSpace/microRate", "Whisper base"),
    Row("음성 인식", "단어 오류율(WER)", "speech/fleurs-test-whisper-small-default", "metrics/wer/microRate", "LOWER", "",
        "speech/fleurs-test-whisper-base-default", "metrics/wer/microRate", "Whisper base"),
    Row("치료 일지", "사실 추출 strict F1(독립 시험)", SOAP.format("EF"), "metrics/strict/f1", "HIGHER", "",
        SOAP.format("A"), "metrics/strict/f1", "이전 방식"),
    Row("치료 일지", "지시·다음 일정을 찾은 비율", SOAP.format("EF"), "metrics/planRecall", "HIGHER", "",
        SOAP.format("A"), "metrics/planRecall", "이전 방식"),
    Row("문서 검색", "Recall@1", "rag/retrieval-test-hybrid-rrf-rerank", "metrics/recall@1", "HIGHER", "",
        "rag/retrieval-test-dense-only", "metrics/recall@1", "벡터 검색만"),
    Row("문서 검색", "Recall@3", "rag/retrieval-test-hybrid-rrf-rerank", "metrics/recall@3", "HIGHER", "",
        "rag/retrieval-test-dense-only", "metrics/recall@3", "벡터 검색만"),
    Row("코파일럿", "요청 의도 정확도", "agent/planning-hybrid-test", "metrics/intent/accuracy", "HIGHER", "",
        "agent/planning-rule-test", "metrics/intent/accuracy", "규칙만"),
    Row("코파일럿", "작업 성공률(고정 절차)", "agent/structure-c-current_code-test", "metrics/taskSuccess", "HIGHER", "",
        "agent/structure-a-step17_recorded-test", "metrics/taskSuccess", "단일 LLM"),
    Row("실시간 분석", "100개 연결 응답 시간(p95)", "websocket/levels-100", "latency/ackRtt/p95Ms", "LOWER", "ms"),
    Row("실시간 분석", "100개 연결 오류율", "websocket/levels-100", "metrics/errorRate", "LOWER"),
]  # fmt: skip

# 실행하지 못한 평가. 수치 대신 이유를 적는다.
NOT_RUN = [
    {"area": "자세 좌표", "label": "실제 웹캠 촬영 정확도", "reason": "동의한 성인 참여자의 촬영 자료가 없습니다."},
    {"area": "운동 분류", "label": "실제 사람 동작 분류", "reason": "사용을 허락받은 실제 동작 자료가 없습니다."},
    {"area": "음성 인식", "label": "실제 상담 음성", "reason": "낭독 음성(FLEURS)으로만 평가했습니다."},
    {"area": "전체", "label": "재활 전문가 평가", "reason": "참여한 전문가가 없습니다."},
]


def dig(r: dict, path: str) -> float:
    v: object = r
    for k in path.split("/"):
        v = v[k]  # type: ignore[index]
    if not isinstance(v, (int, float)) or isinstance(v, bool):
        raise TypeError(f"{r['runId']}: {path} is not a number")
    return v


def build() -> dict:
    latest = {f"{r['engine']}/{r['name']}": r for r in load_results(RESULTS) if r["status"] == "COMPLETED"}
    items = []
    for w in ROWS:
        r = latest[w.run]
        ds = r["dataset"] or {}
        item = {
            "area": w.area,
            "label": w.label,
            "value": round(dig(r, w.path), 4),
            "unit": w.unit,
            "betterIs": w.better,
            "baseline": None,
            "sampleCount": dig(r, w.count) if w.count else r["sampleCount"],
            "dataset": ds.get("datasetId"),
            "split": ds.get("split"),
            "dataType": ds.get("dataType"),
            "modelVersion": r["modelVersion"],
            "runId": r["runId"],
            "measuredAt": r["startedAt"],
        }
        if w.baseline_run and w.baseline_path:
            b = latest[w.baseline_run]
            item["baseline"] = {
                "label": w.baseline_label,
                "value": round(dig(b, w.baseline_path), 4),
                "runId": b["runId"],
            }
        items.append(item)
    return {"schemaVersion": "1", "items": items, "notRun": NOT_RUN}


def render() -> str:
    return json.dumps(build(), ensure_ascii=False, indent=1, allow_nan=False) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    text = render()
    if ap.parse_args().check:
        ok = OUT.exists() and OUT.read_text(encoding="utf-8") == text
        print("summary up to date" if ok else "summary is stale: run python -m evaluation.summary")
        return 0 if ok else 1
    OUT.write_text(text, encoding="utf-8", newline="\n")
    print(OUT.name, len(ROWS))
    return 0


if __name__ == "__main__":
    sys.exit(main())
