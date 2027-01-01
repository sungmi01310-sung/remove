"""registry.json을 만든다. 표본 수·체크섬은 파일에서 다시 계산하고 설명만 여기에 적는다.

  python -m evaluation.datasets.build_registry          # 만들기
  python -m evaluation.datasets.build_registry --check   # 대조만(CI)
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from evaluation.common.datasets import REGISTRY, load_registry, sha256_normalized, validate
from evaluation.common.env import AI_ROOT

PROJECT = {
    "license": "이 저장소(합성 자료)",
    "usagePermission": "개발·평가 사용 가능. 실제 사람의 자료가 없다.",
    "publicationPermission": "가능",
}


def _j(rel: str) -> dict | list:
    return json.loads((AI_ROOT / rel).read_text(encoding="utf-8"))


def _sums(*rels: str) -> dict[str, str]:
    return {r: sha256_normalized(AI_ROOT / r) for r in rels}


def _motion(version: str, unknown: str, created: str) -> dict:
    m = _j(f"datasets/manifests/{version}.json")
    return {
        "datasetId": "synthetic-motion",
        "version": version,
        "dataType": "SYNTHETIC",
        "engines": ["classification"],
        "source": f"골격 운동 생성기 {m['generator']['version']}, seed {m['generator']['seed']}",
        **PROJECT,
        "collectionPurpose": "운동 분류 모델 학습과 비교",
        "sampleCount": m["sampleCount"],
        "participantCount": m["participantCount"],
        "labelDefinition": "운동 3종, 정지, 기타 동작 + 미지원 동작(Unknown)",
        "annotationMethod": "생성 조건이 곧 정답(사람이 라벨링하지 않음)",
        "splitDefinition": f"가상 참여자 단위 Train/Validation/Test. {unknown}",
        "localOnly": False,
        "fileChecksums": _sums(f"datasets/manifests/{version}.json", f"datasets/splits/{version}-split.json"),
        "createdAt": created,
        "limitations": ["실제 사람이 아니다. 이 점수로 실제 사람 성능을 말할 수 없다."],
    }


def _soap(version: str, file: str, purpose: str, created: str) -> dict:
    cases = _j(f"evaluation/therapy_note/{file}")["cases"]
    splits = sorted({c["split"] for c in cases})
    return {
        "datasetId": "therapy-note-ko",
        "version": version,
        "dataType": "SYNTHETIC",
        "engines": ["soap"],
        "source": "직접 쓴 가상 상담 대화",
        **PROJECT,
        "collectionPurpose": purpose,
        "sampleCount": len(cases),
        "participantCount": None,
        "labelDefinition": "사실 범주, 섹션, 좌우, 부정, 근거 문장, 넣으면 안 되는 내용",
        "annotationMethod": "모델 실행 전에 작성자가 직접 정답을 적음. 재활 전문가 검토는 받지 않음",
        "splitDefinition": ", ".join(f"{s} {sum(c['split'] == s for c in cases)}건" for s in splits),
        "localOnly": False,
        "fileChecksums": _sums(f"evaluation/therapy_note/{file}"),
        "createdAt": created,
        "limitations": ["작성자 한 명의 정답이라 평가자 간 일치도가 없다.", "실제 상담이 아니다."],
    }


def build() -> dict:
    stt = _j("evaluation/stt/dataset.manifest.json")
    ds = [
        {
            "datasetId": "fleurs-ko",
            "version": "70bb2e84b976",
            "dataType": "PUBLIC_LICENSED",
            "engines": ["speech"],
            "source": "https://huggingface.co/datasets/google/fleurs (ko_kr, revision 70bb2e84b976b7e960aa89f1c648e09c59f894dd)",
            "license": "CC BY 4.0",
            "usagePermission": "출처를 밝히면 사용 가능. 이 프로젝트는 평가에만 쓰고 학습에는 쓰지 않는다.",
            "publicationPermission": "출처를 밝히면 점수와 문장을 공개할 수 있다. 음성 파일은 저장소에 넣지 않는다.",
            "collectionPurpose": "실제 사람의 한국어 음성으로 Whisper 오류율 확인",
            "sampleCount": 608,
            "participantCount": None,
            "labelDefinition": "배포 자료의 정규화 전사",
            "annotationMethod": "배포 기관이 만든 전사. 모델 출력이 아니다.",
            "splitDefinition": "dev 226건(설정 선택), test 382건(마지막에 한 번). train은 받지 않았다.",
            "localOnly": True,
            "fileChecksums": {
                f"datasets/local/fleurs-ko/{k}": v
                for k, v in {
                    "dev.tar.gz": "496edcb5323e75b4a2830f5b5623684a0baf86d3728101853fd4fe503372157c",
                    "dev.tsv": "6b236de107c6a1672233f6d710d26adfdb55570a3e6e35aca9dc4ff2be01cea4",
                    "test.tar.gz": "3489e529f2aad18d3357b746c5f955941d258b79dc60d8a102d5bced2a223184",
                    "test.tsv": "cf2f7c8765f6203e3c46ef620d5e936d3f331b6e8865455557777dd1347517f5",
                }.items()
            },
            "createdAt": "2027-01-01",
            "limitations": ["일반 문장 낭독이다. 상담, 대화체, 재활 용어가 아니다.", "화자 수를 확인하지 못했다."],
        },
        {
            "datasetId": "remove-stt-ko-tts",
            "version": "v1",
            "dataType": "TTS_GENERATED",
            "engines": ["speech"],
            "source": "Windows 내장 음성 합성(Microsoft Heami)",
            **PROJECT,
            "collectionPurpose": "무음, 잡음, 좌우, 부정, 숫자 조건별 회귀 확인",
            "sampleCount": len(stt["samples"]),
            "participantCount": 1,
            "labelDefinition": "합성기에 넣은 문장",
            "annotationMethod": "입력 문장 그대로",
            "splitDefinition": "dev 11, test 28",
            "localOnly": False,
            "fileChecksums": _sums("evaluation/stt/dataset.manifest.json"),
            "createdAt": "2026-12-30",
            "limitations": ["목소리가 하나뿐인 합성 음성이다."],
        },
        _motion("syn-v0.1.0", "미지원 동작은 Test에만 있다.", "2026-12-30"),
        _soap("v1", "dataset_v1.json", "치료 일지 초안 추출 평가", "2026-12-31"),
        _soap("v2-instruction", "dataset_v2_instruction.json", "지시를 수행 기록으로 쓰는 오류 확인", "2026-12-31"),
        _soap("v3-body-part", "dataset_v3_body_part.json", "신체 부위 처리 실험", "2026-12-31"),
        {
            "datasetId": "pose-static-images",
            "version": "v1",
            "dataType": "MANUAL_FIXTURE",
            "engines": ["pose", "posture"],
            "source": "MediaPipe 공식 시험용 사진을 FULL 모델로 추론한 좌표",
            "license": "Apache-2.0(MediaPipe 시험 자료)",
            "usagePermission": "시험 사용 가능. 사진은 저장소에 넣지 않는다.",
            "publicationPermission": "좌표만 공개",
            "collectionPurpose": "실제 사람 사진에서 좌표 추론이 동작하는지 확인",
            "sampleCount": 1,
            "participantCount": None,
            "labelDefinition": "없음(관절 각도 정답이 없다)",
            "annotationMethod": "없음",
            "splitDefinition": "시험 전용",
            "localOnly": False,
            "fileChecksums": _sums("tests/fixtures/real_pose_landmarks_full.json"),
            "createdAt": "2026-12-29",
            "limitations": ["정지 사진이라 움직임 정확도를 잴 수 없다.", "정답 각도가 없어 정확도를 계산하지 않는다."],
        },
    ]
    for v in ("questions_v1.json", "questions_v2_test.json"):
        q = _j(f"evaluation/knowledge/{v}")
        qs = q["questions"] if isinstance(q, dict) else q
        ds.append(
            {
                "datasetId": "knowledge-qa-ko",
                "version": v.removeprefix("questions_").removesuffix(".json"),
                "dataType": "SYNTHETIC",
                "engines": ["rag"],
                "source": "직접 쓴 사용 안내 문서 21개와 질문",
                **PROJECT,
                "collectionPurpose": "검색과 답변 평가",
                "sampleCount": len(qs),
                "participantCount": None,
                "labelDefinition": "정답 문서 위치, 답할 수 없는 질문 여부",
                "annotationMethod": "모델 실행 전에 작성자가 직접 적음",
                "splitDefinition": ", ".join(
                    f"{s} {sum(x.get('split') == s for x in qs)}건" for s in sorted({str(x.get("split")) for x in qs})
                ),
                "localOnly": False,
                "fileChecksums": _sums(f"evaluation/knowledge/{v}", "evaluation/knowledge/corpus_manifest.json"),
                "createdAt": "2026-12-31",
                "limitations": ["문서가 21개뿐이라 큰 자료실의 검색 품질을 뜻하지 않는다."],
            }
        )
    tasks = _j("evaluation/agent/tasks_v1.json")
    ts = tasks["scenarios"]
    ds.append(
        {
            "datasetId": "agent-tasks-ko",
            "version": "v1",
            "dataType": "SYNTHETIC",
            "engines": ["agent"],
            "source": "직접 쓴 요청과 가상 환자 기록",
            **PROJECT,
            "collectionPurpose": "의도 분류, 도구 선택, 작업 성공률 평가",
            "sampleCount": len(ts),
            "participantCount": None,
            "labelDefinition": "기대 의도, 필요한 도구, 성공 조건",
            "annotationMethod": "모델 실행 전에 작성자가 직접 적음",
            "splitDefinition": ", ".join(
                f"{s} {sum(x.get('split') == s for x in ts)}건" for s in sorted({str(x.get("split")) for x in ts})
            ),
            "localOnly": False,
            "fileChecksums": _sums("evaluation/agent/tasks_v1.json", "evaluation/agent/records_v1.json"),
            "createdAt": "2026-12-31",
            "limitations": ["작성자 한 명의 정답이다."],
        }
    )
    extra = Path(__file__).with_name("extra.py")
    if extra.is_file():
        from evaluation.datasets.extra import entries

        ds += entries(_motion, _soap, PROJECT, _sums)
    return {"registryVersion": "1", "datasets": ds}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    if not a.check:
        REGISTRY.write_text(json.dumps(build(), ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    rep = validate(load_registry())
    for r in rep:
        print(r["datasetId"], r["version"], r["state"], *r["errors"])
    return 1 if any(r["state"] == "INVALID" for r in rep) else 0


if __name__ == "__main__":
    sys.exit(main())
