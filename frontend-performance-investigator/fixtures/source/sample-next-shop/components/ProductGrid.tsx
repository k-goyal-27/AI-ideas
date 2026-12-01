import { useEffect, useState } from "react";
import _ from "lodash";
import moment from "moment";
import type { Moment } from "moment";

type Product = { id: string; name: string; addedAt: string; price: number };

export function ProductGrid({ products }: { products: Product[] }) {
  const [sorted, setSorted] = useState<Product[]>([]);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    setSorted(_.sortBy(products, "price"));
  });

  useEffect(() => {
    window.addEventListener("resize", () => setWidth(window.innerWidth));
  });

  return (
    <ul>
      {sorted.map((p, index) => (
        <li key={index}>
          {p.name} · {moment(p.addedAt).fromNow()} · {width}
        </li>
      ))}
    </ul>
  );
}

export type { Moment };
