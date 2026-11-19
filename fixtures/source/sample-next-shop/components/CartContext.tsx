"use client";
import { createContext, useState, type ReactNode } from "react";

export const CartContext = createContext({ items: [] as string[], add: (_id: string) => {} });

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<string[]>([]);
  return (
    <CartContext.Provider value={{ items, add: (id) => setItems([...items, id]) }}>
      {children}
    </CartContext.Provider>
  );
}
