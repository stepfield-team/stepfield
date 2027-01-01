import { useId } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";

const CHART_TOOLTIP_STYLE = {
  backgroundColor: "var(--sf-popover)",
  border: "1px solid var(--sf-line-strong)",
  borderRadius: "8px",
  fontSize: 12,
  color: "var(--foreground)",
  boxShadow: "0 10px 24px -8px rgba(0, 0, 0, 0.32)",
};

const CHART_AXIS_TICK = {
  fill: "var(--muted-foreground)",
  fontSize: 12,
};

export default function OverviewChart({
  deploymentSeries,
}: {
  deploymentSeries: { label: string; total: number }[];
}) {
  const chartUid = useId().replace(/:/g, "");
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={deploymentSeries} margin={{ top: 4, right: 4, left: -28, bottom: 0 }}>
        <defs>
          <linearGradient id={`sf-ov-dep-${chartUid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.28} />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="var(--sf-line)" strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey="label"
          tick={CHART_AXIS_TICK}
          tickLine={false}
          axisLine={false}
          minTickGap={26}
        />
        <YAxis
          tick={CHART_AXIS_TICK}
          tickLine={false}
          axisLine={false}
          allowDecimals={false}
          width={34}
        />
        <RechartsTooltip
          contentStyle={CHART_TOOLTIP_STYLE}
          labelStyle={{
            color: "var(--foreground)",
            fontWeight: 600,
            marginBottom: 2,
          }}
          itemStyle={{ color: "var(--muted-foreground)" }}
          formatter={(value) => [`${Number(value ?? 0)} deploys`, "Detected"]}
        />
        <Area
          type="monotone"
          dataKey="total"
          stroke="var(--accent)"
          strokeWidth={1.75}
          fill={`url(#sf-ov-dep-${chartUid})`}
          dot={false}
          activeDot={{
            r: 3,
            fill: "var(--accent)",
            stroke: "var(--sf-panel)",
            strokeWidth: 2,
          }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
