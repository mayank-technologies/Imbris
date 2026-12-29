/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useRef, useState } from "react";
import { Download, Image as ImageIcon } from "lucide-react";
import {
  formatCompactNumber,
  type ChartDataset,
  type ChartKind,
} from "../../utils/sheetAnalytics";

interface SheetChartViewProps {
  chartKind: ChartKind;
  data: ChartDataset;
  title: string;
  xLabel: string;
  yCurrencySymbol?: string;
  onNotice?: (msg: string) => void;
}

const SERIES_COLORS = ["#C96A3D", "#4F6D7A", "#6B8E6E", "#A68251", "#7D6B7D", "#5E7C8B"];

function truncateLabel(label: string, maxLen: number = 14): string {
  const s = String(label ?? "");
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function getNiceTicks(minVal: number, maxVal: number, targetCount: number = 4): number[] {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return [0];
  if (minVal === maxVal) {
    const pad = minVal === 0 ? 1 : Math.abs(minVal) * 0.2;
    minVal -= pad;
    maxVal += pad;
  }
  const span = maxVal - minVal;
  const roughStep = span / targetCount;
  const mag = Math.pow(10, Math.floor(Math.log10(Math.abs(roughStep))));
  const normalized = roughStep / mag;
  const step =
    normalized <= 1 ? mag : normalized <= 2 ? 2 * mag : normalized <= 5 ? 5 * mag : 10 * mag;
  const start = Math.floor(minVal / step) * step;
  const end = Math.ceil(maxVal / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step * 0.001; v += step) {
    ticks.push(Number(v.toFixed(6)));
    if (ticks.length > 10) break;
  }
  return ticks;
}

function serializeSvgForExport(svgEl: SVGSVGElement, title: string): {
  svgString: string;
  width: number;
  height: number;
  bgColor: string;
} {
  const isDark = document.documentElement.classList.contains("dark");
  const bgColor = isDark ? "#262624" : "#FFFFFF";
  const textColor = isDark ? "#E5E2DC" : "#1E293B";
  const mutedColor = isDark ? "#A8A49B" : "#64748B";
  const gridColor = isDark ? "#3A3835" : "#E2DFD7";

  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  const viewBox = (svgEl.getAttribute("viewBox") || "0 0 680 310").split(/\s+/).map(Number);
  const width = viewBox[2] || 680;
  const height = (viewBox[3] || 310) + 34;

  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  clone.setAttribute("viewBox", `0 0 ${width} ${height}`);

  // Shift chart content down to make room for title
  const innerGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
  innerGroup.setAttribute("transform", "translate(0, 30)");
  while (clone.firstChild) {
    innerGroup.appendChild(clone.firstChild);
  }

  const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bgRect.setAttribute("width", String(width));
  bgRect.setAttribute("height", String(height));
  bgRect.setAttribute("fill", bgColor);
  clone.appendChild(bgRect);

  const titleNode = document.createElementNS("http://www.w3.org/2000/svg", "text");
  titleNode.setAttribute("x", "18");
  titleNode.setAttribute("y", "22");
  titleNode.setAttribute("font-family", "system-ui, -apple-system, sans-serif");
  titleNode.setAttribute("font-size", "13");
  titleNode.setAttribute("font-weight", "600");
  titleNode.setAttribute("fill", textColor);
  titleNode.textContent = title;
  clone.appendChild(titleNode);
  clone.appendChild(innerGroup);

  // Replace currentColor / CSS classes with concrete export colors
  clone.querySelectorAll("[data-role='grid']").forEach((el) => {
    el.setAttribute("stroke", gridColor);
  });
  clone.querySelectorAll("[data-role='axis-text']").forEach((el) => {
    el.setAttribute("fill", mutedColor);
  });
  clone.querySelectorAll("[data-role='center-text']").forEach((el) => {
    el.setAttribute("fill", textColor);
  });

  const serializer = new XMLSerializer();
  return { svgString: serializer.serializeToString(clone), width, height, bgColor };
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SheetChartView({
  chartKind,
  data,
  title,
  xLabel,
  yCurrencySymbol,
  onNotice,
}: SheetChartViewProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    title: string;
    rows: Array<{ label: string; value: string; color: string }>;
    extra?: string;
    xPct: number;
    yPct: number;
  } | null>(null);

  const safeSlug = useMemo(
    () =>
      String(title || "chart")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "chart",
    [title]
  );

  const exportSvg = () => {
    if (!svgRef.current) return;
    const { svgString } = serializeSvgForExport(svgRef.current, title);
    triggerBlobDownload(new Blob([svgString], { type: "image/svg+xml;charset=utf-8" }), `${safeSlug}.svg`);
    onNotice?.("Chart exported as SVG.");
  };

  const exportPng = () => {
    if (!svgRef.current) return;
    const { svgString, width, height, bgColor } = serializeSvgForExport(svgRef.current, title);
    const img = new window.Image();
    const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((blob) => {
          if (blob) {
            triggerBlobDownload(blob, `${safeSlug}.png`);
            onNotice?.("Chart exported as PNG.");
          }
        }, "image/png");
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const hasPoints = data.points.length > 0 && data.seriesNames.length > 0;

  // Shared SVG geometry
  const W = 680;
  const H = 290;
  const padL = 62;
  const padR = 20;
  const padT = 18;
  const padB = 46;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const yDomain = useMemo(() => {
    if (!hasPoints) return { min: 0, max: 1, ticks: [0, 1] };
    const allVals = data.points.flatMap((p) => p.values);
    const rawMin = Math.min(...allVals);
    const rawMax = Math.max(...allVals);
    const min = data.isScatter ? rawMin : Math.min(0, rawMin);
    const max = rawMax === min ? min + 1 : rawMax;
    const ticks = getNiceTicks(min, max, 4);
    return {
      min: ticks[0],
      max: ticks[ticks.length - 1],
      ticks,
    };
  }, [data, hasPoints]);

  const xDomainScatter = useMemo(() => {
    if (!data.isScatter || !hasPoints) return { min: 0, max: 1, ticks: [0, 1] };
    const xs = data.points.map((p) => p.xValue ?? 0);
    const ticks = getNiceTicks(Math.min(...xs), Math.max(...xs), 4);
    return { min: ticks[0], max: ticks[ticks.length - 1], ticks };
  }, [data, hasPoints]);

  const yToSvg = (val: number) => {
    const span = yDomain.max - yDomain.min || 1;
    return padT + plotH - ((val - yDomain.min) / span) * plotH;
  };

  const xLabelStride = Math.max(1, Math.ceil(data.points.length / 8));

  const renderDonut = () => {
    const cx = 185;
    const cy = 145;
    const r = 92;
    const strokeW = 30;
    const circ = 2 * Math.PI * r;
    const positivePoints = data.points.map((p) => ({
      ...p,
      absVal: Math.max(0, p.values[0] ?? 0),
    }));
    const sum = positivePoints.reduce((acc, p) => acc + p.absVal, 0) || 1;
    let cumulative = 0;

    return (
      <div className="flex flex-col md:flex-row items-center gap-4">
        <svg
          ref={svgRef}
          viewBox="0 0 370 290"
          className="w-full max-w-[340px] h-auto shrink-0 select-none"
          role="img"
          aria-label={title}
        >
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            data-role="grid"
            className="stroke-[#E2DFD7] dark:stroke-[#3A3835]"
            strokeWidth={strokeW}
          />
          {positivePoints.map((pt, idx) => {
            const frac = pt.absVal / sum;
            const dash = frac * circ;
            const offset = -cumulative * circ;
            cumulative += frac;
            const color = SERIES_COLORS[idx % SERIES_COLORS.length];
            const pct = (frac * 100).toFixed(1);
            return (
              <circle
                key={`${pt.label}-${idx}`}
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                stroke={color}
                strokeWidth={strokeW}
                strokeDasharray={`${Math.max(0, dash - 1.5)} ${circ}`}
                strokeDashoffset={offset}
                transform={`rotate(-90 ${cx} ${cy})`}
                className="transition-opacity duration-150 hover:opacity-80 cursor-pointer"
                onMouseEnter={() =>
                  setHoverInfo({
                    title: pt.label,
                    rows: [
                      {
                        label: data.seriesNames[0] || "Value",
                        value: formatCompactNumber(pt.values[0] ?? 0, yCurrencySymbol),
                        color,
                      },
                    ],
                    extra: `${pct}% share · ${pt.count} row${pt.count === 1 ? "" : "s"}`,
                    xPct: 50,
                    yPct: 16,
                  })
                }
                onMouseLeave={() => setHoverInfo(null)}
              />
            );
          })}
          <text
            x={cx}
            y={cy - 4}
            textAnchor="middle"
            data-role="center-text"
            className="fill-slate-900 dark:fill-slate-100 text-[18px] font-semibold font-mono tabular-nums"
          >
            {formatCompactNumber(sum, yCurrencySymbol)}
          </text>
          <text
            x={cx}
            y={cy + 15}
            textAnchor="middle"
            data-role="axis-text"
            className="fill-slate-500 dark:fill-[#A8A49B] text-[10px]"
          >
            Total
          </text>
        </svg>

        <div className="w-full flex-1 min-w-0 divide-y divide-[#E2DFD7]/70 dark:divide-[#3A3835]/70 max-h-[250px] overflow-y-auto">
          {positivePoints.slice(0, 12).map((pt, idx) => {
            const pct = ((pt.absVal / sum) * 100).toFixed(1);
            const color = SERIES_COLORS[idx % SERIES_COLORS.length];
            return (
              <div
                key={`${pt.label}-lg-${idx}`}
                className="flex items-center justify-between gap-2 py-1.5 text-xs"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                    style={{ backgroundColor: color }}
                  />
                  <span className="truncate text-slate-700 dark:text-slate-200">{pt.label}</span>
                </span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-[#A8A49B] shrink-0">
                  {formatCompactNumber(pt.values[0] ?? 0, yCurrencySymbol)}
                  <span className="mx-1.5 opacity-60">·</span>
                  {pct}%
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderCartesian = () => {
    const seriesCount = data.seriesNames.length;
    const count = data.points.length;

    const getXCenter = (idx: number) => {
      if (count <= 1) return padL + plotW / 2;
      if (chartKind === "bar") {
        const slotW = plotW / count;
        return padL + slotW * idx + slotW / 2;
      }
      return padL + (idx / (count - 1)) * plotW;
    };

    const getXScatter = (val: number) => {
      const span = xDomainScatter.max - xDomainScatter.min || 1;
      return padL + ((val - xDomainScatter.min) / span) * plotW;
    };

    const zeroY = yToSvg(Math.max(yDomain.min, Math.min(yDomain.max, 0)));

    return (
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto select-none"
        role="img"
        aria-label={title}
        onMouseLeave={() => setHoverInfo(null)}
      >
        <defs>
          {data.seriesNames.map((_, sIdx) => (
            <linearGradient
              key={`grad-${sIdx}`}
              id={`imbris-area-grad-${sIdx}`}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop offset="0%" stopColor={SERIES_COLORS[sIdx % SERIES_COLORS.length]} stopOpacity="0.28" />
              <stop offset="100%" stopColor={SERIES_COLORS[sIdx % SERIES_COLORS.length]} stopOpacity="0.02" />
            </linearGradient>
          ))}
        </defs>

        {/* Horizontal gridlines + Y ticks */}
        {yDomain.ticks.map((tick, idx) => {
          const y = yToSvg(tick);
          return (
            <g key={`ytick-${idx}`}>
              <line
                x1={padL}
                x2={W - padR}
                y1={y}
                y2={y}
                data-role="grid"
                className="stroke-[#E2DFD7] dark:stroke-[#3A3835]"
                strokeWidth="1"
                strokeDasharray={tick === 0 ? undefined : "3 3"}
              />
              <text
                x={padL - 8}
                y={y + 3.5}
                textAnchor="end"
                data-role="axis-text"
                className="fill-slate-500 dark:fill-[#A8A49B] text-[10px] font-mono tabular-nums"
              >
                {formatCompactNumber(tick, yCurrencySymbol)}
              </text>
            </g>
          );
        })}

        {/* Scatter mode */}
        {chartKind === "scatter" && (
          <>
            {xDomainScatter.ticks.map((tick, idx) => {
              const x = getXScatter(tick);
              return (
                <text
                  key={`xtick-sc-${idx}`}
                  x={x}
                  y={H - 22}
                  textAnchor="middle"
                  data-role="axis-text"
                  className="fill-slate-500 dark:fill-[#A8A49B] text-[10px] font-mono tabular-nums"
                >
                  {formatCompactNumber(tick)}
                </text>
              );
            })}
            {data.points.map((pt, idx) => {
              const cx = getXScatter(pt.xValue ?? 0);
              const cy = yToSvg(pt.values[0] ?? 0);
              return (
                <circle
                  key={`pt-${idx}`}
                  cx={cx}
                  cy={cy}
                  r={5}
                  fill={SERIES_COLORS[0]}
                  fillOpacity="0.82"
                  className="cursor-pointer transition-transform duration-150 hover:opacity-100"
                  onMouseEnter={() =>
                    setHoverInfo({
                      title: pt.label,
                      rows: [
                        { label: xLabel, value: formatCompactNumber(pt.xValue ?? 0), color: SERIES_COLORS[1] },
                        {
                          label: data.seriesNames[0] || "Y",
                          value: formatCompactNumber(pt.values[0] ?? 0, yCurrencySymbol),
                          color: SERIES_COLORS[0],
                        },
                      ],
                      xPct: (cx / W) * 100,
                      yPct: (cy / H) * 100,
                    })
                  }
                />
              );
            })}
          </>
        )}

        {/* Bar chart */}
        {chartKind === "bar" && (() => {
          const slotW = plotW / Math.max(1, count);
          const groupPad = Math.max(4, slotW * 0.18);
          const groupW = Math.max(4, slotW - groupPad * 2);
          const barGap = seriesCount > 1 ? 2 : 0;
          const barW = Math.max(3, (groupW - barGap * (seriesCount - 1)) / seriesCount);

          return data.points.map((pt, i) => {
            const xBase = padL + slotW * i + groupPad;
            return (
              <g key={`grp-${i}`}>
                {pt.values.map((val, sIdx) => {
                  const yVal = yToSvg(val);
                  const topY = Math.min(yVal, zeroY);
                  const height = Math.max(2, Math.abs(zeroY - yVal));
                  const color = SERIES_COLORS[sIdx % SERIES_COLORS.length];
                  return (
                    <rect
                      key={`bar-${i}-${sIdx}`}
                      x={xBase + sIdx * (barW + barGap)}
                      y={topY}
                      width={barW}
                      height={height}
                      rx={2}
                      fill={color}
                      className="cursor-pointer transition-opacity duration-150 hover:opacity-80"
                      onMouseEnter={() =>
                        setHoverInfo({
                          title: pt.label,
                          rows: pt.values.map((v, k) => ({
                            label: data.seriesNames[k] || `Series ${k + 1}`,
                            value: formatCompactNumber(v, yCurrencySymbol),
                            color: SERIES_COLORS[k % SERIES_COLORS.length],
                          })),
                          extra: `${pt.count} row${pt.count === 1 ? "" : "s"}`,
                          xPct: ((xBase + groupW / 2) / W) * 100,
                          yPct: (topY / H) * 100,
                        })
                      }
                    />
                  );
                })}
              </g>
            );
          });
        })()}

        {/* Line / Area chart */}
        {(chartKind === "line" || chartKind === "area") &&
          data.seriesNames.map((sName, sIdx) => {
            const color = SERIES_COLORS[sIdx % SERIES_COLORS.length];
            const pts = data.points.map((pt, idx) => ({
              x: getXCenter(idx),
              y: yToSvg(pt.values[sIdx] ?? 0),
              pt,
            }));
            const linePath = pts
              .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
              .join(" ");
            const areaPath =
              pts.length > 0
                ? `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} L ${pts[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z`
                : "";
            return (
              <g key={`series-${sIdx}`}>
                {chartKind === "area" && areaPath && (
                  <path d={areaPath} fill={`url(#imbris-area-grad-${sIdx})`} />
                )}
                {linePath && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke={color}
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}
                {pts.map((p, idx) => (
                  <circle
                    key={`node-${sIdx}-${idx}`}
                    cx={p.x}
                    cy={p.y}
                    r={pts.length <= 20 ? 3.8 : 2.8}
                    fill={color}
                    className="cursor-pointer hover:opacity-80"
                    onMouseEnter={() =>
                      setHoverInfo({
                        title: p.pt.label,
                        rows: p.pt.values.map((v, k) => ({
                          label: data.seriesNames[k] || `Series ${k + 1}`,
                          value: formatCompactNumber(v, yCurrencySymbol),
                          color: SERIES_COLORS[k % SERIES_COLORS.length],
                        })),
                        extra: `${p.pt.count} row${p.pt.count === 1 ? "" : "s"}`,
                        xPct: (p.x / W) * 100,
                        yPct: (p.y / H) * 100,
                      })
                    }
                  />
                ))}
              </g>
            );
          })}

        {/* Category X labels */}
        {!data.isScatter &&
          data.points.map((pt, idx) => {
            if (idx % xLabelStride !== 0 && idx !== data.points.length - 1) return null;
            return (
              <text
                key={`xlab-${idx}`}
                x={getXCenter(idx)}
                y={H - 22}
                textAnchor="middle"
                data-role="axis-text"
                className="fill-slate-500 dark:fill-[#A8A49B] text-[10px]"
              >
                {truncateLabel(pt.label, count > 10 ? 9 : 13)}
              </text>
            );
          })}

        {/* X Axis caption */}
        <text
          x={padL + plotW / 2}
          y={H - 5}
          textAnchor="middle"
          data-role="axis-text"
          className="fill-slate-400 dark:fill-[#8E8A81] text-[10px]"
        >
          {xLabel}
        </text>
      </svg>
    );
  };

  if (!hasPoints) {
    return (
      <div className="py-12 px-4 text-center text-xs text-slate-500 dark:text-[#A8A49B]">
        Not enough numeric values to chart the selected columns. Try switching aggregation to{" "}
        <span className="font-medium text-slate-700 dark:text-slate-200">Count</span> or choose a numeric column.
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-[#E2DFD7]/70 dark:border-[#3A3835]/70">
        <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-slate-600 dark:text-[#A8A49B]">
          {chartKind !== "donut" &&
            data.seriesNames.map((name, idx) => (
              <span key={`${name}-${idx}`} className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                  style={{ backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length] }}
                />
                <span>{name}</span>
              </span>
            ))}
          {chartKind === "donut" && <span>{title}</span>}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={exportSvg}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3 h-3" /> SVG
          </button>
          <button
            type="button"
            onClick={exportPng}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-[#E2DFD7] dark:border-[#3A3835] bg-white dark:bg-[#1A1918] hover:border-[#C96A3D] cursor-pointer whitespace-nowrap shrink-0"
          >
            <ImageIcon className="w-3 h-3" /> PNG
          </button>
        </div>
      </div>

      <div className="relative">
        {chartKind === "donut" ? renderDonut() : renderCartesian()}
        {hoverInfo && (
          <div
            className="pointer-events-none absolute z-20 min-w-[140px] max-w-[220px] rounded-lg border border-[#E2DFD7] dark:border-[#3A3835] bg-[#FAF9F5] dark:bg-[#1A1918] px-2.5 py-2 shadow-md text-[11px]"
            style={{
              left: `${Math.min(78, Math.max(8, hoverInfo.xPct))}%`,
              top: `${Math.max(4, hoverInfo.yPct - 18)}%`,
              transform: "translateX(-50%)",
            }}
          >
            <div className="font-semibold text-slate-900 dark:text-slate-100 truncate mb-1">
              {hoverInfo.title}
            </div>
            <div className="space-y-0.5">
              {hoverInfo.rows.map((r, i) => (
                <div key={i} className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-[#A8A49B] truncate">
                    <span
                      className="w-2 h-2 rounded-[2px] shrink-0"
                      style={{ backgroundColor: r.color }}
                    />
                    <span className="truncate">{r.label}</span>
                  </span>
                  <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 shrink-0">
                    {r.value}
                  </span>
                </div>
              ))}
            </div>
            {hoverInfo.extra && (
              <div className="mt-1 pt-1 border-t border-[#E2DFD7]/70 dark:border-[#3A3835]/70 text-[10px] text-slate-400 tabular-nums">
                {hoverInfo.extra}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
