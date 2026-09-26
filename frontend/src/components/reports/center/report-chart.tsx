"use client";

import { useLocale, useTranslations } from "next-intl";
import type { ReportResult } from "@/lib/api";
import { bucketLabel, compactNumber, formatValue } from "./format";

type Chart = NonNullable<ReportResult["chart"]>;

// Five theme tokens first, then three more so a six-way split (stock alert
// kinds, attendance statuses) still gets distinct colours.
const COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--primary)",
  "var(--destructive)",
  "var(--muted-foreground)",
];

const W = 800;
const H = 240;
const PAD = { top: 12, bottom: 28, start: 44, end: 8 };

/**
 * A dependency-free SVG chart: grouped bars, stacked bars or lines. It is
 * drawn in a fixed viewBox and scales to its container. In Arabic the x axis
 * runs right to left, like the page. Every mark carries a <title> with its
 * value, and the same numbers sit in a visually hidden table for screen
 * readers.
 */
export function ReportChart({
  chart,
  groupBy,
  label,
}: {
  chart: Chart;
  groupBy?: string;
  /** Labels a series key or an axis bucket. */
  label: (kind: "series" | "bucket", key: string) => string;
}) {
  const locale = useLocale();
  const t = useTranslations("reports.center.chart");
  const rtl = locale === "ar";
  // Positions are mirrored (flip), not the data, so the first bucket sits at
  // the reading start in both directions.
  const points = chart.points;
  const valueType = chart.valueType ?? "number";

  const total = (values: Record<string, number>) =>
    chart.series.reduce((sum, key) => sum + (values[key] ?? 0), 0);
  const max = Math.max(
    0,
    ...points.map((p) =>
      chart.kind === "stacked" ? total(p.values) : Math.max(0, ...chart.series.map((s) => p.values[s] ?? 0)),
    ),
  );
  if (!points.length || max === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">{t("empty")}</p>;
  }

  const niceMax = niceCeil(max);
  const plotW = W - PAD.start - PAD.end;
  const plotH = H - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + plotH - (v / niceMax) * plotH;
  const slot = plotW / points.length;
  const xCenter = (i: number) => PAD.start + slot * i + slot / 2;
  const axisX = rtl ? W - PAD.start + 4 : PAD.start - 6;
  const plotStart = rtl ? PAD.end : PAD.start;
  const flip = (x: number) => (rtl ? W - x : x);
  const every = Math.max(1, Math.ceil(points.length / 12));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => niceMax * f);
  const fmt = (v: number) => formatValue(v, valueType === "money" ? "money" : valueType, locale);
  const bucketText = (b: string) => (chart.axis === "time" ? bucketLabel(b, groupBy, locale) : label("bucket", b));

  return (
    <figure className="grid gap-3">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={t("title")}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={plotStart} x2={plotStart + plotW} y1={y(v)} y2={y(v)} stroke="var(--border)" strokeWidth={1} />
            <text
              x={axisX}
              y={y(v) + 4}
              textAnchor={rtl ? "start" : "end"}
              // The geometry is mirrored by hand, so anchors are meant in
              // left-to-right terms. Without this the text inherits rtl from
              // <html dir="rtl">, "start" becomes its right edge, and the
              // labels run into the plot instead of the gutter beside it.
              direction="ltr"
              className="fill-muted-foreground"
              fontSize={11}
            >
              {compactNumber(v, locale)}
            </text>
          </g>
        ))}

        {chart.kind === "line"
          ? chart.series.map((s, si) => {
              const d = points
                .map((p, i) => `${i ? "L" : "M"}${flip(xCenter(i)).toFixed(1)},${y(p.values[s] ?? 0).toFixed(1)}`)
                .join(" ");
              return (
                <g key={s}>
                  <path d={d} fill="none" stroke={COLORS[si % COLORS.length]} strokeWidth={2} />
                  {points.map((p, i) => (
                    <circle key={p.bucket} cx={flip(xCenter(i))} cy={y(p.values[s] ?? 0)} r={3} fill={COLORS[si % COLORS.length]}>
                      <title>{`${label("series", s)} · ${bucketText(p.bucket)}: ${fmt(p.values[s] ?? 0)}`}</title>
                    </circle>
                  ))}
                </g>
              );
            })
          : points.map((p, i) => {
              const inner = slot * 0.72;
              const left = PAD.start + slot * i + (slot - inner) / 2;
              if (chart.kind === "stacked") {
                let base = 0;
                return (
                  <g key={p.bucket}>
                    {chart.series.map((s, si) => {
                      const v = p.values[s] ?? 0;
                      const top = y(base + v);
                      const h = y(base) - top;
                      base += v;
                      if (h <= 0) return null;
                      const x = rtl ? W - left - inner : left;
                      return (
                        <rect key={s} x={x} y={top} width={inner} height={h} fill={COLORS[si % COLORS.length]} rx={1.5}>
                          <title>{`${label("series", s)} · ${bucketText(p.bucket)}: ${fmt(v)}`}</title>
                        </rect>
                      );
                    })}
                  </g>
                );
              }
              const bw = inner / chart.series.length;
              return (
                <g key={p.bucket}>
                  {chart.series.map((s, si) => {
                    const v = p.values[s] ?? 0;
                    const top = y(v);
                    const x0 = left + bw * si;
                    const x = rtl ? W - x0 - bw : x0;
                    return (
                      <rect
                        key={s}
                        x={x}
                        y={top}
                        width={Math.max(1, bw - 1)}
                        height={Math.max(0, y(0) - top)}
                        fill={COLORS[si % COLORS.length]}
                        rx={1.5}
                      >
                        <title>{`${label("series", s)} · ${bucketText(p.bucket)}: ${fmt(v)}`}</title>
                      </rect>
                    );
                  })}
                </g>
              );
            })}

        {points.map((p, i) =>
          i % every === 0 ? (
            <text
              key={p.bucket}
              x={flip(xCenter(i))}
              y={H - 8}
              textAnchor="middle"
              className="fill-muted-foreground"
              fontSize={11}
            >
              {truncate(bucketText(p.bucket), 14)}
            </text>
          ) : null,
        )}
      </svg>

      {chart.series.length > 1 || chart.kind === "line" ? (
        <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {chart.series.map((s, si) => (
            <span key={s} className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: COLORS[si % COLORS.length] }} aria-hidden />
              {label("series", s)}
            </span>
          ))}
        </figcaption>
      ) : null}

      <table className="sr-only">
        <caption>{t("dataTable")}</caption>
        <thead>
          <tr>
            <th scope="col" />
            {chart.series.map((s) => (
              <th key={s} scope="col">
                {label("series", s)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {chart.points.map((p) => (
            <tr key={p.bucket}>
              <th scope="row">{bucketText(p.bucket)}</th>
              {chart.series.map((s) => (
                <td key={s}>{fmt(p.values[s] ?? 0)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function truncate(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** The next "round" number at or above n, for a tidy top gridline. */
function niceCeil(n: number) {
  const exp = 10 ** Math.floor(Math.log10(n));
  const f = n / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}
