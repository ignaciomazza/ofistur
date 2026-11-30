"use client";
import {
  operationOriginLabel,
  type OperationOrigin,
} from "@/lib/operationOrigin";

export default function OperationOriginSelect({
  value,
  onChange,
}: {
  value: OperationOrigin;
  onChange: (value: OperationOrigin) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      Origen
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as OperationOrigin)}
        className="cursor-pointer rounded-2xl border border-white/20 bg-white/30 px-3 py-2 text-sm text-sky-950 outline-none dark:bg-sky-950 dark:text-white"
      >
        {(["standard", "groups", "all"] as const).map((origin) => (
          <option key={origin} value={origin}>
            {operationOriginLabel(origin)}
          </option>
        ))}
      </select>
    </label>
  );
}
