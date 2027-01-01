/** 운영 화면의 이름·숫자 목록 */
export function Stats({ rows }: { rows: [string, string | number][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-[13px] text-ink-2">{k}</dt>
          <dd className="tabular text-lg font-bold text-navy">{typeof v === "number" ? v.toLocaleString() : v}</dd>
        </div>
      ))}
    </dl>
  );
}
