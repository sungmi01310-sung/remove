/**
 * 질문에 식별정보가 들어 있는지 형식으로만 확인한다. 이름·주소처럼 형식이 없는 정보는 잡지 못하고, 숫자 배열이 우연히 맞으면 오탐이 난다.
 * 화면 안내와 함께 쓰는 보조 장치다. 질문은 외부 모델로 보내지 않는다.
 */
const RRN = /(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\s?-\s?[1-8]\d{6}(?!\d)/;
const PHONE = /(?<!\d)01[016789][\s.-]?\d{3,4}[\s.-]?\d{4}(?!\d)/;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]{2,}/;

export function personalDataReason(text: string): 'RESIDENT_NUMBER' | 'PHONE_NUMBER' | 'EMAIL_ADDRESS' | null {
  if (RRN.test(text)) return 'RESIDENT_NUMBER';
  if (PHONE.test(text)) return 'PHONE_NUMBER';
  if (EMAIL.test(text)) return 'EMAIL_ADDRESS';
  return null;
}
