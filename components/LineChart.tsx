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
import type { Sample } from "@/lib/models";

Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Legend);

interface Series {
  key: keyof Sample;
  label: string;
  color: string;
}

export default function LineChart({
  samples,
  series,
  onHover,
}: {
  samples: Sample[];
  series: Series[];
  /** Called with the sample nearest the cursor while hovering (or null on
   * mouse-leave), so a parent can e.g. show where the car was on the
   * track map. */
  onHover?: (sample: Sample | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<Chart | null>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    chartRef.current?.destroy();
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
        plugins: { legend: { labels: { color: "#e6e9ef" } } },
      },
    });
    chartRef.current = chart;

    const canvas = canvasRef.current;
    function handleMove(evt: MouseEvent) {
      const elements = chart.getElementsAtEventForMode(evt, "index", { intersect: false }, false);
      if (elements.length > 0) onHover?.(samples[elements[0].index] ?? null);
    }
    function handleLeave() {
      onHover?.(null);
    }
    if (onHover) {
      canvas.addEventListener("mousemove", handleMove);
      canvas.addEventListener("mouseleave", handleLeave);
    }

    return () => {
      if (onHover) {
        canvas.removeEventListener("mousemove", handleMove);
        canvas.removeEventListener("mouseleave", handleLeave);
      }
      chart.destroy();
    };
  }, [samples, series, onHover]);

  return <canvas ref={canvasRef} />;
}
