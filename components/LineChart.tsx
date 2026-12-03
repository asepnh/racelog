"use client";

import { useEffect, useRef } from "react";
import {
  Chart,
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale,
  Tooltip,
  Legend,
} from "chart.js";
import zoomPlugin from "chartjs-plugin-zoom";
import type { Sample } from "@/lib/models";

Chart.register(
  LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Legend, zoomPlugin
);

interface Series {
  key: keyof Sample;
  label: string;
  color: string;
}

export interface ZoomRange {
  min: number;
  max: number;
}

export default function LineChart({
  samples,
  series,
  onHover,
  zoomRange,
  onZoomChange,
}: {
  samples: Sample[];
  series: Series[];
  /** Called with the sample nearest the cursor while hovering (or null on
   * mouse-leave), so a parent can e.g. show where the car was on the
   * track map. */
  onHover?: (sample: Sample | null) => void;
  /** Controlled x-axis zoom window (as category-scale indices into
   * `samples`), shared across sibling charts so zooming/panning one
   * keeps them all time-aligned. null/undefined means "fit all data". */
  zoomRange?: ZoomRange | null;
  /** Fired after the user zooms or pans this chart, so a parent can
   * apply the same window to the other charts. */
  onZoomChange?: (range: ZoomRange | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<Chart | null>(null);
  // Callbacks are kept in refs rather than effect deps so a parent
  // passing a fresh arrow function each render (e.g. while hoverT
  // updates) doesn't tear down and rebuild the whole chart -- that would
  // also reset any in-progress zoom/pan.
  const onHoverRef = useRef(onHover);
  onHoverRef.current = onHover;
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;
  const applyingExternalZoom = useRef(false);

  // series is typically a fresh array literal from the caller every
  // render; key on its actual content instead of identity so the chart
  // isn't rebuilt (and zoom state lost) for no real reason.
  const seriesKey = JSON.stringify(series.map((s) => [s.key, s.label, s.color]));

  useEffect(() => {
    if (!canvasRef.current) return;
    chartRef.current?.destroy();

    const emitRange = (chart: Chart) => {
      if (applyingExternalZoom.current) return;
      const { min, max } = chart.scales.x;
      onZoomChangeRef.current?.(
        Number.isFinite(min) && Number.isFinite(max) ? { min, max } : null
      );
    };

    const chart = new Chart(canvasRef.current, {
      type: "line",
      data: {
        labels: samples.map((s) => s.t.toFixed(1)),
        datasets: series.map((s) => ({
          label: s.label,
          data: samples.map((sample) => sample[s.key] as number | null),
          borderColor: s.color,
          pointRadius: 0,
          borderWidth: 1.5,
          tension: 0.1,
        })),
      },
      options: {
        animation: false,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        scales: {
          x: { ticks: { maxTicksLimit: 10, color: "#8a93a6" } },
          y: { ticks: { color: "#8a93a6" } },
        },
        plugins: {
          legend: { labels: { color: "#e6e9ef" } },
          zoom: {
            pan: {
              enabled: true,
              mode: "x",
              onPanComplete: ({ chart }) => emitRange(chart),
            },
            zoom: {
              wheel: { enabled: true },
              pinch: { enabled: true },
              mode: "x",
              onZoomComplete: ({ chart }) => emitRange(chart),
            },
            limits: { x: { min: 0, max: samples.length - 1, minRange: 5 } },
          },
        },
      },
    });
    chartRef.current = chart;

    const canvas = canvasRef.current;
    function handleMove(evt: MouseEvent) {
      const elements = chart.getElementsAtEventForMode(evt, "index", { intersect: false }, false);
      if (elements.length > 0) onHoverRef.current?.(samples[elements[0].index] ?? null);
    }
    function handleLeave() {
      onHoverRef.current?.(null);
    }
    canvas.addEventListener("mousemove", handleMove);
    canvas.addEventListener("mouseleave", handleLeave);

    return () => {
      canvas.removeEventListener("mousemove", handleMove);
      canvas.removeEventListener("mouseleave", handleLeave);
      chart.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [samples, seriesKey]);

  // Apply an externally-driven zoom window (e.g. synced from a sibling
  // chart, or a "reset zoom" button) without rebuilding the chart.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    applyingExternalZoom.current = true;
    if (zoomRange) {
      chart.zoomScale("x", { min: zoomRange.min, max: zoomRange.max }, "none");
    } else {
      chart.resetZoom();
    }
    applyingExternalZoom.current = false;
  }, [zoomRange]);

  return <canvas ref={canvasRef} />;
}
