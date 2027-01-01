"""성인 지원자 자료 수집 기록 도구. 동의가 모두 기록된 참여자의 파일만 평가 폴더에 넣는다.

  python -m evaluation.volunteer.consent enroll --retention-days 180      항목마다 직접 예/아니요를 입력한다
  python -m evaluation.volunteer.consent add P-3f9a1c27 <파일> --activity ELBOW_FLEXION_EXTENSION
  python -m evaluation.volunteer.consent status
  python -m evaluation.volunteer.consent withdraw P-3f9a1c27              참여자의 파일을 지우고 철회를 기록한다
  python -m evaluation.volunteer.consent purge-expired                    보관 기간이 지난 참여자의 파일을 지운다

- RE:MOVE 서비스 이용 동의와 별개다. 서비스 동의를 평가·학습 동의로 바꿔 쓰지 않는다.
- 이름, 연락처, 생년월일을 받지 않는다. 참여자는 무작위 번호로만 구분한다.
- 자료는 datasets/local/volunteer에 두며 Git에 올라가지 않는다(.gitignore).
- 이 도구로 수집한 사람은 아직 없다. 안내문은 CONSENT.md다.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import secrets
import shutil
from pathlib import Path

from evaluation.common.env import AI_ROOT

ROOT = AI_ROOT / "datasets" / "local" / "volunteer"
POLICY = "volunteer-consent-v1"
ITEMS = {
    "ADULT": "만 19세 이상이며 스스로 결정해 참여합니다.",
    "COLLECTION": "영상·자세 좌표 또는 음성을 수집하는 데 동의합니다.",
    "AI_PROCESSING": "수집한 자료를 AI 프로그램으로 처리하는 데 동의합니다.",
    "STORAGE": "정한 기간 동안 이 PC에 보관하는 데 동의합니다.",
    "EVALUATION_USE": "AI 성능 평가에 쓰는 데 동의합니다.",
    "TRAINING_USE": "AI 학습에 쓰는 데 동의합니다.",
    "RESULT_PUBLICATION": "개인을 알아볼 수 없는 통계 결과를 공개하는 데 동의합니다.",
    "RETENTION_AND_DELETION": "보관 기간과, 언제든 철회하면 자료를 지운다는 안내를 확인했습니다.",
}
OPTIONAL = {"TRAINING_USE", "RESULT_PUBLICATION"}
SUFFIXES = {".json", ".webm", ".mp4", ".wav", ".flac"}


def now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


class Store:
    def __init__(self, root: Path = ROOT) -> None:
        self.root = root

    def path(self, pid: str) -> Path:
        if not pid.startswith("P-") or not pid[2:].isalnum():
            raise ValueError("invalid participant id")
        return self.root / pid

    def read(self, pid: str) -> dict:
        return json.loads((self.path(pid) / "consent.json").read_text(encoding="utf-8"))

    def _write(self, pid: str, d: dict) -> None:
        self.path(pid).mkdir(parents=True, exist_ok=True)
        (self.path(pid) / "consent.json").write_text(
            json.dumps(d, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n"
        )

    def enroll(self, answers: dict[str, bool], retention_days: int) -> str:
        if set(answers) != set(ITEMS):
            raise ValueError("every consent item must be answered")
        missing = [k for k, v in answers.items() if not v and k not in OPTIONAL]
        if missing:
            raise PermissionError(f"required consent not given: {missing}")
        if not 1 <= retention_days <= 365:
            raise ValueError("retention must be 1-365 days")
        pid = f"P-{secrets.token_hex(4)}"
        self._write(
            pid,
            {
                "participantId": pid,
                "policyVersion": POLICY,
                "status": "ACTIVE",
                "answers": answers,
                "consentedAt": now().isoformat(timespec="seconds"),
                "deleteAfter": (now() + dt.timedelta(days=retention_days)).date().isoformat(),
                "files": [],
            },
        )
        return pid

    def usable(self, pid: str, purpose: str = "EVALUATION_USE") -> bool:
        d = self.read(pid)
        return d["status"] == "ACTIVE" and d["answers"][purpose] and d["deleteAfter"] >= now().date().isoformat()

    def add(self, pid: str, src: Path, activity: str) -> dict:
        if not self.usable(pid):
            raise PermissionError("consent is not active")
        if src.suffix.lower() not in SUFFIXES:
            raise ValueError("unsupported file type")
        d = self.read(pid)
        # 원래 파일 이름에는 이름이나 날짜가 들어 있을 수 있어 쓰지 않는다
        name = f"{secrets.token_hex(6)}{src.suffix.lower()}"
        shutil.copyfile(src, self.path(pid) / name)
        row = {
            "file": name,
            "activity": activity,
            "sha256": hashlib.sha256(src.read_bytes()).hexdigest(),
            "addedAt": now().isoformat(timespec="seconds"),
        }
        d["files"].append(row)
        self._write(pid, d)
        return row

    def erase(self, pid: str, status: str) -> int:
        """자료 파일을 지우고, 누구 것인지 알 수 없는 철회 기록만 남긴다."""
        d = self.read(pid)
        n = 0
        for f in self.path(pid).iterdir():
            if f.name != "consent.json":
                f.unlink()
                n += 1
        self._write(pid, {**d, "status": status, "files": [], "erasedAt": now().isoformat(timespec="seconds")})
        return n

    def participants(self) -> list[str]:
        return sorted(p.parent.name for p in self.root.glob("P-*/consent.json"))

    def purge_expired(self) -> list[str]:
        today = now().date().isoformat()
        gone = [
            p for p in self.participants() if (d := self.read(p))["status"] == "ACTIVE" and d["deleteAfter"] < today
        ]
        for p in gone:
            self.erase(p, "EXPIRED")
        return gone


def main() -> None:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("enroll")
    e.add_argument("--retention-days", type=int, required=True)
    d = sub.add_parser("add")
    d.add_argument("participant")
    d.add_argument("file", type=Path)
    d.add_argument("--activity", required=True)
    sub.add_parser("status")
    w = sub.add_parser("withdraw")
    w.add_argument("participant")
    sub.add_parser("purge-expired")
    a = ap.parse_args()
    s = Store()
    if a.cmd == "enroll":
        print((Path(__file__).with_name("CONSENT.md")).read_text(encoding="utf-8"))
        print("참여자가 직접 답합니다. 항목마다 '예' 또는 '아니요'를 입력하세요.")
        answers = {
            k: input(f"- {text}{' (선택)' if k in OPTIONAL else ''} ").strip() == "예" for k, text in ITEMS.items()
        }
        print("참여 번호:", s.enroll(answers, a.retention_days), "(철회할 때 필요합니다)")
    elif a.cmd == "add":
        print(s.add(a.participant, a.file, a.activity))
    elif a.cmd == "withdraw":
        print("지운 파일:", s.erase(a.participant, "WITHDRAWN"))
    elif a.cmd == "purge-expired":
        print("기간이 지나 지운 참여자:", s.purge_expired())
    else:
        rows = [s.read(p) for p in s.participants()]
        print(
            json.dumps(
                {
                    "participants": len(rows),
                    "active": sum(r["status"] == "ACTIVE" for r in rows),
                    "files": sum(len(r["files"]) for r in rows),
                }
            )
        )


if __name__ == "__main__":
    main()
