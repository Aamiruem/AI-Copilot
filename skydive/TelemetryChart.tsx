import React from "react";
import type { TelemetryForecast, TelemetrySnapshot } from "./api";

interface Props {
  history: TelemetrySnapshot[];
  forecast: TelemetryForecast | null;
}

export const TelemetryChart: React.FC<Props> = ({ history, forecast }) => {
  const width = 680;
  const height = 210;
  const padL = 36;
  const padR = 18;
  const padT = 16;
  const padB = 26;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const recent = history.slice(-30);
  const fCpu = forecast?.cpu_forecast ?? [];
  const fMem = forecast?.memory_forecast ?? [];
  const totalSlots = Math.max(2, recent.length + fCpu.length - 1);

  const toX = (idx: number) => padL + (idx / totalSlots) * innerW;
  const toY = (val: number) => padT + innerH - (Math.max(0, Math.min(100, val)) / 100) * innerH;

  const buildPath = (values: number[], startIndex = 0) => {
    if (values.length === 0) return "";
    return values
      .map((v, i) => `${i === 0 ? "M" : "L"}${toX(startIndex + i).toFixed(1)},${toY(v).toFixed(1)}`)
      .join(" ");
  };

  const cpuValues = recent.map((r) => r.cpu_percent);
  const memValues = recent.map((r) => r.memory_percent);
  const cpuPath = buildPath(cpuValues, 0);
  const memPath = buildPath(memValues, 0);

  const lastIdx = Math.max(0, recent.length - 1);
  const cpuForecastSeries = recent.length > 0 ? [cpuValues[lastIdx], ...fCpu] : fCpu;
  const memForecastSeries = recent.length > 0 ? [memValues[lastIdx], ...fMem] : fMem;
  const cpuForecastPath = buildPath(cpuForecastSeries, lastIdx);
  const memForecastPath = buildPath(memForecastSeries, lastIdx);

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: "100%", height: "auto", display: "block" }}>
        {[0, 25, 50, 75, 100].map((pct) => {
          const y = toY(pct);
          return (
            <g key={pct}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="rgba(148,163,184,0.14)"
                strokeDasharray="3 4"
              />
              <text x={4} y={y + 4} fill="#64748b" fontSize="10">
                {pct}%
              </text>
            </g>
          );
        })}

        {recent.length > 0 && fCpu.length > 0 && (
          <line
            x1={toX(lastIdx)}
            y1={padT}
            x2={toX(lastIdx)}
            y2={height - padB}
            stroke="rgba(148,163,184,0.28)"
            strokeDasharray="4 4"
          />
        )}

        {memPath && <path d={memPath} fill="none" stroke="#818cf8" strokeWidth="2.4" />}
        {cpuPath && <path d={cpuPath} fill="none" stroke="#38bdf8" strokeWidth="2.6" />}
        {memForecastPath && (
          <path d={memForecastPath} fill="none" stroke="#818cf8" strokeWidth="2" strokeDasharray="5 4" opacity={0.75} />
        )}
        {cpuForecastPath && (
          <path d={cpuForecastPath} fill="none" stroke="#38bdf8" strokeWidth="2" strokeDasharray="5 4" opacity={0.85} />
        )}

        {recent.map((pt, idx) =>
          pt.is_anomaly ? (
            <circle
              key={pt.timestamp + idx}
              cx={toX(idx)}
              cy={toY(pt.cpu_percent)}
              r={4.5}
              fill="#fb7185"
              stroke="#050814"
              strokeWidth={1.5}
            />
          ) : null
        )}

        <text x={padL} y={height - 6} fill="#64748b" fontSize="10">
          Live Stream ({recent.length} samples)
        </text>
        {fCpu.length > 0 && (
          <text x={toX(lastIdx) + 6} y={height - 6} fill="#38bdf8" fontSize="10">
            Ridge ML Forecast (+{fCpu.length} ticks)
          </text>
        )}
      </svg>

      <div className="row" style={{ marginTop: 6, fontSize: "0.78rem", color: "var(--text-secondary)" }}>
        <span style={{ color: "var(--cyan)" }}>● CPU % (solid) / Forecast (dashed)</span>
        <span style={{ color: "var(--indigo)" }}>● RAM % (solid) / Forecast (dashed)</span>
        <span style={{ color: "var(--rose)" }}>● IsolationForest Anomaly</span>
      </div>
    </div>
  );
};
