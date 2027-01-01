"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useUnits } from "@/components/units/UnitProvider";
import { UnitValueDisplay } from "@/components/units/UnitValueDisplay";
import { Badge, Card, LoadNumberBadge } from "@/components/ui/Layout";
import { toDisplayValue, unitForKind } from "@/lib/units/format";
import { UNIT_LABELS } from "@/lib/units/types";
import { isOutsideModelRange, METHOD_TOLERANCE, NODE_TOLERANCE, obtWindow, type ObtResult } from "@/lib/obt/obt";

/** One dot in the chart: a load (session page), or a session or the GRT
 *  prediction (load page).
 *  Results are computed on the server, so the browser can't disagree on the
 *  last digit of a simulation. */
export interface ObtEntry {
  id: string;
  href?: string;
  label: string;
  /** Show the label as a load number pill. */
  isLoad?: boolean;
  /** Second table column, e.g. the charge or the temperature. */
  detail: ReactNode;
  result: ObtResult;
}

interface ObtCardProps {
  firearm: { id: string; name: string; barrelLenMm: number | null };
  entries: ObtEntry[];
  /** Table headings for the label and detail columns. */
  columns: [string, string];
  emptyText: string;
}

const ms = (v: number, digits = 3) =>
  v.toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const percent = (v: number) =>
  `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;

/** One firearm's OBT nodes on a barrel-time axis, with a row per entry showing
 *  where its v0 puts it. */
export function ObtCard({ firearm, entries, columns, emptyText }: ObtCardProps) {
  const barrelLenMm = firearm.barrelLenMm;

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-sm font-semibold">{firearm.name}</h3>
        {barrelLenMm != null && (
          <span className="text-sm text-neutral-500 dark:text-neutral-400">
            Lauf <UnitValueDisplay kind="length" value={barrelLenMm} fractionDigits={0} />
          </span>
        )}
      </div>
      {barrelLenMm == null ? (
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          Für die Nodes fehlt die Lauflänge.{" "}
          <Link href={`/firearms/${firearm.id}`} className="font-medium text-brand-strong hover:underline">
            Lauflänge eintragen
          </Link>
        </p>
      ) : (
        <ObtChart barrelLenMm={barrelLenMm} entries={entries} columns={columns} emptyText={emptyText} />
      )}
    </Card>
  );
}

function ObtChart({
  barrelLenMm,
  entries,
  columns,
  emptyText,
}: Omit<ObtCardProps, "firearm"> & { barrelLenMm: number }) {
  const results = entries.map((e) => e.result);
  const { min, max, nodes } = obtWindow(barrelLenMm, results);
  const pos = (t: number) => `${((t - min) / (max - min)) * 100}%`;
  const width = (from: number, to: number) => `${((to - from) / (max - min)) * 100}%`;
  const hasSimulation = results.some((r) => r.method === "simulation");
  const hasEstimate = results.some((r) => r.method === "estimate");
  const hasSimulatedV0 = results.some((r) => r.simulatedV0);
  const hasMeasuredV0 = results.some((r) => !r.simulatedV0);

  const nodeBands = nodes.map((node) => (
    <div
      key={node.n}
      aria-hidden
      className="absolute inset-y-0 bg-emerald-500/20 dark:bg-emerald-400/20"
      style={{
        left: pos(node.timeMs * (1 - NODE_TOLERANCE)),
        width: width(node.timeMs * (1 - NODE_TOLERANCE), node.timeMs * (1 + NODE_TOLERANCE)),
      }}
    >
      <div className="absolute inset-y-0 left-1/2 w-px bg-emerald-600/60 dark:bg-emerald-400/60" />
    </div>
  ));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="sm:pl-24">
          <div className="relative h-9 text-center text-[11px] leading-4 tabular-nums">
            {nodes.map((node) => (
              <div key={node.n} className="absolute -translate-x-1/2" style={{ left: pos(node.timeMs) }}>
                <div className="font-semibold text-neutral-700 dark:text-neutral-200">N{node.n}</div>
                <div className="text-neutral-500 dark:text-neutral-400">{ms(node.timeMs, 2)}</div>
              </div>
            ))}
          </div>
        </div>

        {results.length === 0 ? (
          <div className="relative h-10 overflow-hidden rounded-md bg-neutral-50 sm:ml-24 dark:bg-neutral-800/50">
            {nodeBands}
          </div>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="flex flex-col sm:flex-row sm:items-center">
              <div className="pt-2 sm:w-24 sm:shrink-0 sm:pt-0">
                {entry.isLoad ? (
                  <LoadNumberBadge>{entry.label}</LoadNumberBadge>
                ) : (
                  <span className="text-sm font-medium tabular-nums">{entry.label}</span>
                )}
              </div>
              <ObtRow entry={entry} pos={pos} width={width}>
                {nodeBands}
              </ObtRow>
            </div>
          ))
        )}

        <div className="mt-1.5 flex justify-between text-[11px] text-neutral-500 sm:pl-24 dark:text-neutral-400">
          <span>← schneller</span>
          <span>Laufzeit in ms</span>
          <span>langsamer →</span>
        </div>
      </div>

      {results.length === 0 ? (
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          {emptyText}
        </p>
      ) : (
        <ObtTable entries={entries} columns={columns} />
      )}

      <ul className="flex flex-col gap-1 text-xs text-neutral-500 dark:text-neutral-400">
        <li>
          Grün: OBT-Node (Optimal Barrel Time) nach Chris Long, ±{NODE_TOLERANCE * 100} %.
          {hasMeasuredV0 && " Punkt: Ø V0, Linie: schnellster bis langsamster Schuss."}
        </li>
        {hasSimulatedV0 && (
          <li>Hohler Punkt: Laufzeit und V0 aus GRT oder QuickLOAD, nicht gemessen.</li>
        )}
        {hasSimulation && (
          <li>
            Blasses Band, „berechnet“: Die App simuliert den Schuss aus Kaliber, Ladung, Geschossgewicht, OAL und
            Lauflänge so, dass deine gemessene V0 herauskommt (etwa ±{METHOD_TOLERANCE.simulation * 100} %).
          </li>
        )}
        {hasEstimate && (
          <li>
            Blasses Band, „geschätzt“: Für die Simulation fehlt das Geschossgewicht, das Kaliber ist unbekannt oder die
            Werte passen nicht zusammen. Die Laufzeit ist daher nur überschlagen (etwa ±
            {METHOD_TOLERANCE.estimate * 100} %).
          </li>
        )}
        {(hasSimulation || hasEstimate) && (
          <li>
            Reicht das Band über mehrere Nodes, bringt die Laufzeit aus GRT oder QuickLOAD mehr Sicherheit (in der Ladung im Reiter OBT).
          </li>
        )}
        {isOutsideModelRange(barrelLenMm) && (
          <li>Das Modell ist für Läufe von 16 bis 30 Zoll gerechnet. Hier sind die Nodes nur extrapoliert.</li>
        )}
        {results.length > 0 && (
          <li>Die V0 am Node ist ein Rechenwert, keine Ladeempfehlung. Es gelten die Maximalladungen der Ladedaten.</li>
        )}
      </ul>
    </div>
  );
}

function ObtRow({
  entry: { label, result: r },
  pos,
  width,
  children,
}: {
  entry: ObtEntry;
  pos: (t: number) => string;
  width: (from: number, to: number) => string;
  children: ReactNode;
}) {
  const { prefs } = useUnits();
  const v0 = `${toDisplayValue("velocity", r.avgMps, prefs).toFixed(1)} ${UNIT_LABELS[unitForKind("velocity", prefs)]}`;
  const time = `${r.method === "reference" ? "" : "≈ "}${ms(r.timeMs)} ms`;
  const v0Label = `${r.simulatedV0 ? "V0 simuliert" : "Ø"} ${v0}`;
  const summary = `${label}: ${v0Label}, Laufzeit ${time}, nächster Node N${r.nearest.n} (${percent(r.deviation)})`;

  return (
    <div
      role="img"
      aria-label={summary}
      tabIndex={0}
      className="group relative h-10 min-w-0 shrink-0 border-b border-white bg-neutral-50 outline-none sm:flex-1 focus-visible:ring-2 focus-visible:ring-brand dark:border-neutral-900 dark:bg-neutral-800/50"
    >
      {children}
      {r.toleranceMs && (
        <div
          className="absolute top-1/2 h-4 -translate-y-1/2 rounded bg-(--chart-series-1)/20"
          style={{ left: pos(r.toleranceMs[0]), width: width(...r.toleranceMs) }}
        />
      )}
      <div
        className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-(--chart-series-1)"
        style={{ left: pos(r.shotRangeMs[0]), width: width(...r.shotRangeMs) }}
      />
      <div
        className={`absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white dark:ring-neutral-900 ${
          r.simulatedV0 ? "border-[2.5px] border-(--chart-series-1) bg-white dark:bg-neutral-900" : "bg-(--chart-series-1)"
        }`}
        style={{ left: pos(r.timeMs) }}
      />
      <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden w-max max-w-full -translate-x-1/2 rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs tabular-nums shadow-lg group-hover:block group-focus-visible:block dark:border-neutral-700 dark:bg-neutral-900">
        <span className="font-semibold">{time}</span> · {v0Label} · N{r.nearest.n} {percent(r.deviation)}
      </div>
    </div>
  );
}

function ObtTable({ entries, columns }: Pick<ObtCardProps, "entries" | "columns">) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-left text-sm tabular-nums">
        <thead className="text-xs text-neutral-500 dark:text-neutral-400">
          <tr className="border-b border-neutral-200 dark:border-neutral-800">
            <th className="py-2 pr-4 font-medium">{columns[0]}</th>
            <th className="py-2 pr-4 font-medium">{columns[1]}</th>
            <th className="py-2 pr-4 font-medium">Ø V0</th>
            <th className="py-2 pr-4 font-medium">Laufzeit</th>
            <th className="py-2 pr-4 font-medium">Nächster Node</th>
            <th className="py-2 font-medium">V0 am Node</th>
          </tr>
        </thead>
        <tbody>
          {entries.map(({ id, href, label, isLoad, detail, result: r }) => (
            <tr key={id} className="border-b border-neutral-100 last:border-0 dark:border-neutral-800">
              <td className="py-2 pr-4">
                {href ? (
                  <Link href={href} className="font-medium hover:underline">
                    {label}
                  </Link>
                ) : (
                  <span className="font-medium">{label}</span>
                )}
              </td>
              <td className="py-2 pr-4">{detail}</td>
              <td className="py-2 pr-4">
                <span className="inline-flex items-center gap-2">
                  <UnitValueDisplay kind="velocity" value={r.avgMps} fractionDigits={1} />
                  {r.simulatedV0 && isLoad && <Badge>simuliert</Badge>}
                </span>
              </td>
              <td className="py-2 pr-4">
                {r.method !== "reference" && "≈ "}
                {ms(r.timeMs)} ms
              </td>
              <td className="py-2 pr-4">
                <span className="inline-flex items-center gap-2">
                  N{r.nearest.n} ({percent(r.deviation)})
                  {r.method !== "reference" ? (
                    <Badge>{r.method === "simulation" ? "berechnet" : "geschätzt"}</Badge>
                  ) : (
                    r.onNode && <Badge tone="success">im Node</Badge>
                  )}
                </span>
              </td>
              <td className="py-2">
                {r.method !== "reference" && "≈ "}
                <UnitValueDisplay kind="velocity" value={r.nodeV0Mps} fractionDigits={0} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
