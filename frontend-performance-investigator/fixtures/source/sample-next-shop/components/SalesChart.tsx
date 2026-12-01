"use client";
import { LineChart, Line } from "recharts";

export function SalesChart() {
  return (
    <LineChart width={400} height={200} data={[]}>
      <Line dataKey="v" />
    </LineChart>
  );
}
