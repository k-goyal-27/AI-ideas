import type { ReactNode } from "react";
import { CartProvider } from "../components/CartContext";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <script src="https://cdn.thirdparty-chat.example/widget.js"></script>
      </head>
      <body>
        <CartProvider>{children}</CartProvider>
      </body>
    </html>
  );
}
