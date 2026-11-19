import Image from "next/image";
import hero from "../public/hero.jpg";

export function Hero() {
  return (
    <section className="hero">
      <Image src={hero} alt="Autumn collection banner" className="hero-image" loading="lazy" />
    </section>
  );
}
