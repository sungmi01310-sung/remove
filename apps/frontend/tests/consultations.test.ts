import { CRITICAL_LABEL, FLAG_LABEL, RECORDING_STATUS_LABEL, REVIEW_LABEL, fmtMs } from "@/features/consultations/labels";
import { sha256Hex } from "@/features/consultations/api";
import { baseMime, pickMimeType } from "@/features/consultations/use-audio-recorder";
import { AUDIO_UPLOAD_MIME_TYPES, RECORDING_STATUSES, TRANSCRIPT_REVIEW_STATUSES } from "@remove/shared-types";

describe("상담 녹음(STEP 14) — 브라우저 유틸", () => {
  it("MediaRecorder 지원 형식 중 서버가 디코딩하는 형식을 우선순위대로 고른다", () => {
    expect(pickMimeType((t) => t === "audio/webm;codecs=opus" || t === "audio/mp4")).toBe("audio/webm;codecs=opus");
    expect(pickMimeType((t) => t === "audio/mp4")).toBe("audio/mp4"); // Safari
    expect(pickMimeType(() => false)).toBeNull(); // 미지원 → 파일 업로드 안내
  });

  it("업로드 MIME은 코덱 파라미터를 뺀 값이고 서버 허용 목록에 있다", () => {
    for (const t of ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"]) {
      expect(AUDIO_UPLOAD_MIME_TYPES).toContain(baseMime(t));
    }
  });

  it("SHA-256(업로드 무결성 확인용)", async () => {
    expect(await sha256Hex(new Blob(["abc"]))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("상태·검토 라벨이 모든 값을 덮고, 문구에 진단·처방 표현이 없다", () => {
    for (const s of RECORDING_STATUSES) expect(RECORDING_STATUS_LABEL[s]).toBeTruthy();
    for (const s of TRANSCRIPT_REVIEW_STATUSES) expect(REVIEW_LABEL[s]).toBeTruthy();
    const all = [...Object.values(CRITICAL_LABEL), ...Object.values(FLAG_LABEL), ...Object.values(REVIEW_LABEL)].join(" ");
    for (const banned of ["진단", "처방", "정상", "비정상", "위험"]) expect(all).not.toContain(banned);
    expect(REVIEW_LABEL.REVIEW_REQUIRED).toContain("초안");
  });

  it("시간 표시", () => {
    expect(fmtMs(0)).toBe("0:00");
    expect(fmtMs(65_400)).toBe("1:05");
    expect(fmtMs(null)).toBe("—");
  });
});
