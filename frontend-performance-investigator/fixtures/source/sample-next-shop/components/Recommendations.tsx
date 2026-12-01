"use client";
import { useEffect, useState } from "react";

type Recommendation = { id: string; name: string };

export function Recommendations({ userId }: { userId: string }) {
  const [items, setItems] = useState<Recommendation[]>([]);

  useEffect(() => {
    fetch(`/api/recommendations?user=${userId}`)
      .then((res) => res.json())
      .then(setItems);
  }, [userId]);

  return (
    <section>
      <h2>Recommended for you</h2>
      <ul>
        {items.map((item) => (
          <li key={item.id}>{item.name}</li>
        ))}
      </ul>
    </section>
  );
}
