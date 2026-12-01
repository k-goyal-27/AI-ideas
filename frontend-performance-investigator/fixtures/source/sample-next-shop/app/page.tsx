"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Hero } from "../components/Hero";
import { ProductGrid } from "../components/ProductGrid";
import { SalesChart } from "../components/SalesChart";
import { Promo } from "../components/Promo";
import { Recommendations } from "../components/Recommendations";

const LazyChart = dynamic(() => import("../components/LazyChart"), { ssr: false });

export default function HomePage() {
  const [products, setProducts] = useState([]);

  useEffect(() => {
    const load = async () => {
      const res = await fetch("/api/products");
      setProducts(await res.json());
    };
    load();
  }, []);

  return (
    <main>
      <Hero />
      <Promo />
      <ProductGrid products={products} />
      <SalesChart />
      <LazyChart />
      <Recommendations userId="42" />
    </main>
  );
}
