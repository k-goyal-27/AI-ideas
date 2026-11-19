"use client";
import { BarChart, Bar } from "recharts";

export default function LazyChart() {
  return (
    <BarChart width={400} height={200} data={[]}>
      <Bar dataKey="v" />
    </BarChart>
  );
}
